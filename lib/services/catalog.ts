import 'server-only';
import { eq, inArray } from 'drizzle-orm';
import { getDb } from '../db';
import { dishes, restaurants } from '../db/schema';
import { AppError } from '../errors';
import type { MenuFilters, RestaurantSearchFilters } from '../validation/commerce';
import {
  calculateEtaMinutes,
  calculateTravelMinutes,
  haversineDistanceKm,
} from './geo';
import {
  findDishAllergenConflicts,
  isDishAllowedForDiet,
} from './guardrails';
import { isRestaurantOpenNow } from './hours';
import { getProfile } from './profile';

export interface RestaurantSearchResult {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  is_open_now: boolean;
  price_band: number;
  distance_km: number;
  travel_minutes: number;
  min_eta_minutes: number;
  min_price: number | null;
  matching_dish_count: number;
  matching_dish_names: string[];
}

export interface MenuDishView {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
  diet_allowed: boolean;
  allergen_conflicts: string[];
  safe_for_user: boolean;
}

export async function searchRestaurants(
  userId: string,
  filters: RestaurantSearchFilters,
  now: Date = new Date()
): Promise<{ city: string; count: number; restaurants: RestaurantSearchResult[] }> {
  const db = getDb();
  const profile = await getProfile(userId);

  // Restrict strictly to the authenticated user's delivery city.
  const cityRestaurants = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.city, profile.city));

  const queryLower = filters.q?.toLowerCase();
  const cuisineLower = filters.cuisine?.toLowerCase();

  const candidateRestaurants = cityRestaurants.filter((r) => {
    if (cuisineLower && !r.cuisine.toLowerCase().includes(cuisineLower)) {
      return false;
    }
    if (filters.price_band !== undefined && r.priceBand > filters.price_band) {
      return false;
    }
    if (filters.min_rating !== undefined && r.rating < filters.min_rating) {
      return false;
    }
    if (filters.open_only && !isRestaurantOpenNow(r, now)) {
      return false;
    }
    return true;
  });

  if (candidateRestaurants.length === 0) {
    return { city: profile.city, count: 0, restaurants: [] };
  }

  const candidateIds = candidateRestaurants.map((r) => r.id);
  const candidateDishes = await db
    .select()
    .from(dishes)
    .where(inArray(dishes.restaurantId, candidateIds));

  const dishesByRestaurant = new Map<string, Array<typeof dishes.$inferSelect>>();
  for (const dish of candidateDishes) {
    const bucket = dishesByRestaurant.get(dish.restaurantId) ?? [];
    bucket.push(dish);
    dishesByRestaurant.set(dish.restaurantId, bucket);
  }

  const effectiveDiet = filters.diet ?? profile.diet;
  const results: RestaurantSearchResult[] = [];

  for (const r of candidateRestaurants) {
    const distanceKm = haversineDistanceKm(profile.lat, profile.lng, r.lat, r.lng);
    const travelMinutes = calculateTravelMinutes(distanceKm);
    const menu = dishesByRestaurant.get(r.id) ?? [];

    const restaurantMatchesQuery =
      !queryLower || `${r.name} ${r.cuisine}`.toLowerCase().includes(queryLower);

    const matchingDishes = menu.filter((d) => {
      if (filters.veg && d.vegType !== 'veg') return false;
      if (!isDishAllowedForDiet(d, effectiveDiet)) return false;
      if (!isDishAllowedForDiet(d, profile.diet)) return false;
      if (findDishAllergenConflicts(d, profile.allergens).length > 0) return false;
      if (filters.max_price !== undefined && d.price > filters.max_price) return false;
      const eta = d.prepMinutes + travelMinutes;
      if (filters.max_eta !== undefined && eta > filters.max_eta) return false;
      // Never search restaurant free-text descriptions (untrusted input); match dish names instead.
      if (queryLower && !restaurantMatchesQuery && !d.name.toLowerCase().includes(queryLower)) {
        return false;
      }
      return true;
    });

    if (matchingDishes.length === 0) continue;

    const minPrep = Math.min(...matchingDishes.map((d) => d.prepMinutes));
    const minPrice = Math.min(...matchingDishes.map((d) => d.price));
    const matchingDishNames = Array.from(
      new Set(matchingDishes.map((d) => d.name))
    ).slice(0, 3);
    const openNow = isRestaurantOpenNow(r, now);

    results.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      open_hours: r.openHours,
      is_open: r.isOpen,
      is_open_now: openNow,
      price_band: r.priceBand,
      distance_km: distanceKm,
      travel_minutes: travelMinutes,
      min_eta_minutes: minPrep + travelMinutes,
      min_price: minPrice,
      matching_dish_count: matchingDishes.length,
      matching_dish_names: matchingDishNames,
    });
  }

  results.sort((a, b) => {
    if (a.is_open_now !== b.is_open_now) return a.is_open_now ? -1 : 1;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.min_eta_minutes - b.min_eta_minutes;
  });

  const limited = results.slice(0, filters.limit);
  return { city: profile.city, count: limited.length, restaurants: limited };
}

export async function getMenu(
  userId: string,
  restaurantId: string,
  filters: Partial<MenuFilters> = {},
  now: Date = new Date()
) {
  const db = getDb();
  const profile = await getProfile(userId);

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  if (!restaurant) {
    throw new AppError('RESTAURANT_NOT_FOUND', `Restaurant "${restaurantId}" not found.`, 404);
  }
  if (restaurant.city !== profile.city) {
    throw new AppError(
      'OUT_OF_CITY',
      `Restaurant "${restaurant.name}" (${restaurant.city}) is outside your delivery city (${profile.city}).`,
      400
    );
  }

  const distanceKm = haversineDistanceKm(
    profile.lat,
    profile.lng,
    restaurant.lat,
    restaurant.lng
  );
  const travelMinutes = calculateTravelMinutes(distanceKm);
  const openNow = isRestaurantOpenNow(restaurant, now);

  const rawDishes = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, restaurant.id));

  const menu: MenuDishView[] = rawDishes
    .map((d) => {
      const allergenConflicts = findDishAllergenConflicts(d, profile.allergens);
      const dietAllowed = isDishAllowedForDiet(d, profile.diet);
      return {
        id: d.id,
        restaurant_id: d.restaurantId,
        name: d.name,
        veg_type: d.vegType,
        jain_friendly: d.jainFriendly,
        spice_level: d.spiceLevel,
        allergens: d.allergens,
        price: d.price,
        prep_minutes: d.prepMinutes,
        eta_minutes: calculateEtaMinutes(d.prepMinutes, distanceKm),
        rating: d.rating,
        diet_allowed: dietAllowed,
        allergen_conflicts: allergenConflicts,
        safe_for_user: dietAllowed && allergenConflicts.length === 0,
      };
    })
    .filter((d) => {
      if (filters.veg && d.veg_type !== 'veg') return false;
      if (filters.jain_only && !(d.veg_type === 'veg' && d.jain_friendly)) return false;
      if (filters.max_price !== undefined && d.price > filters.max_price) return false;
      if (filters.min_spice !== undefined && d.spice_level < filters.min_spice) return false;
      if (filters.max_spice !== undefined && d.spice_level > filters.max_spice) return false;
      if (filters.min_rating !== undefined && d.rating < filters.min_rating) return false;
      if (filters.max_eta !== undefined && d.eta_minutes > filters.max_eta) return false;
      if (filters.safe_only && !d.safe_for_user) return false;
      return true;
    })
    .sort((a, b) => b.rating - a.rating || a.price - b.price);

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      rating: restaurant.rating,
      open_hours: restaurant.openHours,
      is_open: restaurant.isOpen,
      is_open_now: openNow,
      price_band: restaurant.priceBand,
      distance_km: distanceKm,
      travel_minutes: travelMinutes,
    },
    dish_count: menu.length,
    dishes: menu,
  };
}
