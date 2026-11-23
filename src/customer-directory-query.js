export function normalizeCustomerDirectoryQuery(value) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, 100);
}

export function customerDirectoryQuery({ q = '', cursor = null, limit = 100 } = {}) {
  const normalizedLimit = Number.isInteger(limit) && limit > 0 && limit <= 100 ? limit : 100;
  const query = new URLSearchParams({ limit: String(normalizedLimit) });
  const normalizedQuery = normalizeCustomerDirectoryQuery(q);
  if (normalizedQuery) query.set('q', normalizedQuery);
  if (typeof cursor === 'string' && cursor) query.set('cursor', cursor);
  return query.toString();
}
