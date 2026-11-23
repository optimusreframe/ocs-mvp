const STORAGE_KEY = 'ocs.browser-demo.tasks.v1';
const STORAGE_VERSION = 2;
const TASK_STATUSES = new Set(['open', 'in_progress', 'blocked', 'done', 'cancelled']);
const TASK_PRIORITIES = new Set(['low', 'normal', 'high', 'urgent']);

function validTask(item) {
  return Boolean(item)
    && typeof item.id === 'string' && item.id.trim().length > 0 && item.id.length <= 200
    && typeof item.title === 'string' && item.title.trim().length > 0 && item.title.length <= 200
    && typeof item.claimRef === 'string' && item.claimRef.length <= 200
    && TASK_STATUSES.has(item.status)
    && typeof item.dueDate === 'string' && item.dueDate.length <= 40
    && Number.isFinite(item.createdAt) && item.createdAt >= 0
    && Number.isFinite(item.updatedAt) && item.updatedAt >= 0
    && (item.priority === undefined || TASK_PRIORITIES.has(item.priority))
    && (item.automationProposalId === undefined || typeof item.automationProposalId === 'string')
    && (item.automationRuleId === undefined || typeof item.automationRuleId === 'string')
    && (item.assistantProposalId === undefined || typeof item.assistantProposalId === 'string');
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
    throw new TypeError('El almacenamiento de tareas demo no tiene un formato válido.');
  }
  return { document: parsed, legacy: false };
}

/** Read only the synthetic tasks saved for the currently selected agency. */
export function readTaskDemoBucket(storage, agencyId) {
  if (!storage || typeof storage.getItem !== 'function' || typeof agencyId !== 'string' || !agencyId.trim()) {
    throw new TypeError('A browser storage adapter and agency ID are required.');
  }
  const { document, legacy } = parseDocument(storage);
  if (legacy) return { items: [], legacy: true, invalidCount: 0 };
  const items = document.byAgency[agencyId] ?? [];
  if (!Array.isArray(items)) throw new TypeError('El estado de tareas demo de esta agencia no es válido.');
  const valid = items.filter(validTask);
  const invalidCount = items.length - valid.length;
  return { items: invalidCount ? [] : valid, legacy: false, invalidCount };
}

/** Persist a complete local task snapshot under one agency key. */
export function writeTaskDemoBucket(storage, agencyId, items) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function' || typeof agencyId !== 'string' || !agencyId.trim() || !Array.isArray(items) || !items.every(validTask)) {
    throw new TypeError('A valid agency-scoped demo task snapshot is required.');
  }
  const { document, legacy } = parseDocument(storage);
  if (legacy) throw new TypeError('Las tareas demo antiguas no tienen un tenant identificable; restablece la demo antes de guardar.');
  const next = { ...document, byAgency: Object.fromEntries([...Object.entries(document.byAgency), [agencyId, items]]) };
  storage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

/** Commit a proposed in-memory task snapshot only after browser storage accepts it. */
export function commitTaskDemoSnapshot(currentItems, nextItems, persist) {
  if (!Array.isArray(currentItems) || !Array.isArray(nextItems) || typeof persist !== 'function') {
    return { items: currentItems, persisted: false };
  }
  try {
    if (persist(nextItems)) return { items: nextItems, persisted: true };
  } catch {
    // The storage adapter owns the user-facing error; preserve the confirmed snapshot here.
  }
  return { items: currentItems, persisted: false };
}
