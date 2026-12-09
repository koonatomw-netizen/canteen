import { mealOf, type Meal } from './meal';

export interface BreakdownProduction { created_at?: string | null; quantity_produced: number; }
export interface BreakdownWaste { waste_date: string; quantity: number; reason: string; production_batches?: { created_at?: string | null; production_date: string } | null; }

export interface MealRow { meal: Meal; made: number; wasted: number; rate: number | null; }

/**
 * Lunch and dinner from the time each batch was added. Waste follows the batch it came from, and only
 * counts batches made inside the range, so the rate compares like with like.
 */
export function mealBreakdown(production: readonly BreakdownProduction[], waste: readonly BreakdownWaste[], rangeStart: string): MealRow[] {
  return (['lunch', 'dinner'] as const).map((meal) => {
    const made = production.filter((row) => row.created_at && mealOf(row.created_at) === meal).reduce((sum, row) => sum + Number(row.quantity_produced), 0);
    const wasted = waste
      .filter((row) => row.production_batches?.created_at && row.production_batches.production_date >= rangeStart && mealOf(row.production_batches.created_at) === meal)
      .reduce((sum, row) => sum + Number(row.quantity), 0);
    return { meal, made, wasted, rate: made > 0 ? Math.round((wasted / made) * 100) : null };
  });
}

/** Reasons that point at planning (too much made) rather than spoilage or accidents. */
export const PLANNING_REASONS = ['leftover unsold', 'overproduced'];

export interface ReasonRow { reason: string; quantity: number; share: number; planning: boolean; }

export function reasonRanking(waste: readonly BreakdownWaste[], limit = 5): ReasonRow[] {
  const totals = new Map<string, number>();
  for (const row of waste) totals.set(row.reason, (totals.get(row.reason) ?? 0) + Number(row.quantity));
  const all = [...totals.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const total = all.reduce((sum, [, quantity]) => sum + quantity, 0);
  return all.slice(0, limit).map(([reason, quantity]) => ({ reason, quantity, share: total > 0 ? Math.round((quantity / total) * 100) : 0, planning: PLANNING_REASONS.includes(reason.trim().toLowerCase()) }));
}

/** Planning waste as a share of all waste (0 to 100), or null when nothing was wasted. */
export function planningShare(waste: readonly BreakdownWaste[]): number | null {
  const total = waste.reduce((sum, row) => sum + Number(row.quantity), 0);
  if (total <= 0) return null;
  const planning = waste.filter((row) => PLANNING_REASONS.includes(row.reason.trim().toLowerCase())).reduce((sum, row) => sum + Number(row.quantity), 0);
  return Math.round((planning / total) * 100);
}

export interface WeekdayRow { day: number; wasted: number; }

/** Boxes wasted per weekday, Monday first (day 1 to 7, Sunday is 7). Dates are business dates (YYYY-MM-DD). */
export function weekdayWaste(waste: readonly BreakdownWaste[]): WeekdayRow[] {
  const rows: WeekdayRow[] = [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, wasted: 0 }));
  for (const row of waste) {
    const jsDay = new Date(`${row.waste_date}T12:00:00Z`).getUTCDay();
    rows[(jsDay + 6) % 7].wasted += Number(row.quantity);
  }
  return rows;
}
