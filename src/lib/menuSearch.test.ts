import { describe, expect, it } from 'vitest';
import { filterMenus, normalizeSearch } from './menuSearch';

const menus = ['Teriyaki Bowl', 'Chicken Teriyaki', 'Pad Thai', 'Crème Brûlée', 'Green Curry', 'ข้าวผัดกะเพรา', 'Steak Mashed Potatoes'].map((name) => ({ name }));
const names = (q: string) => filterMenus(menus, q).map((m) => m.name);

describe('menu search', () => {
  it('returns every menu A-Z for an empty query', () => {
    expect(names('  ')).toEqual([...menus].map((m) => m.name).sort((a, b) => a.localeCompare(b)));
  });

  it('ignores case, accents and extra spaces', () => {
    expect(names('CREME')).toEqual(['Crème Brûlée']);
    expect(normalizeSearch('  Crème   Brûlée ')).toBe('creme brulee');
  });

  it('needs every typed word, in any order', () => {
    expect(names('bowl teri')).toEqual(['Teriyaki Bowl']);
    expect(names('curry steak')).toEqual([]);
  });

  it('ranks names that start with the query first, then word starts, then the rest', () => {
    expect(names('teri')).toEqual(['Teriyaki Bowl', 'Chicken Teriyaki']);
    const ranked = filterMenus(['Superbowl Special', 'Chicken bowl', 'Bowl of Rice', 'Teriyaki Bowl'].map((name) => ({ name })), 'bowl').map((m) => m.name);
    expect(ranked).toEqual(['Bowl of Rice', 'Chicken bowl', 'Teriyaki Bowl', 'Superbowl Special']);
  });

  it('matches anywhere inside a name as a last resort', () => {
    expect(names('ta')).toEqual(['Steak Mashed Potatoes']);
  });

  it('works for Thai names', () => {
    expect(names('กะเพรา')).toEqual(['ข้าวผัดกะเพรา']);
    expect(names('ข้าว')).toEqual(['ข้าวผัดกะเพรา']);
  });
});
