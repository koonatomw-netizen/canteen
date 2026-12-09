import { describe, expect, it } from 'vitest';
import { findDuplicateMenu, normalizeMenuName } from './menuName';

const menus = [{ id: '1', name: 'Pad Thai' }, { id: '2', name: 'Green Curry (Spicy)' }, { id: '3', name: 'ข้าวผัด กะเพรา' }];

describe('findDuplicateMenu', () => {
  it('ignores case, spacing and punctuation', () => {
    expect(findDuplicateMenu(menus, 'pad thai')?.id).toBe('1');
    expect(findDuplicateMenu(menus, ' PadThai ')?.id).toBe('1');
    expect(findDuplicateMenu(menus, 'Pad-Thai')?.id).toBe('1');
    expect(findDuplicateMenu(menus, 'green curry spicy')?.id).toBe('2');
  });

  it('matches Thai names', () => {
    expect(findDuplicateMenu(menus, 'ข้าวผัดกะเพรา')?.id).toBe('3');
  });

  it('does not match a different menu or an empty name', () => {
    expect(findDuplicateMenu(menus, 'Pad See Ew')).toBeNull();
    expect(findDuplicateMenu(menus, '  ')).toBeNull();
    expect(findDuplicateMenu(menus, '---')).toBeNull();
  });

  it('can skip the menu being renamed', () => {
    expect(findDuplicateMenu(menus, 'Pad Thai', '1')).toBeNull();
    expect(normalizeMenuName('A b-C')).toBe('abc');
  });
});
