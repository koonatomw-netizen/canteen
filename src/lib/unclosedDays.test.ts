import { describe, expect, it } from 'vitest';
import { closedDates, daysBlockedByLaterWaste, findUnclosedDays, minutesOfDay } from './unclosedDays';

const closing = (business_date: string, version: number, status = 'closed') => ({ business_date, version, status });
const base = { today: '2026-12-04', nowMinutes: 12 * 60, closingTime: '19:00' };

describe('closedDates', () => {
  it('uses the latest version of each day', () => {
    expect([...closedDates([closing('2026-11-30', 1, 'closed'), closing('2026-11-30', 2, 'reopened'), closing('2026-12-01', 1)])]).toEqual(['2026-12-01']);
    expect([...closedDates([closing('2026-11-30', 1, 'reopened'), closing('2026-11-30', 2, 'closed')])]).toEqual(['2026-11-30']);
  });
});

describe('minutesOfDay', () => {
  it('reads HH:MM and falls back to 19:00', () => {
    expect(minutesOfDay('19:00')).toBe(1140);
    expect(minutesOfDay('7:30')).toBe(450);
    expect(minutesOfDay('nonsense')).toBe(1140);
    expect(minutesOfDay('25:00')).toBe(1140);
    expect(minutesOfDay(null)).toBe(1140);
  });
});

describe('findUnclosedDays', () => {
  it('lists past production days that were never closed, oldest first', () => {
    const r = findUnclosedDays({ ...base, productionDates: ['2026-12-03', '2026-12-01', '2026-12-02'], closings: [closing('2026-12-01', 1)] });
    expect(r).toEqual({ overdue: ['2026-12-02', '2026-12-03'], todayDue: false });
  });

  it('ignores days without production so holidays do not nag', () => {
    expect(findUnclosedDays({ ...base, productionDates: [], closings: [] })).toEqual({ overdue: [], todayDue: false });
  });

  it('treats a reopened day as unclosed again', () => {
    const r = findUnclosedDays({ ...base, productionDates: ['2026-12-02'], closings: [closing('2026-12-02', 1), closing('2026-12-02', 2, 'reopened')] });
    expect(r.overdue).toEqual(['2026-12-02']);
  });

  it('only asks to close today after the closing time', () => {
    const input = { ...base, productionDates: ['2026-12-04'], closings: [] };
    expect(findUnclosedDays({ ...input, nowMinutes: 18 * 60 + 59 }).todayDue).toBe(false);
    expect(findUnclosedDays({ ...input, nowMinutes: 19 * 60 }).todayDue).toBe(true);
    expect(findUnclosedDays({ ...input, nowMinutes: 20 * 60, closings: [closing('2026-12-04', 1)] }).todayDue).toBe(false);
  });

  it('looks back 60 days only and never reports today or the future as overdue', () => {
    const r = findUnclosedDays({ ...base, productionDates: ['2026-10-04', '2026-10-05', '2026-12-04', '2026-12-05'], closings: [] });
    expect(r.overdue).toEqual(['2026-10-05']);
  });

});


describe('daysBlockedByLaterWaste', () => {
  const overdue = ['2026-12-02', '2026-12-03'];

  it('lists unclosed days on which the wasted batch already existed', () => {
    expect(daysBlockedByLaterWaste(overdue, ['2026-12-02'])).toEqual(['2026-12-02', '2026-12-03']);
    expect(daysBlockedByLaterWaste(overdue, ['2026-12-03'])).toEqual(['2026-12-03']);
  });

  it('ignores batches made after the unclosed days', () => {
    expect(daysBlockedByLaterWaste(overdue, ['2026-12-04'])).toEqual([]);
  });

  it('uses the earliest batch when several are wasted together', () => {
    expect(daysBlockedByLaterWaste(overdue, ['2026-12-04', '2026-12-03'])).toEqual(['2026-12-03']);
    expect(daysBlockedByLaterWaste([], ['2026-12-01'])).toEqual([]);
  });
});
