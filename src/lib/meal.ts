export type Meal = 'lunch' | 'dinner';

/** Batches added before 15:00 Bangkok time are lunch, later ones dinner. Staff enter nothing extra. */
export const LUNCH_ENDS_HOUR = 15;

export function mealOf(createdAt: string): Meal {
  const bangkokHour = (new Date(createdAt).getUTCHours() + 7) % 24;
  return bangkokHour < LUNCH_ENDS_HOUR ? 'lunch' : 'dinner';
}
