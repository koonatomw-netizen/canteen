import { describe, expect, it } from 'vitest';
import { lastQuantityFor } from './lastQuantity';

const row = (menu_id: string, meat_option_id: string, quantity_produced: number, created_at: string) => ({ menu_id, meat_option_id, quantity_produced, created_at });

describe('lastQuantityFor', () => {
  const rows = [row('a', 'beef', 8, '2026-12-08T08:00:00Z'), row('a', 'beef', 12, '2026-12-09T08:00:00Z'), row('a', 'veg', 4, '2026-12-09T09:00:00Z'), row('b', 'beef', 20, '2026-12-09T10:00:00Z')];

  it('returns the newest batch of the same menu and meat', () => {
    expect(lastQuantityFor(rows, 'a', 'beef')).toBe(12);
    expect(lastQuantityFor(rows, 'a', 'veg')).toBe(4);
  });

  it('does not mix menus or meats', () => {
    expect(lastQuantityFor(rows, 'b', 'veg')).toBeNull();
    expect(lastQuantityFor(rows, 'zzz', 'beef')).toBeNull();
  });

  it('ignores rows with a missing or zero quantity', () => {
    expect(lastQuantityFor([row('a', 'beef', 0, '2026-12-09T08:00:00Z')], 'a', 'beef')).toBeNull();
    expect(lastQuantityFor([{ menu_id: 'a', quantity_produced: 5, created_at: 'x' }], 'a', 'beef')).toBeNull();
  });
});
