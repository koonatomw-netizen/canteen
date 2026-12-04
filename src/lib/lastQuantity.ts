export interface QuantityRow {
  menu_id: string | null;
  meat_option_id?: string | null;
  quantity_produced: number;
  created_at: string;
}

/** Boxes in the most recent batch of this menu and meat option, or null if there is none. */
export function lastQuantityFor(rows: readonly QuantityRow[], menuId: string, meatOptionId: string): number | null {
  let latest: QuantityRow | null = null;
  for (const row of rows) {
    if (row.menu_id !== menuId || row.meat_option_id !== meatOptionId) continue;
    if (!latest || row.created_at > latest.created_at) latest = row;
  }
  const quantity = latest ? Number(latest.quantity_produced) : NaN;
  return Number.isFinite(quantity) && quantity > 0 ? quantity : null;
}
