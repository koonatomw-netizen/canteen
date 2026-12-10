// Room numbers come from the PMS. A new room has to be added here.
export const HOTELS = [
  { code: '4seas', name: '4SEAS', rooms: ['E11', 'E12', 'E21', 'E22', 'E31', 'E32', 'E41', 'E42', 'F11', 'F12', 'F21', 'F22', 'F31', 'F32'] },
  { code: 'patitta', name: 'Patitta', rooms: ['103', '202', '203', '204', '205', '304', '305', '402'] },
  { code: 'nimmana', name: 'The Nimman(a)', rooms: ['B506', 'C511', 'C711'] },
  { code: 'hillside3', name: 'Hillside 3', rooms: ['R102/1', 'R102/2'] },
] as const;

export type HotelCode = (typeof HOTELS)[number]['code'];

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** One planned clean. `start` and `end` are "HH:MM", or empty while still being typed. */
export interface Slot { room: string; start: string; end: string; }
export interface SavedSlot extends Slot { hotel: HotelCode; weekday: number; }

/** Unsaved edits: whole hotel-and-weekday lists, keyed by `dayKey`. */
export type Draft = Record<string, Slot[]>;

export const dayKey = (hotel: HotelCode, weekday: number) => `${hotel}|${weekday}`;

/** 1 = Monday … 7 = Sunday, for a "YYYY-MM-DD" business date. */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00.000Z`).getUTCDay() || 7;
}

export function minutesOf(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

export function slotsFor(saved: SavedSlot[], hotel: HotelCode, weekday: number): Slot[] {
  return saved
    .filter((slot) => slot.hotel === hotel && slot.weekday === weekday)
    .map(({ room, start, end }) => ({ room, start, end }))
    .sort((a, b) => a.start.localeCompare(b.start) || a.room.localeCompare(b.room));
}

export function draftProblem(draft: Draft): { key: string; room: string; problem: 'missing' | 'order' } | null {
  for (const [key, slots] of Object.entries(draft)) {
    for (const slot of slots) {
      if (!slot.start || !slot.end) return { key, room: slot.room, problem: 'missing' };
      if (minutesOf(slot.end) <= minutesOf(slot.start)) return { key, room: slot.room, problem: 'order' };
    }
  }
  return null;
}

export type BoardStatus = 'check' | 'cleaning' | 'upcoming';
export interface BoardRow extends SavedSlot { status: BoardStatus; }

/** Finished rooms that stay on screen; older ones sit behind "Show earlier". */
const RECENT_TO_CHECK = 2;

export function boardRows(saved: SavedSlot[], weekday: number, nowMinutes: number, hotel: HotelCode | 'all') {
  const rows: BoardRow[] = saved
    .filter((slot) => slot.weekday === weekday && (hotel === 'all' || slot.hotel === hotel))
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.room.localeCompare(b.room))
    .map((slot) => ({
      ...slot,
      status: minutesOf(slot.end) <= nowMinutes ? 'check' : minutesOf(slot.start) <= nowMinutes ? 'cleaning' : 'upcoming',
    }));
  const finished = rows.filter((row) => row.status === 'check').sort((a, b) => b.end.localeCompare(a.end));
  const earlier = new Set(finished.slice(RECENT_TO_CHECK));
  return { rows, recent: rows.filter((row) => !earlier.has(row)), earlierCount: earlier.size };
}
