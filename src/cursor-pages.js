/** Merge an append-only cursor page without losing the rows already displayed. */
export function appendCursorPage(current, next) {
  if (!next || !Array.isArray(next.items)) throw new TypeError('A valid next cursor page is required.');
  if (current == null) return next;
  if (!Array.isArray(current.items)) throw new TypeError('The current cursor page is invalid.');

  const seen = new Set(current.items.map((item) => item?.id).filter(Boolean));
  const items = [...current.items];
  for (const item of next.items) {
    if (!item?.id || !seen.has(item.id)) items.push(item);
    if (item?.id) seen.add(item.id);
  }
  return Object.freeze({ items: Object.freeze(items), nextCursor: next.nextCursor ?? null });
}

