import 'server-only';
import { randomBytes, randomUUID } from 'node:crypto';
import { CITY_DEFAULTS, EVAL_JWT_TTL_SECONDS } from '../constants';
import { getDb } from '../db';
import { profiles, users } from '../db/schema';
import type { EvalTokenInput } from '../validation/auth';
import { hashPassword, signAuthToken } from './auth';

export async function createEvalUserAndToken(
  input: EvalTokenInput
): Promise<{ token: string }> {
  const db = getDb();
  const email = `eval-${randomUUID()}@eval.twiggy.local`;
  // Random password hash ensures eval users cannot be logged into via email/password.
  const passwordHash = await hashPassword(randomBytes(32).toString('hex'));
  const cityDefault = CITY_DEFAULTS[input.city];

  const [createdUser] = await db
    .insert(users)
    .values({
      email,
      passwordHash,
      isEval: true,
    })
    .returning({ id: users.id, email: users.email });

  await db.insert(profiles).values({
    userId: createdUser.id,
    address: cityDefault.address,
    city: input.city,
    lat: cityDefault.lat,
    lng: cityDefault.lng,
    diet: input.diet,
    allergens: input.allergens,
    defaultBudget: input.budget ?? null,
  });

  const token = await signAuthToken(
    {
      sub: createdUser.id,
      email: createdUser.email,
      isEval: true,
    },
    EVAL_JWT_TTL_SECONDS
  );

  return { token };
}
