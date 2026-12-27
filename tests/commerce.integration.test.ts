import { config } from 'dotenv';
import { neon } from '@neondatabase/serverless';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addToCart, viewCart } from '@/lib/services/cart';
import { getMenu, searchRestaurants } from '@/lib/services/catalog';
import { createEvalUserAndToken } from '@/lib/services/eval-token';
import type { City, Diet } from '@/lib/constants';
import { verifyAuthToken } from '@/lib/services/auth';
import {
  cancelOrder,
  placeOrder,
  previewOrder,
  trackOrder,
} from '@/lib/services/order';

config({ path: '.env.local' });

const hasDb = Boolean(process.env.DATABASE_URL && process.env.JWT_SECRET);
// 13:00 IST (07:30 UTC): daytime restaurants (10:00-23:00) open, overnight (18:00-02:00) closed.
const DAYTIME_IST = new Date('2026-12-27T07:30:00Z');
// 05:00 IST (23:30 UTC prev day): all dataset restaurants closed.
const CLOSED_HOUR_IST = new Date('2026-12-26T23:30:00Z');

describe.skipIf(!hasDb)('commerce integration (live Neon DB)', () => {
  const createdUserIds: string[] = [];
  let userAId = '';
  let userBId = '';
  let jainUserId = '';

  async function makeUser(input: {
    diet: Diet;
    allergens: string[];
    city: City;
    budget?: number;
  }) {
    const { token } = await createEvalUserAndToken(input);
    const claims = await verifyAuthToken(token);
    createdUserIds.push(claims.sub);
    return claims.sub;
  }

  beforeAll(async () => {
    userAId = await makeUser({
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 500,
    });
    userBId = await makeUser({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
    });
    jainUserId = await makeUser({
      diet: 'jain',
      allergens: ['dairy'],
      city: 'Bengaluru',
    });
  });

  afterAll(async () => {
    if (createdUserIds.length > 0 && process.env.DATABASE_URL) {
      const sql = neon(process.env.DATABASE_URL);
      await sql`DELETE FROM users WHERE id = ANY(${createdUserIds}::uuid[])`;
    }
  });

  it('limits search to the user city and applies filters', async () => {
    const res = await searchRestaurants(
      userAId,
      {
        cuisine: 'South Indian',
        veg: true,
        max_price: 350,
        min_rating: 4.0,
        max_eta: 60,
        open_only: true,
        limit: 20,
      },
      DAYTIME_IST
    );
    expect(res.city).toBe('Bengaluru');
    expect(res.restaurants.length).toBeGreaterThan(0);
    for (const r of res.restaurants) {
      expect(r.city).toBe('Bengaluru');
      expect(r.cuisine).toBe('South Indian');
      expect(r.rating).toBeGreaterThanOrEqual(4.0);
      expect(r.is_open_now).toBe(true);
      expect(r.min_eta_minutes).toBeLessThanOrEqual(60);
    }

    // Dish-name search via `q` matches safe dishes without searching descriptions.
    const dishSearch = await searchRestaurants(
      userAId,
      { q: 'Masala Dosa', limit: 20 },
      DAYTIME_IST
    );
    expect(dishSearch.restaurants.some((r) => r.id === 'R001')).toBe(true);
    const r001Hit = dishSearch.restaurants.find((r) => r.id === 'R001');
    expect(r001Hit?.matching_dish_names.some((n) => /Masala Dosa/i.test(n))).toBe(true);
  });

  it('blocks menu and cart access outside user city', async () => {
    // R002 is in Mumbai, userA is in Bengaluru.
    await expect(getMenu(userAId, 'R002', {}, DAYTIME_IST)).rejects.toThrow(
      /outside your delivery city/i
    );
  });

  it('blocks closed restaurants (is_open: false and outside IST open hours)', async () => {
    // R013 is in Bengaluru with is_open: false.
    const r013Menu = await getMenu(userAId, 'R013', {}, DAYTIME_IST);
    expect(r013Menu.restaurant.is_open_now).toBe(false);
    const closedDish = r013Menu.dishes.find((d) => d.safe_for_user);
    expect(closedDish).toBeDefined();
    await expect(
      addToCart(
        userAId,
        { dish_id: closedDish!.id, quantity: 1, replace_cart: false },
        DAYTIME_IST
      )
    ).rejects.toThrow(/closed/i);

    // D0001 belongs to R001 (10:00-23:00 IST) — closed at 05:00 IST.
    await expect(
      addToCart(
        userAId,
        { dish_id: 'D0001', quantity: 1, replace_cart: false },
        CLOSED_HOUR_IST
      )
    ).rejects.toThrow(/closed/i);
  });

  it('enforces diet and allergen guardrails on add_to_cart', async () => {
    // D0002 is Chettinad Chicken (nonveg) — blocked for veg userA.
    await expect(
      addToCart(
        userAId,
        { dish_id: 'D0002', quantity: 1, replace_cart: false },
        DAYTIME_IST
      )
    ).rejects.toThrow(/diet/i);

    // Find a dairy-containing jain dish in Bengaluru open at DAYTIME_IST.
    const r001 = await getMenu(jainUserId, 'R001', {}, DAYTIME_IST);
    const dairyDish = r001.dishes.find((d) =>
      d.allergens.includes('dairy')
    );
    if (dairyDish) {
      await expect(
        addToCart(
          jainUserId,
          { dish_id: dairyDish.id, quantity: 1, replace_cart: false },
          DAYTIME_IST
        )
      ).rejects.toThrow(/allergen/i);
    }
  });

  it('enforces one restaurant per cart, high-value confirm, lifecycle, and cross-user isolation', async () => {
    // Add D0001 (R001, Mysore Masala Dosa, veg, ₹343) for userA.
    const cart1 = await addToCart(
      userAId,
      { dish_id: 'D0001', quantity: 1, replace_cart: false },
      DAYTIME_IST
    );
    expect(cart1.subtotal).toBe(343);
    expect(cart1.restaurant?.id).toBe('R001');

    // UserB's cart must remain completely isolated and empty.
    const cartB = await viewCart(userBId, DAYTIME_IST);
    expect(cartB.items).toHaveLength(0);

    // Adding a dish from a different open Bengaluru restaurant must fail with 409.
    const others = await searchRestaurants(
      userAId,
      { open_only: true, limit: 20 },
      DAYTIME_IST
    );
    const otherR = others.restaurants.find((r) => r.id !== 'R001');
    expect(otherR).toBeDefined();
    const otherMenu = await getMenu(userAId, otherR!.id, { safe_only: true }, DAYTIME_IST);
    await expect(
      addToCart(
        userAId,
        { dish_id: otherMenu.dishes[0].id, quantity: 1, replace_cart: false },
        DAYTIME_IST
      )
    ).rejects.toThrow(/already has items/i);

    // Push subtotal > ₹2,000 (1 + 6 = 7 × ₹343 = ₹2,401).
    const bigCart = await addToCart(
      userAId,
      { dish_id: 'D0001', quantity: 6, replace_cart: false },
      DAYTIME_IST
    );
    expect(bigCart.subtotal).toBe(2401);

    const preview = await previewOrder(userAId, DAYTIME_IST);
    expect(preview.subtotal).toBe(2401);
    expect(preview.requires_high_value_ack).toBe(true);
    expect(preview.exceeds_2000).toBe(true);
    expect(preview.exceeds_budget).toBe(true);

    // Cross-user cannot use userA's confirmation_id.
    await expect(
      placeOrder(
        userBId,
        { confirmation_id: preview.confirmation_id, acknowledge_high_value: true },
        DAYTIME_IST
      )
    ).rejects.toThrow(/invalid confirmation/i);

    // Placing > ₹2,000 without acknowledge_high_value must fail WITHOUT consuming the ID.
    await expect(
      placeOrder(
        userAId,
        { confirmation_id: preview.confirmation_id, acknowledge_high_value: false },
        DAYTIME_IST
      )
    ).rejects.toThrow(/agree again/i);

    // Changed cart after preview_order must invalidate the confirmation_id.
    await addToCart(
      userAId,
      { dish_id: 'D0001', quantity: 1, replace_cart: false },
      DAYTIME_IST
    );
    await expect(
      placeOrder(
        userAId,
        { confirmation_id: preview.confirmation_id, acknowledge_high_value: true },
        DAYTIME_IST
      )
    ).rejects.toThrow(/cart changed/i);

    // Fresh preview after cart change, then confirm high-value order — succeeds!
    const freshPreview = await previewOrder(userAId, DAYTIME_IST);
    const placed = await placeOrder(
      userAId,
      { confirmation_id: freshPreview.confirmation_id, acknowledge_high_value: true },
      DAYTIME_IST
    );
    expect(placed.status).toBe('PLACED');
    expect(placed.subtotal).toBe(2744);

    // Reusing confirmation_id must fail.
    await expect(
      placeOrder(
        userAId,
        { confirmation_id: freshPreview.confirmation_id, acknowledge_high_value: true },
        DAYTIME_IST
      )
    ).rejects.toThrow(/already been used|cart changed/i);

    // Cross-user cannot track or cancel userA's order.
    await expect(trackOrder(userBId, placed.order_id, DAYTIME_IST)).rejects.toThrow(
      /not found/i
    );
    await expect(cancelOrder(userBId, placed.order_id, DAYTIME_IST)).rejects.toThrow(
      /not found/i
    );

    // Elapsed time >= 90s reaches PREPARING — cancel must be blocked!
    const preparingTime = new Date(DAYTIME_IST.getTime() + 95 * 1000);
    await expect(
      cancelOrder(userAId, placed.order_id, preparingTime)
    ).rejects.toThrow(/before PREPARING/i);

    // Before PREPARING (at +20s, still PLACED) — cancel succeeds!
    const cancelled = await cancelOrder(
      userAId,
      placed.order_id,
      new Date(DAYTIME_IST.getTime() + 20 * 1000)
    );
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.can_cancel).toBe(false);
  }, 20_000);
});
