const CLAIM_STATUSES = new Set(['', 'open', 'closed']);
const CLAIM_SORTS = new Set(['updated_desc', 'loss_date_desc', 'loss_date_asc']);

export function normalizeCustomerClaimFilters(value = {}) {
  const q = typeof value.q === 'string' ? value.q.trim() : '';
  const status = value.status ?? '';
  const sort = value.sort ?? 'updated_desc';
  if (q.length > 100 || !CLAIM_STATUSES.has(status) || !CLAIM_SORTS.has(sort)) return null;
  return { q, status, sort };
}

export function customerClaimsQuery({ clientId, filters, limit = 25 } = {}) {
  if (typeof clientId !== 'string' || !clientId.trim() || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new TypeError('A selected client and bounded page size are required.');
  }
  const normalized = normalizeCustomerClaimFilters(filters);
  if (!normalized) throw new TypeError('Unsupported Customer 360 claim filters.');
  const query = new URLSearchParams({ clientId, limit: String(limit), sort: normalized.sort });
  if (normalized.q) query.set('q', normalized.q);
  if (normalized.status) query.set('status', normalized.status);
  return query.toString();
}
