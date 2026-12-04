/** Lower-case, accent-free text so "creme" finds "Crème" and case never matters. */
export function normalizeSearch(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Menus whose name contains every word typed, best matches first:
 * name starts with the query, then a word starts with it, then anywhere. Ties are A-Z.
 * An empty query returns everything A-Z.
 */
export function filterMenus<T extends { name: string }>(items: readonly T[], query: string): T[] {
  const q = normalizeSearch(query);
  const alphabetical = (a: T, b: T) => a.name.localeCompare(b.name);
  if (!q) return [...items].sort(alphabetical);
  const tokens = q.split(' ');
  const ranked: { item: T; rank: number }[] = [];
  for (const item of items) {
    const name = normalizeSearch(item.name);
    if (!tokens.every((token) => name.includes(token))) continue;
    const words = name.split(/[^\p{L}\p{N}]+/u);
    const rank = name.startsWith(q) ? 0 : tokens.every((token) => words.some((word) => word.startsWith(token))) ? 1 : 2;
    ranked.push({ item, rank });
  }
  return ranked.sort((a, b) => a.rank - b.rank || alphabetical(a.item, b.item)).map(({ item }) => item);
}
