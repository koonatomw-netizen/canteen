import { addCalendarDays } from './dates';

export interface ClosingRecord { business_date: string; version: number; status: string; }

// The database blocks closing a day while any earlier day with production is still open, so look back far enough to name the blocker.
export const UNCLOSED_LOOKBACK_DAYS = 60;
export const DEFAULT_CLOSING_TIME = '19:00';

/** Dates whose latest closing version is "closed" (a reopened day counts as open again). */
export function closedDates(records: readonly ClosingRecord[]): Set<string> {
  const latest = new Map<string, ClosingRecord>();
  for (const record of records) {
    const current = latest.get(record.business_date);
    if (!current || record.version > current.version) latest.set(record.business_date, record);
  }
  return new Set([...latest.values()].filter((record) => record.status === 'closed').map((record) => record.business_date));
}

/** "19:00" -> 1140. Anything that is not a valid HH:MM falls back to the default. */
export function minutesOfDay(time: string | null | undefined): number {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(time ?? '').trim());
  const hours = match ? Number(match[1]) : NaN; const minutes = match ? Number(match[2]) : NaN;
  if (!match || hours > 23 || minutes > 59) return minutesOfDay(DEFAULT_CLOSING_TIME);
  return hours * 60 + minutes;
}

export interface UnclosedDays {
  /** Past days with production that were never closed, oldest first. */
  overdue: string[];
  /** Today has production, is not closed, and the closing time has passed. */
  todayDue: boolean;
}

/**
 * Which days still need a closing. A day needs one when batches were produced on it;
 * days without production are ignored so holidays never nag. Only the last
 * `lookbackDays` days are considered.
 */
export function findUnclosedDays(input: {
  productionDates: readonly string[];
  closings: readonly ClosingRecord[];
  today: string;
  nowMinutes: number;
  closingTime?: string | null;
  lookbackDays?: number;
}): UnclosedDays {
  const { productionDates, closings, today, nowMinutes, closingTime, lookbackDays = UNCLOSED_LOOKBACK_DAYS } = input;
  const since = addCalendarDays(today, -lookbackDays);
  const closed = closedDates(closings);
  const produced = new Set(productionDates);
  const overdue = [...produced].filter((date) => date >= since && date < today && !closed.has(date)).sort();
  const todayDue = produced.has(today) && !closed.has(today) && nowMinutes >= minutesOfDay(closingTime);
  return { overdue, todayDue };
}

/** Fired by the closing page after a day is closed or reopened, so the reminder refreshes at once. */
export const CLOSING_CHANGED_EVENT = 'canteen:closing-changed';

/**
 * Unclosed days that waste recorded today could get in the way of: a day is affected when one of
 * the wasted batches already existed on it, because closing that day later may need to sell
 * boxes that were wasted in the meantime.
 */
export function daysBlockedByLaterWaste(overdue: readonly string[], batchProductionDates: readonly string[]): string[] {
  return overdue.filter((day) => batchProductionDates.some((produced) => produced <= day));
}
