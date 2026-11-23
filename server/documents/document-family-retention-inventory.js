import { createHash } from 'node:crypto';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const actor = '00000000-0000-4000-8000-000000000019';
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
function freeze(value) {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}
export function createDocumentFamilyInventorySnapshot(raw) {
  const wire = JSON.stringify(canonical(raw));
  return Object.freeze({ fingerprint: createHash('sha256').update(wire).digest('hex'), inventory: freeze(JSON.parse(wire)) });
}
function failure(code) {
  return Object.assign(new Error('Document family retention inventory is unavailable.'), { code });
}

/** Private worker review input. Never accepts a storage adapter or grants execution authority. */
export function createDocumentFamilyRetentionInventory(pool) {
  if (!pool || typeof pool.connect !== 'function') throw TypeError('A scoped PostgreSQL pool is required.');
  return Object.freeze({
    async read({ agencyId, documentId, workerActorId, limit = 1000 } = {}) {
      if (!uuid.test(agencyId ?? '') || !uuid.test(documentId ?? '') || workerActorId !== actor
        || !Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw TypeError('A bounded worker family context is required.');
      agencyId = agencyId.toLowerCase(); documentId = documentId.toLowerCase();
      let db, open = false, discard = false;
      try {
        db = await pool.connect();
        open = true; await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');
        await db.query("SET LOCAL lock_timeout='3000ms'");
        await db.query("SET LOCAL statement_timeout='10000ms'");
        await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [agencyId, actor]);
        await db.query('SET LOCAL ROLE ocs_document_blob_retention_worker');
        const result = await db.query('SELECT public.app_read_document_family_retention_inventory($1,$2,$3) AS inventory', [agencyId, documentId, limit]);
        const raw = result.rows?.[0]?.inventory;
        let output = null;
        if (raw !== null) {
          if (!raw || raw.agencyId !== agencyId || raw.documentId !== documentId || raw.executionAllowed !== false
            || raw.coverage !== 'observed_only' || raw.retentionClock !== 'unverified' || raw.storageInspection !== 'not_performed'
            || !Array.isArray(raw.observations) || raw.observations.length > limit || !Array.isArray(raw.objects)
            || raw.objects.length > limit + 1 || raw.metadataDisposition !== 'review_required') throw failure('DOCUMENT_FAMILY_RETENTION_INVENTORY_INVALID');
          output = Object.freeze({ kind: 'ocs-document-family-retention-inventory-v1', private: true, executionAllowed: false,
            ...createDocumentFamilyInventorySnapshot(raw) });
        }
        await db.query('COMMIT'); open = false;
        return output;
      } catch (error) {
        if (open) { try { await db.query('ROLLBACK'); } catch { discard = true; } }
        throw failure(error?.code === '42501' ? 'DOCUMENT_FAMILY_RETENTION_FORBIDDEN'
          : error?.code === '54000' ? 'DOCUMENT_FAMILY_RETENTION_TOO_LARGE' : 'DOCUMENT_FAMILY_RETENTION_INVENTORY_UNAVAILABLE');
      } finally { if (db) { try { db.release(discard); } catch { throw failure('DOCUMENT_FAMILY_RETENTION_INVENTORY_UNAVAILABLE'); } } }
    },
  });
}
