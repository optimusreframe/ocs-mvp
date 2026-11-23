export function failedEmailClaimChoicePage(previous, error, { append = false } = {}) {
  const currentItems = Array.isArray(previous?.items) ? previous.items : [];
  const currentCursor = typeof previous?.cursor === 'string' ? previous.cursor : '';
  const keepPage = append && Boolean(currentCursor);
  return Object.freeze({
    items: Object.freeze(keepPage ? [...currentItems] : []),
    cursor: keepPage ? currentCursor : '',
    hasMore: keepPage && Boolean(previous?.hasMore),
    error: String(error || 'No se pudieron cargar los claims.'),
  });
}
