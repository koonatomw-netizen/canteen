import { describe, expect, it } from 'vitest';
import { calculateClosing, getBatchBalance, getExpiryStatus, hasNegativeStock, minimumClosingCount } from './stock';

describe('batch stock rules', () => {
  it('carries movements through the selected business date only', () => {
    const movements = [
      { business_date: '2026-10-06', quantity_delta: 10 },
      { business_date: '2026-10-07', quantity_delta: -2 },
      { business_date: '2026-10-08', quantity_delta: -3 },
    ];
    expect(getBatchBalance(movements, '2026-10-07')).toBe(8);
    expect(getBatchBalance(movements)).toBe(5);
  });

  it('derives sales from a smaller closing count and surfaces unexpected stock', () => {
    expect(calculateClosing(20, 8)).toEqual({ expected: 20, physical: 8, sold: 12, adjustment: 0, difference: -12 });
    expect(calculateClosing(8, 9)).toEqual({ expected: 8, physical: 9, sold: 0, adjustment: 1, difference: 1 });
  });

  it('labels expiry relative to a business date', () => {
    expect(getExpiryStatus('2026-10-06', '2026-10-07')).toBe('expired');
    expect(getExpiryStatus('2026-10-07', '2026-10-07')).toBe('today');
    expect(getExpiryStatus('2026-10-08', '2026-10-07')).toBe('tomorrow');
    expect(getExpiryStatus('2026-10-09', '2026-10-07')).toBe('normal');
  });

  it('carries closing leftovers across days, including expiry, until a movement removes them', () => {
    const movements = [
      { business_date: '2026-10-07', quantity_delta: 20 },
      { business_date: '2026-10-07', quantity_delta: -12 },
      { business_date: '2026-10-09', quantity_delta: -2 },
    ];
    expect(getBatchBalance(movements, '2026-10-08')).toBe(8);
    expect(getExpiryStatus('2026-10-07', '2026-10-08')).toBe('expired');
    expect(getBatchBalance(movements, '2026-10-09')).toBe(6);
  });

  it('detects a ledger balance below zero', () => {
    expect(hasNegativeStock([{ business_date: '2026-10-07', quantity_delta: -1 }])).toBe(true);
    expect(hasNegativeStock([{ business_date: '2026-10-07', quantity_delta: 1 }])).toBe(false);
  });
});

describe('minimumClosingCount', () => {
  it('is zero when nothing was removed after the closing day', () => {
    expect(minimumClosingCount([{ expected: 6, laterDelta: 0 }])).toBe(0);
  });

  it('requires boxes wasted on a later day to still be counted at close', () => {
    expect(minimumClosingCount([{ expected: 4, laterDelta: -4 }])).toBe(4);
    expect(minimumClosingCount([{ expected: 7, laterDelta: -3 }])).toBe(3);
  });

  it('follows oldest-batch-first allocation', () => {
    // The oldest batch was fully wasted later, so no sale can be placed on it.
    expect(minimumClosingCount([{ expected: 5, laterDelta: -5 }, { expected: 5, laterDelta: 0 }])).toBe(10);
    // Newer batch wasted later: only the older batch can absorb sales.
    expect(minimumClosingCount([{ expected: 5, laterDelta: 0 }, { expected: 5, laterDelta: -5 }])).toBe(5);
  });
});
