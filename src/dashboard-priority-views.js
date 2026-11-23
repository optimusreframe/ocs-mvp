export const DASHBOARD_PRIORITY_VIEWS_STORAGE_KEY = 'ocs.dashboard-priority-views.v1';
const STORAGE_KEY = DASHBOARD_PRIORITY_VIEWS_STORAGE_KEY;
const MAX_VIEWS_PER_SCOPE = 12;
const MAX_SCOPES = 12;
const MAX_NAME_LENGTH = 64;
export const DEFAULT_DASHBOARD_PRIORITY_FILTERS = Object.freeze({ reason: 'all', priority: 'all', assignee: 'all', sort: 'due_asc' });
const FILTER_VALUES = Object.freeze({
  reason: new Set(['all', 'overdue', 'due_today']),
  priority: new Set(['all', 'urgent', 'high', 'normal', 'low']),
  sort: new Set(['due_asc', 'urgency_desc', 'assignee_asc']),
});

function validScopePart(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 128
    && !/[\u0000-\u001f\u007f]/.test(value);
}

export function dashboardPriorityViewScope({ actor, role, agencyId } = {}) {
  if (![actor, role, agencyId].every(validScopePart)) return '';
  return JSON.stringify([agencyId, actor, role]);
}

function normalizeName(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  if (!name || name.length > MAX_NAME_LENGTH || /[\u0000-\u001f\u007f]/.test(name)) return null;
  return name;
}

function normalizeFilters(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const normalized = {};
  for (const field of ['reason', 'priority', 'sort']) {
    const candidate = value[field] ?? DEFAULT_DASHBOARD_PRIORITY_FILTERS[field];
    if (typeof candidate !== 'string' || !FILTER_VALUES[field].has(candidate)) return null;
    normalized[field] = candidate;
  }
  const assignee = value.assignee ?? DEFAULT_DASHBOARD_PRIORITY_FILTERS.assignee;
  if (typeof assignee !== 'string' || !assignee || assignee.length > 128
      || !/^[A-Za-z0-9:_-]+$/.test(assignee)) return null;
  normalized.assignee = assignee;
  return { reason: normalized.reason, priority: normalized.priority, assignee: normalized.assignee, sort: normalized.sort };
}

function normalizeView(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const name = normalizeName(value.name);
  const filters = normalizeFilters(value.filters);
  const updatedAt = Number(value.updatedAt);
  if (typeof value.id !== 'string' || !value.id || value.id.length > 128 || !name || !filters
      || !Number.isSafeInteger(updatedAt) || updatedAt < 0) return null;
  return { id: value.id, name, filters, updatedAt };
}

function readRoot(storage) {
  if (!storage || typeof storage.getItem !== 'function') return { ok: false, value: {} };
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return { ok: true, value: {} };
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? { ok: true, value: parsed }
      : { ok: false, value: {} };
  } catch {
    return { ok: false, value: {} };
  }
}

function normalizeScopeViews(value) {
  if (!Array.isArray(value)) return [];
  const seenIds = new Set();
  const seenNames = new Set();
  return value.map(normalizeView).filter((view) => {
    if (!view) return false;
    const nameKey = view.name.toLocaleLowerCase('en');
    if (seenIds.has(view.id) || seenNames.has(nameKey)) return false;
    seenIds.add(view.id);
    seenNames.add(nameKey);
    return true;
  }).sort((left, right) => right.updatedAt - left.updatedAt).slice(0, MAX_VIEWS_PER_SCOPE);
}

function writeScope(storage, root, scope, items) {
  if (!storage || typeof storage.setItem !== 'function') return 'storage_unavailable';
  const safeRoot = Object.fromEntries(Object.entries(root)
    .filter(([key, value]) => validScopePart(key) && Array.isArray(value))
    .map(([key, value]) => [key, normalizeScopeViews(value)]));
  if (!Object.hasOwn(safeRoot, scope) && Object.keys(safeRoot).length >= MAX_SCOPES) return 'scope_limit';
  const next = { ...safeRoot, [scope]: items };
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(next));
    return '';
  } catch {
    return 'storage_unavailable';
  }
}

export function readDashboardPriorityViews(storage, scope) {
  if (!validScopePart(scope)) return [];
  const root = readRoot(storage);
  return root.ok ? normalizeScopeViews(root.value[scope]).map((view) => ({ ...view, filters: { ...view.filters } })) : [];
}

export function saveDashboardPriorityView(storage, scope, input = {}, { now = Date.now, idFactory = () => globalThis.crypto?.randomUUID?.() || `view-${Date.now()}-${Math.random().toString(36).slice(2, 10)}` } = {}) {
  if (!validScopePart(scope)) return { ok: false, reason: 'invalid_scope', items: [] };
  const name = normalizeName(input?.name);
  if (!name) return { ok: false, reason: 'invalid_name', items: readDashboardPriorityViews(storage, scope) };
  const filters = normalizeFilters(input?.filters);
  if (!filters) return { ok: false, reason: 'invalid_filters', items: readDashboardPriorityViews(storage, scope) };
  const root = readRoot(storage);
  if (!root.ok) return { ok: false, reason: 'storage_unavailable', items: [] };
  const items = normalizeScopeViews(root.value[scope]);
  const currentId = typeof input?.id === 'string' ? input.id.trim() : '';
  if (currentId && !items.some((view) => view.id === currentId)) return { ok: false, reason: 'not_found', items };
  if (!currentId && items.length >= MAX_VIEWS_PER_SCOPE) return { ok: false, reason: 'view_limit', items };
  if (items.some((view) => view.id !== currentId && view.name.toLocaleLowerCase('en') === name.toLocaleLowerCase('en'))) {
    return { ok: false, reason: 'duplicate_name', items };
  }
  let id = currentId;
  if (!id) {
    try { id = idFactory(); } catch { id = ''; }
    if (typeof id !== 'string' || !id || id.length > 128 || items.some((view) => view.id === id)) {
      return { ok: false, reason: 'id_unavailable', items };
    }
  }
  let timestamp;
  try { timestamp = Number(now()); } catch { timestamp = NaN; }
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) return { ok: false, reason: 'invalid_timestamp', items };
  const view = { id, name, filters, updatedAt: timestamp };
  const updated = [view, ...items.filter((item) => item.id !== id)].sort((left, right) => right.updatedAt - left.updatedAt);
  const writeError = writeScope(storage, root.value, scope, updated);
  if (writeError) return { ok: false, reason: writeError, items };
  return { ok: true, view, items: updated.map((item) => ({ ...item, filters: { ...item.filters } })) };
}

export function deleteDashboardPriorityView(storage = globalThis.localStorage, scope, id) {
  if (!validScopePart(scope) || typeof id !== 'string' || !id) return { ok: false, reason: 'invalid_scope', items: [] };
  const root = readRoot(storage);
  if (!root.ok) return { ok: false, reason: 'storage_unavailable', items: [] };
  const items = normalizeScopeViews(root.value[scope]);
  if (!items.some((view) => view.id === id)) return { ok: false, reason: 'not_found', items };
  const updated = items.filter((view) => view.id !== id);
  const writeError = writeScope(storage, root.value, scope, updated);
  if (writeError) return { ok: false, reason: writeError, items };
  return { ok: true, items: updated.map((view) => ({ ...view, filters: { ...view.filters } })) };
}
