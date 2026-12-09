export type StockRecordMode = 'waste' | 'stock-out';

export function getStockRecordMode(closingStatus: string | null): StockRecordMode {
  return closingStatus === 'closed' ? 'stock-out' : 'waste';
}

export interface FifoBatch { id: string; production_date: string; quantity_remaining: number; created_at?: string | null; }
export interface FifoSlice { batchId: string; productionDate: string; quantity: number; }

/**
 * Split a quantity over batches of one food, oldest first in the order the daily closing uses:
 * made date, then when the batch was added, then id. A `firstBatchId` (a batch picked on purpose,
 * for example from the Stock page) is used before the others. Returns null when the batches
 * together hold fewer boxes than asked for.
 */
export function allocateFifo(batches: readonly FifoBatch[], quantity: number, firstBatchId?: string | null): FifoSlice[] | null {
  if (!Number.isInteger(quantity) || quantity < 1) return null;
  const oldestFirst = batches.map((batch, index) => ({ batch, index })).sort((a, b) =>
    Number(b.batch.id === firstBatchId) - Number(a.batch.id === firstBatchId)
    || a.batch.production_date.localeCompare(b.batch.production_date)
    || (a.batch.created_at ?? '').localeCompare(b.batch.created_at ?? '')
    || a.batch.id.localeCompare(b.batch.id)
    || a.index - b.index);
  const slices: FifoSlice[] = [];
  let left = quantity;
  for (const { batch } of oldestFirst) {
    if (left === 0) break;
    const take = Math.min(left, Math.max(0, batch.quantity_remaining));
    if (take > 0) { slices.push({ batchId: batch.id, productionDate: batch.production_date, quantity: take }); left -= take; }
  }
  return left === 0 ? slices : null;
}
