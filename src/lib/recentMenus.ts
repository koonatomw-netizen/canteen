import { addCalendarDays } from './dates';
import { mealOf, type Meal } from './meal';

export interface RecentBatchRow {
  menu_id: string | null;
  production_date: string;
  created_at?: string | null;
}

export const RECENT_MENU_DAYS = 7;
export const RECENT_MENU_LIMIT = 5;

/**
 * Menus produced in the last `days` days (today included), most-made first.
 * When `meal` is given, menus made in that meal (lunch or dinner, from the time the batch was added) come first,
 * because the same menus tend to repeat at the same meal. Ties go to the menu produced most recently, then to the id, so the order is stable.
 * Batches without a menu (history of a removed menu) are ignored.
 */
export function recentMenuIds(rows: RecentBatchRow[], today: string, days = RECENT_MENU_DAYS, limit = RECENT_MENU_LIMIT, meal?: Meal): string[] {
  const since = addCalendarDays(today, -(days - 1));
  const stats = new Map<string, { count: number; latest: string; mealCount: number }>();
  for (const row of rows) {
    if (!row.menu_id || row.production_date < since || row.production_date > today) continue;
    const sameMeal = meal && row.created_at && mealOf(row.created_at) === meal ? 1 : 0;
    const current = stats.get(row.menu_id);
    if (current) {
      current.count += 1;
      current.mealCount += sameMeal;
      if (row.production_date > current.latest) current.latest = row.production_date;
    } else stats.set(row.menu_id, { count: 1, latest: row.production_date, mealCount: sameMeal });
  }
  return [...stats.entries()]
    .sort(([idA, a], [idB, b]) => b.mealCount - a.mealCount || b.count - a.count || b.latest.localeCompare(a.latest) || idA.localeCompare(idB))
    .slice(0, limit)
    .map(([id]) => id);
}
