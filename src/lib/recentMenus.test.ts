import { describe, expect, it } from 'vitest';
import { recentMenuIds } from './recentMenus';

const row = (menu_id: string | null, production_date: string) => ({ menu_id, production_date });

describe('recentMenuIds', () => {
  const today = '2026-12-10';

  it('ranks by how many batches were made in the last 7 days', () => {
    const rows = [row('a', '2026-12-10'), row('b', '2026-12-09'), row('b', '2026-12-08'), row('c', '2026-12-10'), row('c', '2026-12-09'), row('c', '2026-12-04')];
    expect(recentMenuIds(rows, today)).toEqual(['c', 'b', 'a']);
  });

  it('counts the seventh day back but not the eighth', () => {
    expect(recentMenuIds([row('in', '2026-12-04'), row('out', '2026-12-03')], today)).toEqual(['in']);
  });

  it('breaks ties by the most recent production, then by id', () => {
    expect(recentMenuIds([row('old', '2026-12-05'), row('new', '2026-12-09')], today)).toEqual(['new', 'old']);
    expect(recentMenuIds([row('b', '2026-12-09'), row('a', '2026-12-09')], today)).toEqual(['a', 'b']);
  });

  it('ignores batches without a menu and future dates', () => {
    expect(recentMenuIds([row(null, '2026-12-10'), row('x', '2026-12-11')], today)).toEqual([]);
  });

  it('keeps only the requested number of menus', () => {
    const rows = ['a', 'b', 'c', 'd'].map((id) => row(id, '2026-12-10'));
    expect(recentMenuIds(rows, today, 7, 2)).toEqual(['a', 'b']);
  });

  it('puts menus made at the current meal first', () => {
    const at = (menu_id: string, production_date: string, utcHour: number) => ({ menu_id, production_date, created_at: `${production_date}T${String(utcHour).padStart(2, '0')}:00:00Z` });
    // 03:00Z = 10:00 Bangkok (lunch); 12:00Z = 19:00 Bangkok (dinner)
    const rows = [at('lunchy', '2026-12-09', 3), at('lunchy', '2026-12-08', 3), at('dinnery', '2026-12-09', 12), at('dinnery', '2026-12-08', 12), at('dinnery', '2026-12-07', 12)];
    expect(recentMenuIds(rows, today, 7, 5, 'lunch')).toEqual(['lunchy', 'dinnery']);
    expect(recentMenuIds(rows, today, 7, 5, 'dinner')).toEqual(['dinnery', 'lunchy']);
    expect(recentMenuIds(rows, today)).toEqual(['dinnery', 'lunchy']);
  });

  it('shows at most five', () => {
    const rows = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => row(id, '2026-12-09'));
    expect(recentMenuIds(rows, today)).toHaveLength(5);
  });
});
