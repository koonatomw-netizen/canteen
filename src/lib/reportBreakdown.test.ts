import { describe, expect, it } from 'vitest';
import { mealBreakdown, planningShare, reasonRanking, weekdayWaste } from './reportBreakdown';

const lunchAt = '2026-12-08T03:00:00Z'; // 10:00 Bangkok
const dinnerAt = '2026-12-08T12:00:00Z'; // 19:00 Bangkok
const wasteOf = (quantity: number, created_at: string, production_date = '2026-12-08', reason = 'Expired', waste_date = '2026-12-09') => ({ quantity, reason, waste_date, production_batches: { created_at, production_date } });

describe('mealBreakdown', () => {
  it('splits made and wasted by the time the batch was added', () => {
    const rows = mealBreakdown(
      [{ created_at: lunchAt, quantity_produced: 20 }, { created_at: dinnerAt, quantity_produced: 10 }],
      [wasteOf(2, lunchAt), wasteOf(5, dinnerAt)],
      '2026-12-01',
    );
    expect(rows).toEqual([{ meal: 'lunch', made: 20, wasted: 2, rate: 10 }, { meal: 'dinner', made: 10, wasted: 5, rate: 50 }]);
  });

  it('ignores waste from batches made before the range, and has no rate without production', () => {
    const rows = mealBreakdown([], [wasteOf(4, lunchAt, '2026-11-20')], '2026-12-01');
    expect(rows[0]).toEqual({ meal: 'lunch', made: 0, wasted: 0, rate: null });
  });
});

describe('reasonRanking and planningShare', () => {
  const waste = [wasteOf(6, lunchAt, '2026-12-08', 'Overproduced'), wasteOf(3, lunchAt, '2026-12-08', 'Expired'), wasteOf(1, lunchAt, '2026-12-08', 'Spoiled'), wasteOf(2, lunchAt, '2026-12-08', 'Overproduced')];
  it('ranks reasons, flags planning ones and gives shares', () => {
    const ranked = reasonRanking(waste);
    expect(ranked.map((row) => [row.reason, row.quantity, row.share, row.planning])).toEqual([['Overproduced', 8, 67, true], ['Expired', 3, 25, false], ['Spoiled', 1, 8, false]]);
  });
  it('planning share of all waste', () => {
    expect(planningShare(waste)).toBe(67);
    expect(planningShare([])).toBeNull();
  });
});

describe('weekdayWaste', () => {
  it('adds up per weekday, Monday first', () => {
    // 2026-12-07 is a Monday, 2026-12-13 a Sunday
    const rows = weekdayWaste([wasteOf(3, lunchAt, '2026-12-01', 'x', '2026-12-07'), wasteOf(2, lunchAt, '2026-12-01', 'x', '2026-12-14'), wasteOf(4, lunchAt, '2026-12-01', 'x', '2026-12-13')]);
    expect(rows[0]).toEqual({ day: 1, wasted: 5 });
    expect(rows[6]).toEqual({ day: 7, wasted: 4 });
    expect(rows).toHaveLength(7);
  });
});
