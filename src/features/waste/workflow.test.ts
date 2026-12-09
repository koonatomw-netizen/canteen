import { describe, expect, it } from 'vitest';
import { allocateFifo, getStockRecordMode } from './workflow';

describe('getStockRecordMode', () => {
  it('uses Waste while the current business day is open or has no closing', () => {
    expect(getStockRecordMode(null)).toBe('waste');
    expect(getStockRecordMode('reopened')).toBe('waste');
  });

  it('uses post-close removal only after the current day is closed', () => {
    expect(getStockRecordMode('closed')).toBe('stock-out');
  });
});

describe('allocateFifo', () => {
  const batches = [
    { id: 'new', production_date: '2026-12-08', quantity_remaining: 8 },
    { id: 'old', production_date: '2026-12-05', quantity_remaining: 3 },
    { id: 'mid', production_date: '2026-12-07', quantity_remaining: 5 },
  ];

  it('takes from the oldest batch first', () => {
    expect(allocateFifo(batches, 2)).toEqual([{ batchId: 'old', productionDate: '2026-12-05', quantity: 2 }]);
  });

  it('spills into the next oldest batches when one is not enough', () => {
    expect(allocateFifo(batches, 10)).toEqual([
      { batchId: 'old', productionDate: '2026-12-05', quantity: 3 },
      { batchId: 'mid', productionDate: '2026-12-07', quantity: 5 },
      { batchId: 'new', productionDate: '2026-12-08', quantity: 2 },
    ]);
  });

  it('uses every box when asked for exactly the total', () => {
    expect(allocateFifo(batches, 16)?.reduce((sum, slice) => sum + slice.quantity, 0)).toBe(16);
  });

  it('returns null when there is not enough stock', () => {
    expect(allocateFifo(batches, 17)).toBeNull();
  });

  it('skips empty batches and rejects non-whole or zero quantities', () => {
    expect(allocateFifo([{ id: 'empty', production_date: '2026-12-01', quantity_remaining: 0 }, ...batches], 1)?.[0]?.batchId).toBe('old');
    expect(allocateFifo(batches, 0)).toBeNull();
    expect(allocateFifo(batches, 1.5)).toBeNull();
  });

  it('orders batches made on the same day by when they were added, like the closing', () => {
    const sameDay = [
      { id: 'dinner', production_date: '2026-12-05', created_at: '2026-12-05T10:30:00Z', quantity_remaining: 2 },
      { id: 'lunch', production_date: '2026-12-05', created_at: '2026-12-05T04:30:00Z', quantity_remaining: 2 },
    ];
    expect(allocateFifo(sameDay, 3)?.map((slice) => slice.batchId)).toEqual(['lunch', 'dinner']);
  });

  it('uses a batch picked on purpose before the older ones', () => {
    expect(allocateFifo(batches, 4, 'new')).toEqual([{ batchId: 'new', productionDate: '2026-12-08', quantity: 4 }]);
    expect(allocateFifo(batches, 10, 'new')?.map((slice) => slice.batchId)).toEqual(['new', 'old']);
  });
});
