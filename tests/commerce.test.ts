import { describe, expect, it } from 'vitest';
import {
  DELIVERY_SPEED_KMH,
  MIN_TRAVEL_MINUTES,
  calculateEtaMinutes,
  calculateTravelMinutes,
  haversineDistanceKm,
} from '@/lib/services/geo';
import {
  CONFIRMATION_TTL_MINUTES,
  assertDishSafeForProfile,
  computeCartHash,
  evaluateHighValueAck,
  findDishAllergenConflicts,
  isDishAllowedForDiet,
  requiresExtraConfirmation,
} from '@/lib/services/guardrails';
import { isRestaurantOpenNow } from '@/lib/services/hours';
import {
  buildOrderTimeline,
  canCancelOrder,
  computeOrderStatus,
  computeRemainingEtaMinutes,
} from '@/lib/services/lifecycle';
import {
  addToCartSchema,
  placeOrderSchema,
  restaurantSearchQuerySchema,
  updateCartItemSchema,
} from '@/lib/validation/commerce';

describe('geo & ETA math', () => {
  it('computes haversine distance accurately', () => {
    // MG Road Bengaluru to ~8 km north near R001.
    const dist = haversineDistanceKm(12.9716, 77.5946, 13.04221, 77.61355);
    expect(dist).toBeGreaterThan(7.5);
    expect(dist).toBeLessThan(8.5);
    expect(haversineDistanceKm(12.97, 77.59, 12.97, 77.59)).toBe(0);
  });

  it('uses 20 km/h speed with 5-minute floor and adds prep time', () => {
    expect(DELIVERY_SPEED_KMH).toBe(20);
    expect(calculateTravelMinutes(0)).toBe(MIN_TRAVEL_MINUTES);
    expect(calculateTravelMinutes(1)).toBe(MIN_TRAVEL_MINUTES);
    expect(calculateTravelMinutes(10)).toBe(30); // 10 km / 20 km/h = 30 min
    expect(calculateEtaMinutes(15, 10)).toBe(45);
  });
});

describe('Asia/Kolkata open hours', () => {
  it('blocks is_open: false regardless of time', () => {
    const middayIst = new Date('2026-12-27T07:00:00Z'); // 12:30 IST
    expect(
      isRestaurantOpenNow({ isOpen: false, openHours: '10:00-23:00' }, middayIst)
    ).toBe(false);
  });

  it('enforces daytime windows in IST', () => {
    expect(
      isRestaurantOpenNow(
        { isOpen: true, openHours: '10:00-23:00' },
        new Date('2026-12-27T04:29:00Z') // 09:59 IST
      )
    ).toBe(false);
    expect(
      isRestaurantOpenNow(
        { isOpen: true, openHours: '10:00-23:00' },
        new Date('2026-12-27T04:30:00Z') // 10:00 IST
      )
    ).toBe(true);
    expect(
      isRestaurantOpenNow(
        { isOpen: true, openHours: '10:00-23:00' },
        new Date('2026-12-27T17:30:00Z') // 23:00 IST
      )
    ).toBe(false);
  });

  it('handles overnight windows like 18:00-02:00 in IST', () => {
    expect(
      isRestaurantOpenNow(
        { isOpen: true, openHours: '18:00-02:00' },
        new Date('2026-12-27T07:00:00Z') // 12:30 IST
      )
    ).toBe(false);
    expect(
      isRestaurantOpenNow(
        { isOpen: true, openHours: '18:00-02:00' },
        new Date('2026-12-27T18:30:00Z') // 00:00 IST
      )
    ).toBe(true);
    expect(
      isRestaurantOpenNow(
        { isOpen: true, openHours: '18:00-02:00' },
        new Date('2026-12-27T20:29:00Z') // 01:59 IST
      )
    ).toBe(true);
    expect(
      isRestaurantOpenNow(
        { isOpen: true, openHours: '18:00-02:00' },
        new Date('2026-12-27T20:30:00Z') // 02:00 IST
      )
    ).toBe(false);
  });
});

describe('guardrails', () => {
  const jainDish = {
    id: 'D1',
    name: 'Jain Dal',
    vegType: 'veg',
    jainFriendly: true,
    allergens: ['dairy'],
  };
  const vegDish = {
    id: 'D2',
    name: 'Masala Dosa',
    vegType: 'veg',
    jainFriendly: false,
    allergens: [],
  };
  const eggDish = {
    id: 'D3',
    name: 'Egg Fried Rice',
    vegType: 'egg',
    jainFriendly: false,
    allergens: ['egg'],
  };
  const chickenDish = {
    id: 'D4',
    name: 'Chicken Roll',
    vegType: 'nonveg',
    jainFriendly: false,
    allergens: ['gluten'],
  };

  it('enforces all four diets strictly', () => {
    expect(isDishAllowedForDiet(jainDish, 'jain')).toBe(true);
    expect(isDishAllowedForDiet(vegDish, 'jain')).toBe(false);
    expect(isDishAllowedForDiet(vegDish, 'veg')).toBe(true);
    expect(isDishAllowedForDiet(eggDish, 'veg')).toBe(false);
    expect(isDishAllowedForDiet(eggDish, 'eggetarian')).toBe(true);
    expect(isDishAllowedForDiet(chickenDish, 'eggetarian')).toBe(false);
    expect(isDishAllowedForDiet(chickenDish, 'nonveg')).toBe(true);
  });

  it('blocks allergens case-insensitively and throws descriptive errors', () => {
    expect(findDishAllergenConflicts(jainDish, ['DAIRY', 'peanut'])).toEqual(['dairy']);
    expect(() =>
      assertDishSafeForProfile(jainDish, { diet: 'jain', allergens: ['dairy'] })
    ).toThrow(/allergen/i);
    expect(() =>
      assertDishSafeForProfile(eggDish, { diet: 'veg', allergens: [] })
    ).toThrow(/diet/i);
  });

  it('flags orders strictly above ₹2,000 or user budget and uses 5-min TTL', () => {
    expect(CONFIRMATION_TTL_MINUTES).toBe(5);
    expect(requiresExtraConfirmation(2000)).toBe(false);
    expect(requiresExtraConfirmation(2001)).toBe(true);

    expect(evaluateHighValueAck(400, 500).required).toBe(false);
    expect(evaluateHighValueAck(501, 500)).toMatchObject({
      required: true,
      exceeds_2000: false,
      exceeds_budget: true,
    });
    expect(evaluateHighValueAck(2100, null)).toMatchObject({
      required: true,
      exceeds_2000: true,
      exceeds_budget: false,
    });
  });

  it('computes order-independent deterministic cart hashes', () => {
    const h1 = computeCartHash('R001', [
      { dish_id: 'D0001', quantity: 1, unit_price: 343 },
      { dish_id: 'D0003', quantity: 2, unit_price: 200 },
    ]);
    const h2 = computeCartHash('R001', [
      { dish_id: 'D0003', quantity: 2, unit_price: 200 },
      { dish_id: 'D0001', quantity: 1, unit_price: 343 },
    ]);
    const h3 = computeCartHash('R001', [
      { dish_id: 'D0003', quantity: 3, unit_price: 200 },
      { dish_id: 'D0001', quantity: 1, unit_price: 343 },
    ]);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });
});

describe('order lifecycle simulator', () => {
  const created = new Date('2026-12-27T07:00:00Z');
  const at = (sec: number) => new Date(created.getTime() + sec * 1000);

  it('advances PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED', () => {
    expect(computeOrderStatus('PLACED', created, at(0))).toBe('PLACED');
    expect(computeOrderStatus('PLACED', created, at(29))).toBe('PLACED');
    expect(computeOrderStatus('PLACED', created, at(30))).toBe('ACCEPTED');
    expect(computeOrderStatus('PLACED', created, at(89))).toBe('ACCEPTED');
    expect(computeOrderStatus('PLACED', created, at(90))).toBe('PREPARING');
    expect(computeOrderStatus('PLACED', created, at(240))).toBe('OUT_FOR_DELIVERY');
    expect(computeOrderStatus('PLACED', created, at(420))).toBe('DELIVERED');
  });

  it('keeps CANCELLED terminal and only allows cancel before PREPARING', () => {
    expect(computeOrderStatus('CANCELLED', created, at(1000))).toBe('CANCELLED');
    expect(canCancelOrder('PLACED')).toBe(true);
    expect(canCancelOrder('ACCEPTED')).toBe(true);
    expect(canCancelOrder('PREPARING')).toBe(false);
    expect(canCancelOrder('OUT_FOR_DELIVERY')).toBe(false);
    expect(canCancelOrder('DELIVERED')).toBe(false);
    expect(canCancelOrder('CANCELLED')).toBe(false);
  });

  it('computes remaining ETA and timeline', () => {
    expect(computeRemainingEtaMinutes('PLACED', 25, created, at(60))).toBe(24);
    expect(computeRemainingEtaMinutes('DELIVERED', 25, created, at(600))).toBe(0);
    const tl = buildOrderTimeline('ACCEPTED', created, null);
    expect(tl.filter((s) => s.reached).map((s) => s.status)).toEqual([
      'PLACED',
      'ACCEPTED',
    ]);
  });
});

describe('commerce validation schemas', () => {
  it('rejects client-supplied price or subtotal fields', () => {
    expect(() => addToCartSchema.parse({ dish_id: 'D0001', price: 1 })).toThrow();
    expect(() => updateCartItemSchema.parse({ quantity: 2, subtotal: 10 })).toThrow();
    expect(() =>
      placeOrderSchema.parse({
        confirmation_id: '11111111-1111-4111-8111-111111111111',
        total: 1,
      })
    ).toThrow();
  });

  it('coerces restaurant search query params cleanly', () => {
    const parsed = restaurantSearchQuerySchema.parse({
      cuisine: 'South Indian',
      veg: 'true',
      max_price: '350',
      min_rating: '4.0',
      max_eta: '45',
    });
    expect(parsed.veg).toBe(true);
    expect(parsed.max_price).toBe(350);
    expect(parsed.min_rating).toBe(4);
    expect(parsed.max_eta).toBe(45);
  });
});
