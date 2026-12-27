import { z } from 'zod';
import {
  DIETS,
  normalizeAllergens,
  normalizeCity,
} from '../constants';

const citySchema = z.string().min(1).transform((val, ctx) => {
  const canonical = normalizeCity(val);
  if (!canonical) {
    ctx.addIssue({
      code: 'custom',
      message: `Unsupported city "${val}". Choose one of: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune.`,
    });
    return z.NEVER;
  }
  return canonical;
});

const allergensSchema = z
  .array(z.string().trim().min(1).max(40))
  .max(30)
  .transform(normalizeAllergens);

const budgetSchema = z.number().int().positive().max(100_000);

const latSchema = z.number().finite().min(-90).max(90);
const lngSchema = z.number().finite().min(-180).max(180);

export const signupSchema = z
  .object({
    email: z.email().trim().toLowerCase().max(254),
    password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
    address: z.string().trim().min(1).max(300).optional(),
    city: citySchema.default('Bengaluru'),
    lat: latSchema.optional(),
    lng: lngSchema.optional(),
    diet: z.enum(DIETS).default('veg'),
    allergens: allergensSchema.default([]),
    default_budget: budgetSchema.nullable().optional(),
  })
  .refine(
    (data) => (data.lat === undefined) === (data.lng === undefined),
    { message: 'Provide both lat and lng together, or omit both.' }
  );

export const loginSchema = z.object({
  email: z.email().trim().toLowerCase().max(254),
  password: z.string().min(1).max(128),
});

export const profileUpdateSchema = z
  .object({
    address: z.string().trim().min(1).max(300).optional(),
    city: citySchema.optional(),
    lat: latSchema.optional(),
    lng: lngSchema.optional(),
    diet: z.enum(DIETS).optional(),
    allergens: allergensSchema.optional(),
    default_budget: budgetSchema.nullable().optional(),
  })
  .refine(
    (data) => (data.lat === undefined) === (data.lng === undefined),
    { message: 'Provide both lat and lng together, or omit both.' }
  )
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one profile field to update.',
  });

export const evalTokenSchema = z.object({
  diet: z.enum(DIETS),
  allergens: allergensSchema.default([]),
  city: citySchema,
  budget: budgetSchema.optional(),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ProfileUpdateInput = z.infer<typeof profileUpdateSchema>;
export type EvalTokenInput = z.infer<typeof evalTokenSchema>;
