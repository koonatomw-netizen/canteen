import { describe, expect, it } from 'vitest';
import { summarizeClosingLog, type LoggedCount } from './closingLog';

const meats = new Map([['beef', 'Beef'], ['chicken', 'Chicken']]);
const closedAt = '2026-12-07T12:15:25Z';

function count(batch: string, meat: string, expected: number, left: number, sold: number): LoggedCount {
  return { daily_closing_id: 'c1', production_batch_id: batch, expected_quantity: expected, physical_remaining_quantity: left, calculated_sold_quantity: sold, stock_adjustment_quantity: 0, adjustment_reason: null, production_batches: { menu_name_snapshot: 'Bowl', meat_option_id: meat } };
}

describe('summarizeClosingLog', () => {
  it('adds batches of one menu and meat together and skips used-up batches', () => {
    const lines = summarizeClosingLog([count('a', 'beef', 5, 0, 5), count('b', 'beef', 9, 8, 1), count('c', 'chicken', 0, 0, 0)], closedAt, [], meats);
    expect(lines).toEqual([expect.objectContaining({ menu: 'Bowl', meat: 'Beef', available: 14, left: 8, sold: 6 })]);
  });

  it('keeps the meat a batch had when it was counted, even if corrected later', () => {
    const changes = [
      { occurred_at: '2026-12-09T00:00:00Z', entity_type: 'production_batches', entity_id: 'a', before_data: { meat_option_id: 'beef' } },
      { occurred_at: '2026-12-08T03:21:15Z', entity_type: 'production_batches', entity_id: 'a', before_data: { meat_option_id: 'chicken' } },
      { occurred_at: '2026-12-07T10:00:00Z', entity_type: 'production_batches', entity_id: 'a', before_data: { meat_option_id: 'beef' } },
    ];
    const lines = summarizeClosingLog([count('a', 'beef', 8, 8, 0)], closedAt, changes, meats);
    expect(lines[0].meat).toBe('Chicken');
  });
});
