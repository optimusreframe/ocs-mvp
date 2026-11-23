const STORAGE_KEY = 'ocs.claims-index-preferences.v1';
const DEFAULTS = Object.freeze({ q: '', status: '', sort: 'updated_desc' });
const STATUSES = new Set(['', 'open', 'closed']);
const SORTS = new Set(['updated_desc', 'loss_date_desc', 'loss_date_asc', 'client_asc']);
const MAX_SCOPES = 12;

export function claimsIndexPreferenceScope(actorId, agencyId) {
  if (typeof actorId !== 'string' || !actorId.trim() || typeof agencyId !== 'string' || !agencyId.trim()) return '';
  return `${actorId.trim()}:${agencyId.trim()}`;
}

function normalizePreferences(value = {}) {
  return {
    q: typeof value.q === 'string' ? value.q.trim().slice(0, 100) : DEFAULTS.q,
    status: STATUSES.has(value.status) ? value.status : DEFAULTS.status,
    sort: SORTS.has(value.sort) ? value.sort : DEFAULTS.sort,
  };
}

function readStore(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(STORAGE_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function readClaimsIndexPreferences(storage, scope) {
  if (!scope) return { ...DEFAULTS };
  return normalizePreferences(readStore(storage)[scope]);
}

export function writeClaimsIndexPreferences(storage, scope, preferences) {
  if (!storage || !scope) return false;
  try {
    const store = readStore(storage);
    store[scope] = { ...normalizePreferences(preferences), updatedAt: Date.now() };
    const newest = Object.entries(store)
      .filter(([, value]) => value && typeof value === 'object')
      .sort((left, right) => Number(right[1].updatedAt || 0) - Number(left[1].updatedAt || 0))
      .slice(0, MAX_SCOPES);
    storage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(newest)));
    return true;
  } catch {
    return false;
  }
}

export function sameClaimsIndexRequest(expected, current) {
  return Boolean(expected && current
    && expected.requestToken === current.requestToken
    && expected.actorId === current.actorId
    && expected.agencyId === current.agencyId
    && expected.q === current.q
    && expected.status === current.status
    && expected.sort === current.sort);
}
