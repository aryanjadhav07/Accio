import 'server-only';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { getDb } from '../db';
import {
  confirmations,
  orders,
  restaurants,
  type CartSnapshot,
} from '../db/schema';
import { AppError } from '../errors';
import type { PlaceOrderInput } from '../validation/commerce';
import { clearCart, viewCart } from './cart';
import {
  CONFIRMATION_TTL_MINUTES,
  EXTRA_CONFIRM_THRESHOLD_INR,
  assertDishSafeForProfile,
  requiresExtraConfirmation,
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
    throw new AppError('EMPTY_CART', 'Your cart is empty. Add items before previewing an order.', 400);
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
  const extraConfirm = requiresExtraConfirmation(subtotal);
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
      cartSnapshot: snapshot,
      subtotal,
      requiresExtraConfirm: extraConfirm,
      expiresAt,
    })
    .returning();

  return {
    confirmation_id: confirmation.id,
    restaurant: cart.restaurant,
    items: cart.items,
    subtotal,
    eta_minutes: cart.eta_minutes,
    delivery_address: profile.address,
    expires_at: confirmation.expiresAt.toISOString(),
    requires_extra_confirm: extraConfirm,
    budget_warning:
      profile.default_budget !== null && subtotal > profile.default_budget
        ? `Order total ₹${subtotal} exceeds your default budget of ₹${profile.default_budget}.`
        : null,
    message: extraConfirm
      ? `High-value order (₹${subtotal} > ₹${EXTRA_CONFIRM_THRESHOLD_INR}). Explicit extra confirmation is required before placing this order.`
      : `Review your order from ${cart.restaurant.name} (₹${subtotal}, ETA ${cart.eta_minutes} min) and confirm to place it.`,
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
      'This confirmation ID has expired. Call preview_order again.',
      400
    );
  }

  // Check high-value confirmation and guardrails BEFORE consuming the confirmation ID.
  const serverSubtotal = confirmation.cartSnapshot.items.reduce(
    (sum, item) => sum + item.unit_price * item.quantity,
    0
  );
  if (requiresExtraConfirmation(serverSubtotal) && !input.confirm_high_value) {
    throw new AppError(
      'EXTRA_CONFIRMATION_REQUIRED',
      `Order total is ₹${serverSubtotal} (above ₹${EXTRA_CONFIRM_THRESHOLD_INR}). Ask the user to confirm again, then pass confirm_high_value: true.`,
      400,
      { subtotal: serverSubtotal, threshold: EXTRA_CONFIRM_THRESHOLD_INR }
    );
  }

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, confirmation.cartSnapshot.restaurant_id))
    .limit(1);

  if (!restaurant || !isRestaurantOpenNow(restaurant, now)) {
    throw new AppError(
      'RESTAURANT_CLOSED',
      'This restaurant is currently closed and cannot accept orders.',
      400
    );
  }

  for (const item of confirmation.cartSnapshot.items) {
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
      items: consumed.cartSnapshot.items,
      subtotal: serverSubtotal,
      deliveryAddress: profile.address,
      deliveryLat: profile.lat,
      deliveryLng: profile.lng,
      etaMinutes: consumed.cartSnapshot.eta_minutes,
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
