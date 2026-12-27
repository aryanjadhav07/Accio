import { describe, expect, it } from 'vitest';
import {
  evalTokenSchema,
  loginSchema,
  profileUpdateSchema,
  signupSchema,
} from '@/lib/validation/auth';

describe('evalTokenSchema', () => {
  it('accepts all four diets and normalizes city and allergens', () => {
    for (const diet of ['veg', 'jain', 'eggetarian', 'nonveg'] as const) {
      const parsed = evalTokenSchema.parse({
        diet,
        allergens: [' Peanut ', 'PEANUT', 'dairy'],
        city: 'bengaluru',
        budget: 500,
      });
      expect(parsed.diet).toBe(diet);
      expect(parsed.city).toBe('Bengaluru');
      expect(parsed.allergens).toEqual(['peanut', 'dairy']);
      expect(parsed.budget).toBe(500);
    }
  });

  it('rejects unknown diet or unsupported city', () => {
    expect(() =>
      evalTokenSchema.parse({ diet: 'vegan', allergens: [], city: 'Bengaluru' })
    ).toThrow();
    expect(() =>
      evalTokenSchema.parse({ diet: 'veg', allergens: [], city: 'Atlantis' })
    ).toThrow();
  });

  it('allows omitted budget and defaults allergens to empty array', () => {
    const parsed = evalTokenSchema.parse({ diet: 'jain', city: 'Mumbai' });
    expect(parsed.allergens).toEqual([]);
    expect(parsed.budget).toBeUndefined();
  });
});

describe('signupSchema / loginSchema / profileUpdateSchema', () => {
  it('enforces paired lat/lng coordinates', () => {
    expect(() =>
      signupSchema.parse({
        email: 'a@example.com',
        password: 'password123',
        lat: 12.97,
      })
    ).toThrow();
    expect(() =>
      profileUpdateSchema.parse({ lat: 12.97 })
    ).toThrow();
  });

  it('rejects empty profile update', () => {
    expect(() => profileUpdateSchema.parse({})).toThrow();
  });

  it('normalizes login email to lowercase', () => {
    const parsed = loginSchema.parse({
      email: 'USER@Example.com',
      password: 'secret',
    });
    expect(parsed.email).toBe('user@example.com');
  });
});
