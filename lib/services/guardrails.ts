import { createHash } from 'node:crypto';
import type { Diet } from '../constants';
import { AppError } from '../errors';

export const EXTRA_CONFIRM_THRESHOLD_INR = 2000;
export const CONFIRMATION_TTL_MINUTES = 5;

export interface GuardrailDish {
  id: string;
  name: string;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
}

export interface GuardrailProfile {
  diet: Diet;
  allergens: string[];
  default_budget?: number | null;
}

export interface HighValueCheck {
  required: boolean;
  exceeds_2000: boolean;
  exceeds_budget: boolean;
  budget: number | null;
  reasons: string[];
}

export function isDishAllowedForDiet(
  dish: Pick<GuardrailDish, 'vegType' | 'jainFriendly'>,
  diet: Diet
): boolean {
  switch (diet) {
    case 'jain':
      return dish.vegType === 'veg' && dish.jainFriendly;
    case 'veg':
      return dish.vegType === 'veg';
    case 'eggetarian':
      return dish.vegType === 'veg' || dish.vegType === 'egg';
    case 'nonveg':
      return true;
  }
}

export function findDishAllergenConflicts(
  dish: Pick<GuardrailDish, 'allergens'>,
  userAllergens: string[]
): string[] {
  if (userAllergens.length === 0 || dish.allergens.length === 0) return [];
  const blocked = new Set(userAllergens.map((a) => a.trim().toLowerCase()));
  return dish.allergens
    .map((a) => a.trim().toLowerCase())
    .filter((a) => blocked.has(a));
}

export function assertDishSafeForProfile(
  dish: GuardrailDish,
  profile: GuardrailProfile
): void {
  const conflicts = findDishAllergenConflicts(dish, profile.allergens);
  if (conflicts.length > 0) {
    throw new AppError(
      'ALLERGEN_CONFLICT',
      `Blocked "${dish.name}" (${dish.id}): contains your allergen(s) ${conflicts.join(', ')}.`,
      400,
      { dish_id: dish.id, allergens: conflicts }
    );
  }

  if (!isDishAllowedForDiet(dish, profile.diet)) {
    throw new AppError(
      'DIET_VIOLATION',
      `Blocked "${dish.name}" (${dish.id}): not allowed for diet "${profile.diet}".`,
      400,
      { dish_id: dish.id, diet: profile.diet, veg_type: dish.vegType, jain_friendly: dish.jainFriendly }
    );
  }
}

export function requiresExtraConfirmation(subtotal: number): boolean {
  return subtotal > EXTRA_CONFIRM_THRESHOLD_INR;
}

export function evaluateHighValueAck(
  subtotal: number,
  defaultBudget: number | null
): HighValueCheck {
  const exceeds2000 = subtotal > EXTRA_CONFIRM_THRESHOLD_INR;
  const exceedsBudget = defaultBudget !== null && subtotal > defaultBudget;
  const reasons: string[] = [];
  if (exceeds2000) {
    reasons.push(
      `Order total ₹${subtotal} is above the ₹${EXTRA_CONFIRM_THRESHOLD_INR} high-value threshold.`
    );
  }
  if (exceedsBudget) {
    reasons.push(
      `Order total ₹${subtotal} is above your budget of ₹${defaultBudget}.`
    );
  }
  return {
    required: exceeds2000 || exceedsBudget,
    exceeds_2000: exceeds2000,
    exceeds_budget: exceedsBudget,
    budget: defaultBudget,
    reasons,
  };
}

// Deterministic hash binds a confirmation id to the exact restaurant, dishes, quantities, and prices.
export function computeCartHash(
  restaurantId: string,
  items: ReadonlyArray<{ dish_id: string; quantity: number; unit_price: number }>
): string {
  const canonical = JSON.stringify({
    restaurant_id: restaurantId,
    items: [...items]
      .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
      .map((i) => ({
        dish_id: i.dish_id,
        quantity: i.quantity,
        unit_price: i.unit_price,
      })),
  });
  return createHash('sha256').update(canonical).digest('hex');
}
