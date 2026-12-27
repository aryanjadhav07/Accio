import 'server-only';
import { eq } from 'drizzle-orm';
import { CITY_DEFAULTS, normalizeCity } from '../constants';
import { getDb } from '../db';
import { profiles } from '../db/schema';
import { AppError } from '../errors';
import type { ProfileUpdateInput } from '../validation/auth';
import { toProfileView, type ProfileView } from './auth';

export async function getProfile(userId: string): Promise<ProfileView> {
  const db = getDb();
  const [profile] = await db
    .select()
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .limit(1);

  if (!profile) {
    throw new AppError('PROFILE_NOT_FOUND', 'Profile not found.', 404);
  }
  return toProfileView(profile);
}

export async function updateProfile(
  userId: string,
  input: ProfileUpdateInput
): Promise<ProfileView> {
  const db = getDb();
  const current = await getProfile(userId);

  const nextCity = input.city ?? normalizeCity(current.city);
  const cityChanged = input.city !== undefined && input.city !== current.city;
  const fallbackCoords =
    cityChanged && nextCity ? CITY_DEFAULTS[nextCity] : undefined;

  const [updated] = await db
    .update(profiles)
    .set({
      address: input.address ?? (fallbackCoords ? fallbackCoords.address : current.address),
      city: input.city ?? current.city,
      lat: input.lat ?? (fallbackCoords ? fallbackCoords.lat : current.lat),
      lng: input.lng ?? (fallbackCoords ? fallbackCoords.lng : current.lng),
      diet: input.diet ?? current.diet,
      allergens: input.allergens ?? current.allergens,
      defaultBudget:
        input.default_budget !== undefined
          ? input.default_budget
          : current.default_budget,
      updatedAt: new Date(),
    })
    .where(eq(profiles.userId, userId))
    .returning();

  if (!updated) {
    throw new AppError('PROFILE_NOT_FOUND', 'Profile not found.', 404);
  }
  return toProfileView(updated);
}
