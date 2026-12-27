import { z } from 'zod';
import { DIETS } from '../constants';

const optionalPositiveInt = z.coerce.number().int().positive().optional();
const optionalRating = z.coerce.number().min(0).max(5).optional();
const optionalBoolean = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1')
  .optional();

export const restaurantSearchQuerySchema = z.object({
  q: z.string().trim().min(1).max(120).optional(),
  cuisine: z.string().trim().min(1).max(60).optional(),
  veg: optionalBoolean,
  diet: z.enum(DIETS).optional(),
  max_price: optionalPositiveInt,
  price_band: z.coerce.number().int().min(1).max(4).optional(),
  min_rating: optionalRating,
  max_eta: optionalPositiveInt,
  open_only: optionalBoolean,
  limit: z.coerce.number().int().min(1).max(120).default(20),
});

export const menuQuerySchema = z.object({
  veg: optionalBoolean,
  jain_only: optionalBoolean,
  max_price: optionalPositiveInt,
  min_spice: z.coerce.number().int().min(0).max(5).optional(),
  max_spice: z.coerce.number().int().min(0).max(5).optional(),
  min_rating: optionalRating,
  max_eta: optionalPositiveInt,
  safe_only: optionalBoolean,
});

// Strict schemas reject client-supplied prices or subtotals — money is server-only.
export const addToCartSchema = z.strictObject({
  dish_id: z.string().trim().min(1).max(32),
  quantity: z.number().int().min(1).max(50).default(1),
  replace_cart: z.boolean().default(false),
});

export const updateCartItemSchema = z.strictObject({
  quantity: z.number().int().min(0).max(50),
});

export const placeOrderSchema = z.strictObject({
  confirmation_id: z.uuid(),
  acknowledge_high_value: z.boolean().default(false),
});

export const uuidParamSchema = z.uuid();

export type RestaurantSearchFilters = z.infer<typeof restaurantSearchQuerySchema>;
export type MenuFilters = z.infer<typeof menuQuerySchema>;
export type AddToCartInput = z.infer<typeof addToCartSchema>;
export type UpdateCartItemInput = z.infer<typeof updateCartItemSchema>;
export type PlaceOrderInput = z.infer<typeof placeOrderSchema>;
