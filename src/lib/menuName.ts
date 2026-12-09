export interface NamedMenu { id: string; name: string; }

/** Lower case with spaces and punctuation removed, so "Pad Thai", "pad-thai" and " PadThai " match. */
export function normalizeMenuName(name: string): string {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/** An existing menu whose name is the same as `name` once spacing, case and punctuation are ignored. */
export function findDuplicateMenu<T extends NamedMenu>(menus: readonly T[], name: string, exceptId?: string): T | null {
  const wanted = normalizeMenuName(name);
  if (!wanted) return null;
  return menus.find((menu) => menu.id !== exceptId && normalizeMenuName(menu.name) === wanted) ?? null;
}
