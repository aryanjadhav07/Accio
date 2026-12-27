export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];

export const VEG_TYPES = ['veg', 'egg', 'nonveg'] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const CITIES = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Chennai',
  'Pune',
] as const;
export type City = (typeof CITIES)[number];

// City-center coordinates used when eval tokens or signups omit explicit lat/lng.
export const CITY_DEFAULTS: Record<
  City,
  { address: string; lat: number; lng: number }
> = {
  Bengaluru: { address: 'MG Road, Bengaluru', lat: 12.9716, lng: 77.5946 },
  Mumbai: { address: 'Andheri West, Mumbai', lat: 19.076, lng: 72.8777 },
  Delhi: { address: 'Connaught Place, Delhi', lat: 28.6139, lng: 77.209 },
  Hyderabad: { address: 'Banjara Hills, Hyderabad', lat: 17.385, lng: 78.4867 },
  Chennai: { address: 'T Nagar, Chennai', lat: 13.0827, lng: 80.2707 },
  Pune: { address: 'Koregaon Park, Pune', lat: 18.5204, lng: 73.8567 },
};

export const AUTH_COOKIE_NAME = 'twiggy_token';
export const JWT_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days for interactive sessions.
export const EVAL_JWT_TTL_SECONDS = 60 * 60 * 24; // 24 hours for automated eval runs.
export const BCRYPT_ROUNDS = 10;

export function normalizeCity(input: string): City | null {
  const trimmed = input.trim().toLowerCase();
  const match = CITIES.find((c) => c.toLowerCase() === trimmed);
  return match ?? null;
}

export function normalizeAllergens(input: string[]): string[] {
  const cleaned = input.map((a) => a.trim().toLowerCase()).filter(Boolean);
  return Array.from(new Set(cleaned));
}
