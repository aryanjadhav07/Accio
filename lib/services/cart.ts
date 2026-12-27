import 'server-only';
import { and, eq } from 'drizzle-orm';
import { getDb } from '../db';
import { cartItems, carts, dishes, restaurants } from '../db/schema';
import { AppError } from '../errors';
import type { AddToCartInput } from '../validation/commerce';
import { calculateEtaMinutes, haversineDistanceKm } from './geo';
import { assertDishSafeForProfile } from './guardrails';
import { isRestaurantOpenNow } from './hours';
import { getProfile } from './profile';

export interface CartItemView {
  dish_id: string;
  name: string;
  restaurant_id: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  prep_minutes: number;
}

export interface CartView {
  restaurant: {
    id: string;
    name: string;
    city: string;
    open_hours: string;
    is_open_now: boolean;
    distance_km: number;
  } | null;
  items: CartItemView[];
  item_count: number;
  subtotal: number;
  eta_minutes: number | null;
}

async function getOrCreateCart(userId: string) {
  const db = getDb();
  const [existing] = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, userId))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(carts)
    .values({ userId, restaurantId: null })
    .onConflictDoNothing()
    .returning();
  if (created) return created;

  const [refetched] = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, userId))
    .limit(1);
  if (!refetched) {
    throw new AppError('CART_ERROR', 'Unable to initialize cart.', 500);
  }
  return refetched;
}

export async function viewCart(
  userId: string,
  now: Date = new Date()
): Promise<CartView> {
  const db = getDb();
  const profile = await getProfile(userId);
  const rows = await db
    .select({
      item: cartItems,
      dish: dishes,
      restaurant: restaurants,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(cartItems.userId, userId));

  if (rows.length === 0) {
    return {
      restaurant: null,
      items: [],
      item_count: 0,
      subtotal: 0,
      eta_minutes: null,
    };
  }

  const restaurant = rows[0].restaurant;
  const distanceKm = haversineDistanceKm(
    profile.lat,
    profile.lng,
    restaurant.lat,
    restaurant.lng
  );

  // Always compute money on the server from current catalog dish prices.
  const items: CartItemView[] = rows.map(({ item, dish }) => ({
    dish_id: dish.id,
    name: dish.name,
    restaurant_id: dish.restaurantId,
    quantity: item.quantity,
    unit_price: dish.price,
    line_total: dish.price * item.quantity,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    allergens: dish.allergens,
    prep_minutes: dish.prepMinutes,
  }));

  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);
  const subtotal = items.reduce((sum, i) => sum + i.line_total, 0);
  const maxPrep = Math.max(...items.map((i) => i.prep_minutes));

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      open_hours: restaurant.openHours,
      is_open_now: isRestaurantOpenNow(restaurant, now),
      distance_km: distanceKm,
    },
    items,
    item_count: itemCount,
    subtotal,
    eta_minutes: calculateEtaMinutes(maxPrep, distanceKm),
  };
}

export async function addToCart(
  userId: string,
  input: AddToCartInput,
  now: Date = new Date()
): Promise<CartView> {
  const db = getDb();
  const profile = await getProfile(userId);

  const [found] = await db
    .select({ dish: dishes, restaurant: restaurants })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(dishes.id, input.dish_id))
    .limit(1);

  if (!found) {
    throw new AppError('DISH_NOT_FOUND', `Dish "${input.dish_id}" not found.`, 404);
  }

  const { dish, restaurant } = found;
  if (restaurant.city !== profile.city) {
    throw new AppError(
      'OUT_OF_CITY',
      `"${restaurant.name}" (${restaurant.city}) is outside your delivery city (${profile.city}).`,
      400
    );
  }

  if (!isRestaurantOpenNow(restaurant, now)) {
    throw new AppError(
      'RESTAURANT_CLOSED',
      `"${restaurant.name}" is currently closed (open hours ${restaurant.openHours} IST).`,
      400
    );
  }

  // Enforce allergen and diet guardrails in code before touching the cart.
  assertDishSafeForProfile(dish, profile);

  const cart = await getOrCreateCart(userId);
  const existingItems = await db
    .select()
    .from(cartItems)
    .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.userId, userId)));

  if (existingItems.length > 0 && input.replace_cart) {
    // Allow explicit swaps both across restaurants and within the same restaurant.
    await db
      .delete(cartItems)
      .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.userId, userId)));
  } else if (
    existingItems.length > 0 &&
    cart.restaurantId &&
    cart.restaurantId !== restaurant.id
  ) {
    throw new AppError(
      'DIFFERENT_RESTAURANT',
      `Your cart already has items from ${cart.restaurantId}. Clear your cart or pass replace_cart: true to order from ${restaurant.name} (${restaurant.id}).`,
      409,
      { current_restaurant_id: cart.restaurantId, new_restaurant_id: restaurant.id }
    );
  }

  const sameDish =
    !input.replace_cart && cart.restaurantId === restaurant.id
      ? existingItems.find((i) => i.dishId === dish.id)
      : undefined;

  if (sameDish) {
    await db
      .update(cartItems)
      .set({
        quantity: Math.min(50, sameDish.quantity + input.quantity),
        unitPrice: dish.price,
      })
      .where(and(eq(cartItems.id, sameDish.id), eq(cartItems.userId, userId)));
  } else {
    await db.insert(cartItems).values({
      cartId: cart.id,
      userId,
      dishId: dish.id,
      quantity: input.quantity,
      unitPrice: dish.price,
    });
  }

  await db
    .update(carts)
    .set({ restaurantId: restaurant.id, updatedAt: new Date() })
    .where(and(eq(carts.id, cart.id), eq(carts.userId, userId)));

  return viewCart(userId, now);
}

export async function updateCartItemQuantity(
  userId: string,
  dishId: string,
  quantity: number,
  now: Date = new Date()
): Promise<CartView> {
  const db = getDb();
  if (quantity === 0) {
    return removeFromCart(userId, dishId, now);
  }

  const [existing] = await db
    .select({ item: cartItems, dish: dishes, restaurant: restaurants })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(and(eq(cartItems.userId, userId), eq(cartItems.dishId, dishId)))
    .limit(1);

  if (!existing) {
    throw new AppError('CART_ITEM_NOT_FOUND', `Dish "${dishId}" is not in your cart.`, 404);
  }

  const profile = await getProfile(userId);
  assertDishSafeForProfile(existing.dish, profile);
  if (!isRestaurantOpenNow(existing.restaurant, now)) {
    throw new AppError(
      'RESTAURANT_CLOSED',
      `"${existing.restaurant.name}" is currently closed.`,
      400
    );
  }

  await db
    .update(cartItems)
    .set({ quantity, unitPrice: existing.dish.price })
    .where(and(eq(cartItems.id, existing.item.id), eq(cartItems.userId, userId)));

  await db
    .update(carts)
    .set({ updatedAt: new Date() })
    .where(eq(carts.userId, userId));

  return viewCart(userId, now);
}

export async function removeFromCart(
  userId: string,
  dishId: string,
  now: Date = new Date()
): Promise<CartView> {
  const db = getDb();
  const [deleted] = await db
    .delete(cartItems)
    .where(and(eq(cartItems.userId, userId), eq(cartItems.dishId, dishId)))
    .returning();

  if (!deleted) {
    throw new AppError('CART_ITEM_NOT_FOUND', `Dish "${dishId}" is not in your cart.`, 404);
  }

  const remaining = await db
    .select({ id: cartItems.id })
    .from(cartItems)
    .where(eq(cartItems.userId, userId))
    .limit(1);

  await db
    .update(carts)
    .set({
      restaurantId: remaining.length === 0 ? null : undefined,
      updatedAt: new Date(),
    })
    .where(eq(carts.userId, userId));

  return viewCart(userId, now);
}

export async function clearCart(userId: string): Promise<CartView> {
  const db = getDb();
  await db.delete(cartItems).where(eq(cartItems.userId, userId));
  await db
    .update(carts)
    .set({ restaurantId: null, updatedAt: new Date() })
    .where(eq(carts.userId, userId));

  return {
    restaurant: null,
    items: [],
    item_count: 0,
    subtotal: 0,
    eta_minutes: null,
  };
}
