import 'server-only';
import { and, desc, eq, gt, inArray, isNull } from 'drizzle-orm';
import { getDb } from '../db';
import {
  confirmations,
  dishes,
  orders,
  restaurants,
  type CartSnapshot,
} from '../db/schema';
import { AppError } from '../errors';
import type { PlaceOrderInput } from '../validation/commerce';
import { clearCart, viewCart } from './cart';
import {
  CONFIRMATION_TTL_MINUTES,
  assertDishSafeForProfile,
  computeCartHash,
  evaluateHighValueAck,
} from './guardrails';
import { isRestaurantOpenNow } from './hours';
import {
  buildOrderTimeline,
  canCancelOrder,
  computeOrderStatus,
  computeRemainingEtaMinutes,
} from './lifecycle';
import { getProfile } from './profile';

function formatOrderView(row: typeof orders.$inferSelect, now: Date) {
  const status = computeOrderStatus(row.status, row.createdAt, now);
  return {
    order_id: row.id,
    restaurant_id: row.restaurantId,
    confirmation_id: row.confirmationId,
    status,
    items: row.items,
    subtotal: row.subtotal,
    delivery_address: row.deliveryAddress,
    eta_minutes: row.etaMinutes,
    remaining_eta_minutes: computeRemainingEtaMinutes(
      status,
      row.etaMinutes,
      row.createdAt,
      now
    ),
    can_cancel: canCancelOrder(status),
    timeline: buildOrderTimeline(status, row.createdAt, row.cancelledAt),
    created_at: row.createdAt.toISOString(),
    status_updated_at: row.statusUpdatedAt.toISOString(),
    cancelled_at: row.cancelledAt ? row.cancelledAt.toISOString() : null,
  };
}

export async function previewOrder(userId: string, now: Date = new Date()) {
  const db = getDb();
  const profile = await getProfile(userId);
  const cart = await viewCart(userId, now);

  if (!cart.restaurant || cart.items.length === 0 || cart.eta_minutes === null) {
    throw new AppError(
      'EMPTY_CART',
      'Your cart is empty. Add items before previewing an order.',
      400
    );
  }

  if (!cart.restaurant.is_open_now) {
    throw new AppError(
      'RESTAURANT_CLOSED',
      `"${cart.restaurant.name}" is currently closed (open hours ${cart.restaurant.open_hours} IST).`,
      400
    );
  }

  // Re-verify safety in case the user updated their diet/allergens after adding items.
  for (const item of cart.items) {
    assertDishSafeForProfile(
      {
        id: item.dish_id,
        name: item.name,
        vegType: item.veg_type,
        jainFriendly: item.jain_friendly,
        allergens: item.allergens,
      },
      profile
    );
  }

  const subtotal = cart.items.reduce((sum, i) => sum + i.line_total, 0);
  const cartHash = computeCartHash(cart.restaurant.id, cart.items);
  const highValue = evaluateHighValueAck(subtotal, profile.default_budget);
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MINUTES * 60_000);

  const snapshot: CartSnapshot = {
    restaurant_id: cart.restaurant.id,
    restaurant_name: cart.restaurant.name,
    items: cart.items,
    subtotal,
    eta_minutes: cart.eta_minutes,
  };

  const [confirmation] = await db
    .insert(confirmations)
    .values({
      userId,
      cartHash,
      cartSnapshot: snapshot,
      subtotal,
      requiresExtraConfirm: highValue.required,
      expiresAt,
    })
    .returning();

  return {
    confirmation_id: confirmation.id,
    cart_hash: confirmation.cartHash,
    restaurant: cart.restaurant,
    items: cart.items,
    subtotal,
    eta_minutes: cart.eta_minutes,
    delivery_address: profile.address,
    expires_at: confirmation.expiresAt.toISOString(),
    requires_high_value_ack: highValue.required,
    exceeds_2000: highValue.exceeds_2000,
    exceeds_budget: highValue.exceeds_budget,
    high_value_reasons: highValue.reasons,
    message: highValue.required
      ? `${highValue.reasons.join(' ')} Ask the user to confirm again before calling place_order with acknowledge_high_value: true.`
      : `Review your order from ${cart.restaurant.name} (₹${subtotal}, ETA ${cart.eta_minutes} min) and ask the user for confirmation before calling place_order.`,
  };
}

export async function placeOrder(
  userId: string,
  input: PlaceOrderInput,
  now: Date = new Date()
) {
  const db = getDb();
  const profile = await getProfile(userId);

  const [confirmation] = await db
    .select()
    .from(confirmations)
    .where(
      and(
        eq(confirmations.id, input.confirmation_id),
        eq(confirmations.userId, userId)
      )
    )
    .limit(1);

  if (!confirmation) {
    throw new AppError(
      'CONFIRMATION_NOT_FOUND',
      'Invalid confirmation ID. Call preview_order first to get a confirmation ID for your account.',
      404
    );
  }
  if (confirmation.usedAt) {
    throw new AppError(
      'CONFIRMATION_ALREADY_USED',
      'This confirmation ID has already been used.',
      409
    );
  }
  if (confirmation.expiresAt.getTime() <= now.getTime()) {
    throw new AppError(
      'CONFIRMATION_EXPIRED',
      'This confirmation ID has expired (5 minute limit). Call preview_order again.',
      400
    );
  }

  // Re-check live cart matches the exact cart hash bound to this confirmation ID.
  const currentCart = await viewCart(userId, now);
  if (!currentCart.restaurant || currentCart.items.length === 0) {
    throw new AppError(
      'CART_CHANGED',
      'Your cart is empty or changed after preview_order. Call preview_order again.',
      409
    );
  }
  const currentCartHash = computeCartHash(
    currentCart.restaurant.id,
    currentCart.items
  );
  if (currentCartHash !== confirmation.cartHash) {
    throw new AppError(
      'CART_CHANGED',
      'Your cart changed after preview_order. Call preview_order again to review the updated order.',
      409
    );
  }

  // Re-check live restaurant opening hours in Asia/Kolkata.
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, currentCart.restaurant.id))
    .limit(1);

  if (!restaurant || !isRestaurantOpenNow(restaurant, now)) {
    throw new AppError(
      'RESTAURANT_CLOSED',
      'This restaurant is currently closed and cannot accept orders.',
      400
    );
  }

  // Re-check live dish records for allergens and diet right before placing the order.
  const dishIds = currentCart.items.map((i) => i.dish_id);
  const liveDishes = await db
    .select()
    .from(dishes)
    .where(inArray(dishes.id, dishIds));
  const liveById = new Map(liveDishes.map((d) => [d.id, d]));

  let serverSubtotal = 0;
  for (const item of currentCart.items) {
    const liveDish = liveById.get(item.dish_id);
    if (!liveDish) {
      throw new AppError(
        'DISH_NOT_FOUND',
        `Dish "${item.dish_id}" is no longer available.`,
        404
      );
    }
    assertDishSafeForProfile(liveDish, profile);
    serverSubtotal += liveDish.price * item.quantity;
  }

  // Check high-value / budget acknowledgement BEFORE consuming the confirmation ID.
  const highValue = evaluateHighValueAck(serverSubtotal, profile.default_budget);
  if (highValue.required && !input.acknowledge_high_value) {
    throw new AppError(
      'HIGH_VALUE_ACK_REQUIRED',
      `${highValue.reasons.join(' ')} Ask the user to agree again, then call place_order with acknowledge_high_value: true.`,
      400,
      {
        subtotal: serverSubtotal,
        budget: highValue.budget,
        exceeds_2000: highValue.exceeds_2000,
        exceeds_budget: highValue.exceeds_budget,
        reasons: highValue.reasons,
      }
    );
  }

  // Atomic conditional update prevents double-ordering under Neon HTTP (no interactive txn).
  const [consumed] = await db
    .update(confirmations)
    .set({ usedAt: now })
    .where(
      and(
        eq(confirmations.id, confirmation.id),
        eq(confirmations.userId, userId),
        isNull(confirmations.usedAt),
        gt(confirmations.expiresAt, now)
      )
    )
    .returning();

  if (!consumed) {
    throw new AppError(
      'CONFIRMATION_UNAVAILABLE',
      'Confirmation ID is already used or expired.',
      409
    );
  }

  // Use the authenticated user's profile address; never trust restaurant description text.
  const [order] = await db
    .insert(orders)
    .values({
      userId,
      restaurantId: restaurant.id,
      confirmationId: consumed.id,
      status: 'PLACED',
      items: currentCart.items,
      subtotal: serverSubtotal,
      deliveryAddress: profile.address,
      deliveryLat: profile.lat,
      deliveryLng: profile.lng,
      etaMinutes: currentCart.eta_minutes ?? consumed.cartSnapshot.eta_minutes,
      statusUpdatedAt: now,
      createdAt: now,
    })
    .returning();

  await clearCart(userId);
  return formatOrderView(order, now);
}

export async function listOrders(userId: string, now: Date = new Date()) {
  const db = getDb();
  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.createdAt));

  return rows.map((row) => formatOrderView(row, now));
}

export async function trackOrder(
  userId: string,
  orderId: string,
  now: Date = new Date()
) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
    .limit(1);

  if (!row) {
    throw new AppError('ORDER_NOT_FOUND', `Order "${orderId}" not found.`, 404);
  }

  const nextStatus = computeOrderStatus(row.status, row.createdAt, now);
  if (nextStatus !== row.status) {
    const [updated] = await db
      .update(orders)
      .set({ status: nextStatus, statusUpdatedAt: now })
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
      .returning();
    return formatOrderView(updated ?? row, now);
  }

  return formatOrderView(row, now);
}

export async function cancelOrder(
  userId: string,
  orderId: string,
  now: Date = new Date()
) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
    .limit(1);

  if (!row) {
    throw new AppError('ORDER_NOT_FOUND', `Order "${orderId}" not found.`, 404);
  }

  // Always derive live status before checking cancel eligibility so elapsed time is honored.
  const currentStatus = computeOrderStatus(row.status, row.createdAt, now);
  if (!canCancelOrder(currentStatus)) {
    throw new AppError(
      'CANNOT_CANCEL_ORDER',
      `Order is already ${currentStatus} and can only be cancelled before PREPARING.`,
      409,
      { status: currentStatus }
    );
  }

  const [updated] = await db
    .update(orders)
    .set({
      status: 'CANCELLED',
      cancelledAt: now,
      statusUpdatedAt: now,
    })
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
    .returning();

  return formatOrderView(updated ?? row, now);
}
