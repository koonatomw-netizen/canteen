export interface HintProduction { menuId: string | null; meatId: string | null; date: string; quantity: number; }
export interface HintAmount { menuId: string | null; meatId: string | null; quantity: number; }

export interface ProductionHint {
  /** How many times this food was made in the period. */
  runs: number;
  avgMade: number;
  avgSold: number;
  wastePercent: number | null;
  suggested: number;
  /** Above this many boxes the form warns that the batch is bigger than recent sales support. */
  comfortableMax: number;
}

const SAFETY_MARGIN = 1.1;
const WARN_MARGIN = 1.3;
const MIN_RUNS = 2;
const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * What recent sales say about one food (menu and meat): average made and sold each time it was made,
 * how much of it was thrown away, and a suggested batch size (average sold plus a small margin).
 * Returns null until the food has been made at least twice and has at least one closed day of sales,
 * so one odd day, or a food whose days were never closed, cannot steer the kitchen.
 */
export function productionHint(input: { production: readonly HintProduction[]; sold: readonly HintAmount[]; waste: readonly HintAmount[] }, menuId: string, meatId: string): ProductionHint | null {
  const same = (row: { menuId: string | null; meatId: string | null }) => row.menuId === menuId && row.meatId === meatId;
  const made = input.production.filter(same);
  const runs = new Set(made.map((row) => row.date)).size;
  if (runs < MIN_RUNS) return null;
  const madeTotal = made.reduce((sum, row) => sum + row.quantity, 0);
  // Sales are only known for closed days. With no closed day for this food there is nothing to compare, so show no hint.
  const soldRows = input.sold.filter(same);
  if (soldRows.length === 0) return null;
  const soldTotal = soldRows.reduce((sum, row) => sum + row.quantity, 0);
  const wasteTotal = input.waste.filter(same).reduce((sum, row) => sum + row.quantity, 0);
  const avgSold = soldTotal / runs;
  const suggested = Math.max(1, Math.ceil(avgSold * SAFETY_MARGIN));
  return {
    runs,
    avgMade: round1(madeTotal / runs),
    avgSold: round1(avgSold),
    wastePercent: madeTotal > 0 ? Math.round((wasteTotal / madeTotal) * 100) : null,
    suggested,
    comfortableMax: Math.max(suggested, Math.ceil(avgSold * WARN_MARGIN)),
  };
}
