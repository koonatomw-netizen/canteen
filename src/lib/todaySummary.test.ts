import { describe, expect, it } from 'vitest';
import { summarizeToday, type TodayBatchRow } from './todaySummary';

const row = (menu: string, meat: string | null, boxes: number, created: string, date = '2026-12-10'): TodayBatchRow => ({
  id: `${menu}-${meat}-${created}`, menu_id: menu.toLowerCase(), menu_name_snapshot: menu, production_date: date, quantity_produced: boxes, created_at: created, meat_options: meat ? { name: meat } : null,
});

describe('summarizeToday', () => {
  const today = '2026-12-10';

  it('totals boxes and batches for today only', () => {
    const s = summarizeToday([row('Pad Thai', 'Beef', 8, '2026-12-10T08:00:00Z'), row('Pad Thai', 'Chicken', 6, '2026-12-10T08:05:00Z'), row('Old', 'Beef', 99, '2026-12-09T08:00:00Z', '2026-12-09')], today);
    expect(s.totalBoxes).toBe(14);
    expect(s.batchCount).toBe(2);
    expect(s.menus).toHaveLength(1);
  });

  it('groups a menu and splits it by meat, biggest first', () => {
    const s = summarizeToday([row('Pad Thai', 'Beef', 4, '2026-12-10T08:00:00Z'), row('Pad Thai', 'Chicken', 9, '2026-12-10T08:05:00Z'), row('Pad Thai', 'Beef', 2, '2026-12-10T09:00:00Z')], today);
    expect(s.menus[0]).toMatchObject({ name: 'Pad Thai', boxes: 15, meats: [{ name: 'Chicken', boxes: 9 }, { name: 'Beef', boxes: 6 }] });
  });

  it('lists the most recently recorded menu first', () => {
    const s = summarizeToday([row('A', 'Beef', 1, '2026-12-10T08:00:00Z'), row('B', 'Beef', 1, '2026-12-10T10:00:00Z'), row('C', 'Beef', 1, '2026-12-10T09:00:00Z')], today);
    expect(s.menus.map((m) => m.name)).toEqual(['B', 'C', 'A']);
  });

  it('copes with nothing recorded and with a missing meat option', () => {
    expect(summarizeToday([], today)).toEqual({ totalBoxes: 0, batchCount: 0, menus: [] });
    expect(summarizeToday([row('A', null, 3, '2026-12-10T08:00:00Z')], today).menus[0]!.meats).toEqual([{ name: '', boxes: 3 }]);
  });
});
