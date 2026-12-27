import type { Diet } from '../constants';
import { AppError } from '../errors';

export const EXTRA_CONFIRM_THRESHOLD_INR = 2000;
export const CONFIRMATION_TTL_MINUTES = 10;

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
