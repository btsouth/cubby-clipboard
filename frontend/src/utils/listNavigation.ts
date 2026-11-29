/**
 * The id an Up or Down press selects in a list of clips.
 *
 * With nothing selected (or a selection that is no longer in the list) either
 * key lands on the first row. Movement stops at both ends instead of wrapping.
 * Returns null only for an empty list.
 */
export function steppedSelection<T extends { id: string }>(
  items: readonly T[],
  selectedId: string | null,
  key: 'ArrowUp' | 'ArrowDown'
): string | null {
  if (items.length === 0) return null;
  // An index of -1 (nothing selected) clamps to the first row either way.
  const selectedIndex = items.findIndex((item) => item.id === selectedId);
  const step = key === 'ArrowDown' ? 1 : -1;
  const nextIndex = Math.min(Math.max(selectedIndex + step, 0), items.length - 1);
  return items[nextIndex].id;
}
