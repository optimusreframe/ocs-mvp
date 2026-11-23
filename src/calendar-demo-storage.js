const STORAGE_KEY = 'ocs.browser-demo.calendar.v1';
const STORAGE_VERSION = 2;
const EVENT_TYPES = new Set(['appointment', 'reminder', 'inspection', 'internal']);
const EVENT_STATUSES = new Set(['scheduled', 'confirmed', 'completed', 'cancelled']);

function validEvent(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  const isoInstant = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
  const start = Date.parse(item.startsAt);
  const end = Date.parse(item.endsAt);
  return typeof item.id === 'string' && item.id.trim().length > 0 && item.id.length <= 200
    && typeof item.title === 'string' && item.title.trim().length > 0 && item.title.length <= 200
    && isoInstant(item.startsAt) && isoInstant(item.endsAt) && Number.isFinite(start) && Number.isFinite(end) && end > start
    && EVENT_TYPES.has(item.eventType)
    && typeof item.claimRef === 'string' && item.claimRef.length <= 120
    && EVENT_STATUSES.has(item.status)
    && typeof item.location === 'string' && item.location.length <= 200
    && typeof item.description === 'string' && item.description.length <= 1000
    && Number.isFinite(item.createdAt) && item.createdAt >= 0
    && Number.isFinite(item.updatedAt) && item.updatedAt >= 0;
}

function emptyDocument() {
  return { version: STORAGE_VERSION, byAgency: {} };
}

function parseDocument(storage) {
  const raw = storage.getItem(STORAGE_KEY);
  if (raw === null) return { document: emptyDocument(), legacy: false };
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed)) return { document: emptyDocument(), legacy: true };
  if (parsed?.version !== STORAGE_VERSION || !parsed.byAgency || typeof parsed.byAgency !== 'object' || Array.isArray(parsed.byAgency)) {
    throw new TypeError('El almacenamiento de agenda demo no tiene un formato válido.');
  }
  return { document: parsed, legacy: false };
}

/** Read only the calendar events stored for the selected agency. */
export function readCalendarDemoBucket(storage, agencyId) {
  if (!storage || typeof storage.getItem !== 'function' || typeof agencyId !== 'string' || !agencyId.trim()) {
    throw new TypeError('A browser storage adapter and agency ID are required.');
  }
  const { document, legacy } = parseDocument(storage);
  if (legacy) return { items: [], legacy: true, invalidCount: 0 };
  const items = document.byAgency[agencyId] ?? [];
  if (!Array.isArray(items)) throw new TypeError('El estado de agenda demo de esta agencia no es válido.');
  const valid = items.filter(validEvent);
  const seen = new Set();
  let duplicateCount = 0;
  for (const item of items) {
    if (typeof item?.id !== 'string') continue;
    if (seen.has(item.id)) duplicateCount += 1;
    seen.add(item.id);
  }
  const invalidCount = items.length - valid.length + duplicateCount;
  return { items: invalidCount ? [] : valid, legacy: false, invalidCount };
}

/** Persist a complete validated event snapshot without replacing other agencies. */
export function writeCalendarDemoBucket(storage, agencyId, items) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function'
    || typeof agencyId !== 'string' || !agencyId.trim() || !Array.isArray(items) || !items.every(validEvent)
    || new Set(items.map(item => item.id)).size !== items.length) {
    throw new TypeError('A valid agency-scoped demo calendar snapshot is required.');
  }
  const { document, legacy } = parseDocument(storage);
  if (legacy) throw new TypeError('La agenda demo anterior no tiene una agencia identificable; restablece explícitamente el almacenamiento antes de guardar.');
  const next = { ...document, byAgency: Object.fromEntries([...Object.entries(document.byAgency), [agencyId, items]]) };
  storage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

/** Keep the displayed snapshot unchanged when local persistence rejects a mutation. */
export function commitCalendarDemoSnapshot(currentItems, nextItems, persist) {
  if (!Array.isArray(currentItems) || !Array.isArray(nextItems) || typeof persist !== 'function') {
    return { items: currentItems, persisted: false };
  }
  try {
    if (persist(nextItems)) return { items: nextItems, persisted: true };
  } catch {
    // Persistence errors are reported by the caller's storage adapter.
  }
  return { items: currentItems, persisted: false };
}

/** Remove the current agency bucket; legacy unscoped data is removed only after an explicit reset action. */
export function resetCalendarDemoBucket(storage, agencyId) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function'
    || typeof storage.removeItem !== 'function' || typeof agencyId !== 'string' || !agencyId.trim()) {
    throw new TypeError('A writable browser storage adapter and agency ID are required.');
  }
  let parsed;
  try {
    parsed = parseDocument(storage);
  } catch {
    storage.removeItem(STORAGE_KEY);
    return emptyDocument();
  }
  const { document, legacy } = parsed;
  if (legacy) {
    storage.removeItem(STORAGE_KEY);
    return emptyDocument();
  }
  const byAgency = { ...document.byAgency };
  delete byAgency[agencyId];
  const next = { ...document, byAgency };
  storage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}
