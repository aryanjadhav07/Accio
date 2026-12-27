import 'server-only';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { SignJWT, jwtVerify } from 'jose';
import {
  AUTH_COOKIE_NAME,
  BCRYPT_ROUNDS,
  CITY_DEFAULTS,
  JWT_TTL_SECONDS,
  type Diet,
} from '../constants';
import { getDb } from '../db';
import { profiles, users } from '../db/schema';
import { AppError } from '../errors';
import type { LoginInput, SignupInput } from '../validation/auth';

export interface AuthTokenClaims {
  sub: string;
  email: string;
  isEval: boolean;
}

export interface AuthUserSummary {
  id: string;
  email: string;
  is_eval: boolean;
  created_at: Date;
}

export interface ProfileView {
  user_id: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  default_budget: number | null;
  updated_at: Date;
}

function getJwtSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters long.');
  }
  return new TextEncoder().encode(secret);
}

export function toProfileView(row: typeof profiles.$inferSelect): ProfileView {
  return {
    user_id: row.userId,
    address: row.address,
    city: row.city,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet,
    allergens: row.allergens,
    default_budget: row.defaultBudget,
    updated_at: row.updatedAt,
  };
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(
  password: string,
  hash: string
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function signAuthToken(
  claims: AuthTokenClaims,
  ttlSeconds = JWT_TTL_SECONDS
): Promise<string> {
  return new SignJWT({ email: claims.email, isEval: claims.isEval })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.sub)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(getJwtSecret());
}

export async function verifyAuthToken(token: string): Promise<AuthTokenClaims> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret(), {
      algorithms: ['HS256'],
    });
    if (
      typeof payload.sub !== 'string' ||
      typeof payload.email !== 'string' ||
      typeof payload.isEval !== 'boolean'
    ) {
      throw new AppError('UNAUTHORIZED', 'Invalid token claims.', 401);
    }
    return {
      sub: payload.sub,
      email: payload.email,
      isEval: payload.isEval,
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError('UNAUTHORIZED', 'Invalid or expired token.', 401);
  }
}

export function extractTokenFromRequest(request: Request): string | null {
  const authHeader = request.headers.get('authorization');
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    return match ? match[1].trim() : null;
  }

  const cookieHeader = request.headers.get('cookie');
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const [rawName, ...rest] = part.trim().split('=');
    if (rawName === AUTH_COOKIE_NAME) {
      const val = rest.join('=').trim();
      return val ? decodeURIComponent(val) : null;
    }
  }
  return null;
}

export async function requireAuth(request: Request): Promise<AuthTokenClaims> {
  const token = extractTokenFromRequest(request);
  if (!token) {
    throw new AppError('UNAUTHORIZED', 'Authentication required.', 401);
  }
  const claims = await verifyAuthToken(token);

  // Confirm the user still exists so tokens for deleted accounts are rejected.
  const db = getDb();
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, claims.sub))
    .limit(1);
  if (!user) {
    throw new AppError('UNAUTHORIZED', 'Account no longer exists.', 401);
  }
  return claims;
}

export async function signupUser(input: SignupInput): Promise<{
  user: AuthUserSummary;
  profile: ProfileView;
  token: string;
}> {
  const db = getDb();
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);

  if (existing) {
    throw new AppError('EMAIL_EXISTS', 'An account with this email already exists.', 409);
  }

  const passwordHash = await hashPassword(input.password);
  const cityDefault = CITY_DEFAULTS[input.city];

  const [createdUser] = await db
    .insert(users)
    .values({
      email: input.email,
      passwordHash,
      isEval: false,
    })
    .returning();

  const [createdProfile] = await db
    .insert(profiles)
    .values({
      userId: createdUser.id,
      address: input.address ?? cityDefault.address,
      city: input.city,
      lat: input.lat ?? cityDefault.lat,
      lng: input.lng ?? cityDefault.lng,
      diet: input.diet,
      allergens: input.allergens,
      defaultBudget: input.default_budget ?? null,
    })
    .returning();

  const token = await signAuthToken({
    sub: createdUser.id,
    email: createdUser.email,
    isEval: false,
  });

  return {
    user: {
      id: createdUser.id,
      email: createdUser.email,
      is_eval: createdUser.isEval,
      created_at: createdUser.createdAt,
    },
    profile: toProfileView(createdProfile),
    token,
  };
}

export async function loginUser(input: LoginInput): Promise<{
  user: AuthUserSummary;
  profile: ProfileView;
  token: string;
}> {
  const db = getDb();
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);

  // Use a single error message for unknown email and wrong password to avoid enumeration.
  if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
    throw new AppError('INVALID_CREDENTIALS', 'Invalid email or password.', 401);
  }

  const [profile] = await db
    .select()
    .from(profiles)
    .where(eq(profiles.userId, user.id))
    .limit(1);

  if (!profile) {
    throw new AppError('PROFILE_MISSING', 'User profile not found.', 500);
  }

  const token = await signAuthToken({
    sub: user.id,
    email: user.email,
    isEval: user.isEval,
  });

  return {
    user: {
      id: user.id,
      email: user.email,
      is_eval: user.isEval,
      created_at: user.createdAt,
    },
    profile: toProfileView(profile),
    token,
  };
}

export function authCookieOptions() {
  return {
    name: AUTH_COOKIE_NAME,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: JWT_TTL_SECONDS,
  };
}
