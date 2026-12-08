// Turns the stored per-batch counts of one closing into the per-menu lines staff typed,
// so the activity log can show them again after a day is reopened.

export interface LoggedCount {
  daily_closing_id: string;
  production_batch_id: string;
  expected_quantity: number;
  physical_remaining_quantity: number;
  calculated_sold_quantity: number;
  stock_adjustment_quantity: number;
  adjustment_reason: string | null;
  production_batches: { menu_name_snapshot: string; meat_option_id: string | null } | null;
}

export interface LoggedChange {
  occurred_at: string;
  entity_type: string;
  entity_id: string;
  before_data: Record<string, unknown> | null;
}

export interface ClosingLogLine {
  key: string;
  menu: string;
  meat: string | null;
  available: number;
  left: number;
  sold: number;
  adjustment: number;
  reason: string | null;
}

export function summarizeClosingLog(counts: LoggedCount[], closedAt: string, changes: LoggedChange[], meatNames: Map<string, string>): ClosingLogLine[] {
  // A batch can be corrected after a reopen. The oldest change made after this closing
  // holds, in its "before" values, what the batch was called when it was counted.
  const atClose = new Map<string, Record<string, unknown>>();
  const closedTime = Date.parse(closedAt);
  const later = changes
    .filter((change) => change.entity_type === 'production_batches' && change.before_data && Date.parse(change.occurred_at) > closedTime)
    .sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at));
  for (const change of later) if (!atClose.has(change.entity_id)) atClose.set(change.entity_id, change.before_data!);

  const lines = new Map<string, ClosingLogLine>();
  for (const count of counts) {
    // Older batches that were already used up are stored with zeros; they are noise here.
    if (!count.expected_quantity && !count.physical_remaining_quantity) continue;
    const batch = { ...count.production_batches, ...atClose.get(count.production_batch_id) } as { menu_name_snapshot?: string; meat_option_id?: string | null };
    const menu = batch.menu_name_snapshot ?? 'Food item';
    const meat = batch.meat_option_id ? meatNames.get(batch.meat_option_id) ?? null : null;
    const key = JSON.stringify([menu, batch.meat_option_id ?? null]);
    const line = lines.get(key) ?? { key, menu, meat, available: 0, left: 0, sold: 0, adjustment: 0, reason: null };
    line.available += count.expected_quantity;
    line.left += count.physical_remaining_quantity;
    line.sold += count.calculated_sold_quantity;
    line.adjustment += count.stock_adjustment_quantity;
    line.reason ??= count.adjustment_reason;
    lines.set(key, line);
  }
  return Array.from(lines.values()).sort((a, b) => a.menu.localeCompare(b.menu) || (a.meat ?? '').localeCompare(b.meat ?? ''));
}
