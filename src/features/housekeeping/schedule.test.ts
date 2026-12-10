import { describe, expect, it } from 'vitest';
import { boardRows, draftProblem, slotsFor, weekdayOf, type SavedSlot } from './schedule';

const slot = (room: string, start: string, end: string, extra: Partial<SavedSlot> = {}): SavedSlot =>
  ({ hotel: '4seas', weekday: 4, room, start, end, ...extra });

describe('housekeeping schedule', () => {
  it('numbers weekdays from Monday', () => {
    expect(weekdayOf('2026-12-07')).toBe(1);
    expect(weekdayOf('2026-12-10')).toBe(4);
    expect(weekdayOf('2026-12-13')).toBe(7);
  });

  it('marks rooms by the time now, with the end minute already due for a check', () => {
    const { rows } = boardRows([slot('E22', '11:30', '12:00'), slot('E11', '10:00', '11:10'), slot('E21', '11:10', '11:30')], 4, 11 * 60 + 10, 'all');
    expect(rows.map((row) => [row.room, row.status])).toEqual([['E11', 'check'], ['E21', 'cleaning'], ['E22', 'upcoming']]);
  });

  it('keeps only the two most recently finished rooms in view, even when a longer clean started earlier', () => {
    const saved = [slot('E11', '08:00', '11:00'), slot('E12', '08:30', '09:00'), slot('E21', '09:00', '09:30'), slot('E22', '09:30', '10:00'), slot('E31', '12:00', '13:00')];
    const { recent, earlierCount } = boardRows(saved, 4, 11 * 60 + 5, 'all');
    expect(recent.map((row) => row.room)).toEqual(['E11', 'E22', 'E31']);
    expect(earlierCount).toBe(2);
  });

  it('shows only the chosen weekday and hotel', () => {
    const saved = [slot('E11', '09:00', '10:00'), slot('E12', '09:00', '10:00', { weekday: 5 }), slot('103', '09:00', '10:00', { hotel: 'patitta' })];
    expect(boardRows(saved, 4, 0, 'patitta').rows.map((row) => row.room)).toEqual(['103']);
    expect(slotsFor(saved, '4seas', 5)).toEqual([{ room: 'E12', start: '09:00', end: '10:00' }]);
  });

  it('refuses missing or backwards times', () => {
    expect(draftProblem({ '4seas|4': [{ room: 'E11', start: '09:00', end: '' }] })).toMatchObject({ room: 'E11', problem: 'missing' });
    expect(draftProblem({ '4seas|4': [{ room: 'E11', start: '10:00', end: '10:00' }] })).toMatchObject({ problem: 'order' });
    expect(draftProblem({ '4seas|4': [{ room: 'E11', start: '09:00', end: '10:00' }], '4seas|5': [] })).toBeNull();
  });
});
