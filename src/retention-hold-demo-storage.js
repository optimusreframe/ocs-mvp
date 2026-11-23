const STORAGE_KEY = 'ocs.retention-holds.browser-demo.v1';
const STORAGE_VERSION = 2;
// Kept as a static list so the browser-only store does not pull the admin policy UI into the initial bundle.
const HOLD_CLASSES = new Set(['idempotency_snapshot','claim_export','claim_export_job','policy_extraction_job','policy_extraction_draft','claim_document_extraction_draft','document_metadata','document_blob','document_template_provenance','import_staging','import_source_map','approval_record','portal_request','claim_note','finance_annotation','automation_preview_run','custom_field_backfill','calendar_event','staff_claim_view','staff_client_view','staff_shared_view','support_ticket','mitigation_request','client_record','policyholder_record','property_record','policy_record','claim_record','task_record','task_checklist_record','mortgage_record','portal_identity_binding','mitigation_identity_binding','mitigation_share_record','worker_identity','audit_event','portal_session','stepup_challenge','portal_delivery_outbox','portal_provider_credential_verification_job','client_contact_verification_challenge','relationship_history','configuration_history','adjuster_license_record','agency_configuration','ai_usage_ledger','agency_membership','claim_relationship_record','claim_workflow','communication_match','integration_inbox_event','integration_inbox_draft','finance_source_mirror','mitigation_partner_record','retention_policy_draft','email_attachment_quarantine']);

function emptyDocument() { return { version: STORAGE_VERSION, byAgency: {} }; }

function validHold(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  const validInstant = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
  return typeof item.id === 'string' && item.id.trim().length > 0 && item.id.length <= 200
    && HOLD_CLASSES.has(item.dataClass) && item.scope === 'data_class'
    && typeof item.reference === 'string' && item.reference.trim().length > 0 && item.reference.length <= 160
    && ['active', 'released'].includes(item.status)
    && Number.isSafeInteger(item.version) && item.version > 0
    && validInstant(item.createdAt)
    && (item.releasedAt === undefined || (validInstant(item.releasedAt) && Date.parse(item.releasedAt) >= Date.parse(item.createdAt)));
}

function parseDocument(storage) {
  const raw = storage.getItem(STORAGE_KEY);
  if (raw === null) return { document: emptyDocument(), legacy: false };
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed)) return { document: emptyDocument(), legacy: true };
  if (parsed?.version !== STORAGE_VERSION || !parsed.byAgency || typeof parsed.byAgency !== 'object' || Array.isArray(parsed.byAgency)) {
    throw new TypeError('El almacenamiento de holds demo no tiene un formato válido.');
  }
  return { document: parsed, legacy: false };
}

/** Reads only one agency. Unscoped legacy data is never attributed to an agency. */
export function readRetentionHoldDemoBucket(storage, agencyId) {
  if (!storage || typeof storage.getItem !== 'function' || typeof agencyId !== 'string' || !agencyId.trim()) {
    throw new TypeError('A browser storage adapter and agency ID are required.');
  }
  const { document, legacy } = parseDocument(storage);
  if (legacy) return { items: [], legacy: true, invalidCount: 0 };
  const items = document.byAgency[agencyId] ?? [];
  if (!Array.isArray(items)) throw new TypeError('El estado de holds demo de esta agencia no es válido.');
  const valid = items.filter(validHold);
  const ids = new Set();
  let duplicateCount = 0;
  for (const item of items) {
    if (typeof item?.id !== 'string') continue;
    if (ids.has(item.id)) duplicateCount += 1;
    ids.add(item.id);
  }
  const invalidCount = items.length - valid.length + duplicateCount;
  return { items: invalidCount ? [] : valid, legacy: false, invalidCount };
}

/** Writes a full agency snapshot without replacing other agency buckets. */
export function writeRetentionHoldDemoBucket(storage, agencyId, items) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function'
    || typeof agencyId !== 'string' || !agencyId.trim() || !Array.isArray(items)
    || !items.every(validHold) || new Set(items.map(item => item.id)).size !== items.length) {
    throw new TypeError('A valid agency-scoped demo retention hold snapshot is required.');
  }
  const { document, legacy } = parseDocument(storage);
  if (legacy) throw new TypeError('Los holds demo anteriores no tienen agencia identificable; restablece explícitamente el almacenamiento antes de guardar.');
  const next = { ...document, byAgency: { ...document.byAgency, [agencyId]: items } };
  storage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

/** Removes only the selected agency's holds; legacy data is removed only on explicit reset. */
export function resetRetentionHoldDemoBucket(storage, agencyId) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function'
    || typeof storage.removeItem !== 'function' || typeof agencyId !== 'string' || !agencyId.trim()) {
    throw new TypeError('A writable browser storage adapter and agency ID are required.');
  }
  let parsed;
  try { parsed = parseDocument(storage); }
  catch { storage.removeItem(STORAGE_KEY); return emptyDocument(); }
  const { document, legacy } = parsed;
  if (legacy) { storage.removeItem(STORAGE_KEY); return emptyDocument(); }
  const byAgency = { ...document.byAgency };
  delete byAgency[agencyId];
  const next = { ...document, byAgency };
  storage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}
