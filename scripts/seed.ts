import { config } from 'dotenv';
import { readFile } from 'node:fs/promises';

// Neon CLI writes credentials to .env.local; fall back to .env if absent.
config({ path: '.env.local' });
config();
import path from 'node:path';
import { count, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../lib/db';
import { dishes, restaurants } from '../lib/db/schema';

const restaurantSeedSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

// Dataset dishes actually span spice_level 0-5 (README says 1-5); see ASSUMPTIONS.md.
const dishSeedSchema = z.object({
  id: z.string().min(1),
  restaurant_id: z.string().min(1),
  name: z.string().min(1),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
});

const BATCH_SIZE = 200;

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required to run db:seed.');
  }

  const dataDir = path.resolve(process.cwd(), 'data', 'twiggy_genie_v1');
  const [rawRestaurants, rawDishes] = await Promise.all([
    readFile(path.join(dataDir, 'restaurants.json'), 'utf-8'),
    readFile(path.join(dataDir, 'dishes.json'), 'utf-8'),
  ]);

  const parsedRestaurants = z.array(restaurantSeedSchema).parse(JSON.parse(rawRestaurants));
  const parsedDishes = z.array(dishSeedSchema).parse(JSON.parse(rawDishes));
  const db = getDb();

  // Upsert by primary key so re-running the seed stays idempotent and keeps IDs intact.
  await db
    .insert(restaurants)
    .values(
      parsedRestaurants.map((r) => ({
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: r.description,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHours: r.open_hours,
        isOpen: r.is_open,
        priceBand: r.price_band,
      }))
    )
    .onConflictDoUpdate({
      target: restaurants.id,
      set: {
        name: sql`excluded.name`,
        city: sql`excluded.city`,
        cuisine: sql`excluded.cuisine`,
        description: sql`excluded.description`,
        lat: sql`excluded.lat`,
        lng: sql`excluded.lng`,
        rating: sql`excluded.rating`,
        openHours: sql`excluded.open_hours`,
        isOpen: sql`excluded.is_open`,
        priceBand: sql`excluded.price_band`,
      },
    });

  for (let i = 0; i < parsedDishes.length; i += BATCH_SIZE) {
    const batch = parsedDishes.slice(i, i + BATCH_SIZE);
    await db
      .insert(dishes)
      .values(
        batch.map((d) => ({
          id: d.id,
          restaurantId: d.restaurant_id,
          name: d.name,
          vegType: d.veg_type,
          jainFriendly: d.jain_friendly,
          spiceLevel: d.spice_level,
          allergens: d.allergens,
          price: d.price,
          prepMinutes: d.prep_minutes,
          rating: d.rating,
        }))
      )
      .onConflictDoUpdate({
        target: dishes.id,
        set: {
          restaurantId: sql`excluded.restaurant_id`,
          name: sql`excluded.name`,
          vegType: sql`excluded.veg_type`,
          jainFriendly: sql`excluded.jain_friendly`,
          spiceLevel: sql`excluded.spice_level`,
          allergens: sql`excluded.allergens`,
          price: sql`excluded.price`,
          prepMinutes: sql`excluded.prep_minutes`,
          rating: sql`excluded.rating`,
        },
      });
  }

  const [{ restaurantCount }] = await db
    .select({ restaurantCount: count() })
    .from(restaurants);
  const [{ dishCount }] = await db.select({ dishCount: count() }).from(dishes);

  console.log(
    `Seed complete: restaurants=${restaurantCount} (dataset=${parsedRestaurants.length}), dishes=${dishCount} (dataset=${parsedDishes.length})`
  );

  if (
    restaurantCount !== parsedRestaurants.length ||
    dishCount !== parsedDishes.length
  ) {
    throw new Error('Seed count mismatch with dataset files.');
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
