import { describe, expect, it } from 'vitest';
import { mealOf } from './meal';

describe('mealOf', () => {
  it('treats morning and midday batches as lunch (Bangkok time)', () => {
    expect(mealOf('2026-12-08T02:30:00Z')).toBe('lunch'); // 09:30
    expect(mealOf('2026-12-08T04:46:00Z')).toBe('lunch'); // 11:46
    expect(mealOf('2026-12-08T07:59:00Z')).toBe('lunch'); // 14:59
  });

  it('treats batches from 15:00 on as dinner', () => {
    expect(mealOf('2026-12-08T08:00:00Z')).toBe('dinner'); // 15:00
    expect(mealOf('2026-12-08T10:55:00Z')).toBe('dinner'); // 17:55
    expect(mealOf('2026-12-08T16:59:00Z')).toBe('dinner'); // 23:59
  });

  it('uses Bangkok, not UTC, around midnight', () => {
    expect(mealOf('2026-12-08T17:30:00Z')).toBe('lunch'); // 00:30 next day, before 15:00
  });
});
