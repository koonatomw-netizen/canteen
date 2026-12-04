export interface TodayBatchRow {
  id: string;
  menu_id: string | null;
  meat_option_id?: string | null;
  menu_name_snapshot: string;
  production_date: string;
  quantity_produced: number;
  created_at: string;
  meat_options: { name: string } | null;
}

export interface TodayMeatLine { name: string; boxes: number; }
export interface TodayMenuLine { key: string; name: string; boxes: number; meats: TodayMeatLine[]; }
export interface TodaySummary { totalBoxes: number; batchCount: number; menus: TodayMenuLine[]; }

/**
 * What has been recorded for `today`: totals plus one line per menu with its meat
 * breakdown. Menus are listed with the most recently recorded one first.
 */
export function summarizeToday(rows: readonly TodayBatchRow[], today: string): TodaySummary {
  const menus = new Map<string, TodayMenuLine & { latest: string }>();
  let totalBoxes = 0;
  let batchCount = 0;
  for (const row of rows) {
    if (row.production_date !== today) continue;
    const boxes = Number(row.quantity_produced) || 0;
    totalBoxes += boxes; batchCount += 1;
    const key = row.menu_id ?? `name:${row.menu_name_snapshot}`;
    const line = menus.get(key) ?? { key, name: row.menu_name_snapshot, boxes: 0, meats: [], latest: '' };
    line.boxes += boxes;
    if (row.created_at > line.latest) line.latest = row.created_at;
    const meatName = row.meat_options?.name ?? '';
    const meat = line.meats.find((item) => item.name === meatName);
    if (meat) meat.boxes += boxes; else line.meats.push({ name: meatName, boxes });
    menus.set(key, line);
  }
  const ordered = [...menus.values()]
    .sort((a, b) => b.latest.localeCompare(a.latest) || a.name.localeCompare(b.name))
    .map(({ latest: _latest, meats, ...line }) => ({ ...line, meats: [...meats].sort((a, b) => b.boxes - a.boxes || a.name.localeCompare(b.name)) }));
  return { totalBoxes, batchCount, menus: ordered };
}
