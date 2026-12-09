import { describe, expect, it } from 'vitest';
import { productionHint } from './productionHint';

const made = (date: string, quantity: number) => ({ menuId: 'm', meatId: 'b', date, quantity });

describe('productionHint', () => {
  it('shows nothing without any closed-day sales for the food', () => {
    expect(productionHint({ production: [made('2026-12-01', 10), made('2026-12-02', 10)], sold: [], waste: [] }, 'm', 'b')).toBeNull();
    expect(productionHint({ production: [made('2026-12-01', 10), made('2026-12-02', 10)], sold: [{ menuId: 'x', meatId: 'b', quantity: 5 }], waste: [] }, 'm', 'b')).toBeNull();
  });

  it('needs the food to have been made at least twice', () => {
    expect(productionHint({ production: [made('2026-12-01', 10)], sold: [{ menuId: 'm', meatId: 'b', quantity: 5 }], waste: [] }, 'm', 'b')).toBeNull();
    expect(productionHint({ production: [], sold: [], waste: [] }, 'm', 'b')).toBeNull();
  });

  it('suggests average sold plus a margin and reports waste', () => {
    const hint = productionHint({
      production: [made('2026-12-01', 10), made('2026-12-02', 10), made('2026-12-03', 10)],
      sold: [{ menuId: 'm', meatId: 'b', quantity: 12 }, { menuId: 'm', meatId: 'b', quantity: 6 }],
      waste: [{ menuId: 'm', meatId: 'b', quantity: 9 }],
    }, 'm', 'b');
    expect(hint).toEqual({ runs: 3, avgMade: 10, avgSold: 6, wastePercent: 30, suggested: 7, comfortableMax: 8 });
  });

  it('ignores other foods and counts two batches on one day as one run', () => {
    const hint = productionHint({
      production: [made('2026-12-01', 5), made('2026-12-01', 5), made('2026-12-02', 10), { menuId: 'x', meatId: 'b', date: '2026-12-03', quantity: 99 }],
      sold: [{ menuId: 'm', meatId: 'b', quantity: 8 }, { menuId: 'x', meatId: 'b', quantity: 50 }],
      waste: [],
    }, 'm', 'b');
    expect(hint?.runs).toBe(2);
    expect(hint?.avgMade).toBe(10);
    expect(hint?.avgSold).toBe(4);
  });

  it('never suggests zero boxes', () => {
    const hint = productionHint({ production: [made('2026-12-01', 4), made('2026-12-02', 4)], sold: [{ menuId: 'm', meatId: 'b', quantity: 0 }], waste: [] }, 'm', 'b');
    expect(hint?.suggested).toBe(1);
  });
});
