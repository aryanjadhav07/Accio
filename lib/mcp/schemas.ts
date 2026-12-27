import { z } from 'zod';
import { DIETS, ORDER_STATUSES } from '../constants';

// Output schemas deliberately omit free-text restaurant/dish descriptions (untrusted input).

export const restaurantSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  is_open_now: z.boolean(),
  price_band: z.number(),
  distance_km: z.number(),
  travel_minutes: z.number(),
  min_eta_minutes: z.number(),
  min_price: z.number().nullable(),
  matching_dish_count: z.number(),
  matching_dish_names: z.array(z.string()),
});

export const dishSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.string(),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  eta_minutes: z.number(),
  rating: z.number(),
  diet_allowed: z.boolean(),
  allergen_conflicts: z.array(z.string()),
  safe_for_user: z.boolean(),
});

export const cartRestaurantSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  open_hours: z.string(),
  is_open_now: z.boolean(),
  distance_km: z.number(),
});

export const cartItemSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  restaurant_id: z.string(),
  quantity: z.number(),
  unit_price: z.number(),
  line_total: z.number(),
  veg_type: z.string(),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  prep_minutes: z.number(),
});

export const cartOutputShape = {
  restaurant: cartRestaurantSchema.nullable(),
  items: z.array(cartItemSchema),
  item_count: z.number(),
  subtotal: z.number(),
  eta_minutes: z.number().nullable(),
};

export const orderTimelineEntrySchema = z.object({
  status: z.enum(ORDER_STATUSES),
  at: z.string().nullable(),
  reached: z.boolean(),
});

export const orderOutputShape = {
  order_id: z.string(),
  restaurant_id: z.string(),
  confirmation_id: z.string(),
  status: z.enum(ORDER_STATUSES),
  items: z.array(cartItemSchema),
  subtotal: z.number(),
  delivery_address: z.string(),
  eta_minutes: z.number(),
  remaining_eta_minutes: z.number(),
  can_cancel: z.boolean(),
  timeline: z.array(orderTimelineEntrySchema),
  created_at: z.string(),
  status_updated_at: z.string(),
  cancelled_at: z.string().nullable(),
};

export const searchRestaurantsInputShape = {
  q: z.string().trim().min(1).max(120).optional().describe('Search restaurant name or cuisine.'),
  cuisine: z.string().trim().min(1).max(60).optional().describe('Filter by cuisine (e.g. South Indian, Chinese, Biryani).'),
  veg: z.boolean().optional().describe('If true, only include restaurants with vegetarian dishes.'),
  diet: z.enum(DIETS).optional().describe('Further filter matching dishes by diet (never relaxes user profile diet).'),
  max_price: z.number().int().positive().optional().describe('Maximum dish price in INR.'),
  price_band: z.number().int().min(1).max(4).optional().describe('Maximum restaurant price band (1=budget to 3=premium).'),
  min_rating: z.number().min(0).max(5).optional().describe('Minimum restaurant rating (0-5).'),
  max_eta: z.number().int().positive().optional().describe('Maximum delivery ETA in minutes.'),
  open_only: z.boolean().optional().describe('If true, exclude restaurants currently closed in Asia/Kolkata time.'),
  limit: z.number().int().min(1).max(120).default(20).describe('Maximum results to return (default 20).'),
};

export const searchRestaurantsOutputShape = {
  city: z.string(),
  count: z.number(),
  restaurants: z.array(restaurantSummarySchema),
};

export const getMenuInputShape = {
  restaurant_id: z.string().trim().min(1).max(32).describe('Restaurant ID (e.g. R001).'),
  veg: z.boolean().optional().describe('If true, only return veg dishes.'),
  jain_only: z.boolean().optional().describe('If true, only return Jain-friendly veg dishes.'),
  max_price: z.number().int().positive().optional().describe('Maximum dish price in INR.'),
  min_spice: z.number().int().min(0).max(5).optional().describe('Minimum spice level (0-5).'),
  max_spice: z.number().int().min(0).max(5).optional().describe('Maximum spice level (0-5).'),
  min_rating: z.number().min(0).max(5).optional().describe('Minimum dish rating (0-5).'),
  max_eta: z.number().int().positive().optional().describe('Maximum delivery ETA in minutes.'),
  safe_only: z.boolean().optional().describe('If true, only return dishes safe for the user diet and allergens.'),
};

export const getMenuOutputShape = {
  restaurant: z.object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    rating: z.number(),
    open_hours: z.string(),
    is_open: z.boolean(),
    is_open_now: z.boolean(),
    price_band: z.number(),
    distance_km: z.number(),
    travel_minutes: z.number(),
  }),
  dish_count: z.number(),
  dishes: z.array(dishSchema),
};

export const addToCartInputShape = {
  dish_id: z.string().trim().min(1).max(32).describe('Dish ID (e.g. D0001).'),
  quantity: z.number().int().min(1).max(50).default(1).describe('Quantity to add (1-50).'),
  replace_cart: z
    .boolean()
    .default(false)
    .describe('Set true only if user wants to replace items from another restaurant.'),
};

export const previewOrderOutputShape = {
  confirmation_id: z.string(),
  cart_hash: z.string(),
  restaurant: cartRestaurantSchema,
  items: z.array(cartItemSchema),
  subtotal: z.number(),
  eta_minutes: z.number(),
  delivery_address: z.string(),
  expires_at: z.string(),
  requires_high_value_ack: z.boolean(),
  exceeds_2000: z.boolean(),
  exceeds_budget: z.boolean(),
  high_value_reasons: z.array(z.string()),
  message: z.string(),
};

export const placeOrderInputShape = {
  confirmation_id: z.uuid().describe('Single-use confirmation ID returned by preview_order (expires in 5 minutes).'),
  acknowledge_high_value: z
    .boolean()
    .default(false)
    .describe('Set true ONLY after the user explicitly agrees again when subtotal exceeds ₹2,000 or their budget.'),
};

export const orderIdInputShape = {
  order_id: z.uuid().describe('Order UUID returned by place_order.'),
};
