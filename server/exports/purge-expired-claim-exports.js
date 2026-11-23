import { randomUUID } from 'node:crypto';
import { serializeSafeAuditChanges } from '../audit-changes.js';
import { assertPrivateStorageAdapter, createLocalPrivateStorageAdapter } from '../documents/private-storage.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Shared non-human OCS worker actor, used with a source-tagged request ID so
// an automated expiry cannot be attributed to the export's human creator.
const SYSTEM_WORKER_ACTOR_ID = '00000000-0000-4000-8000-000000000020';

/** Retire expired exports after a 24-hour recovery window with retryable metadata state. */
export async function purgeExpiredClaimExports({ database, root, privateStorageAdapter:configuredPrivateStorageAdapter, batchSize = 100, retentionMs = DAY_MS, now = Date.now(), signal } = {}) {
  if (!database || typeof database.connect !== 'function') throw new TypeError('Export retention requires a database pool.');
  if (!configuredPrivateStorageAdapter && (typeof root !== 'string' || !root)) throw new TypeError('Export retention requires a private storage adapter.');
  const privateStorageAdapter = assertPrivateStorageAdapter(configuredPrivateStorageAdapter ?? createLocalPrivateStorageAdapter({ root }));
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 500) throw new RangeError('Export retention batch must be between 1 and 500.');
  if (!Number.isSafeInteger(retentionMs) || retentionMs < DAY_MS) throw new RangeError('Export retention window must be at least 24 hours.');
  if (!Number.isFinite(now)) throw new TypeError('Export retention clock must be finite.');

  const cutoff = new Date(now - retentionMs);
  let removed = 0;
  for (;;) {
    if (signal?.aborted) return removed;
    const client = await database.connect();
    let inTransaction = false;
    let discardConnection = false;
    const heldClassLocks = [];
    const lockKey = (agencyId) => `${agencyId}:claim_export`;
    const releaseClassLocks = async () => {
      for (const key of heldClassLocks.reverse()) {
        try {
          const unlocked = await client.query('SELECT pg_advisory_unlock(hashtextextended($1,0)) AS unlocked', [key]);
          if (unlocked.rows?.[0]?.unlocked !== true) { discardConnection = true; break; }
        } catch { discardConnection = true; break; }
      }
      heldClassLocks.length = 0;
    };
    try {
      // Find candidate agencies without holding export row locks. The session
      // advisory locks below share a key with hold create/release transactions.
      const agencies = await client.query(`SELECT DISTINCT export.agency_id FROM claim_exports export
        WHERE export.expires_at <= $1 AND NOT EXISTS (
          SELECT 1 FROM agency_retention_holds hold
          WHERE hold.agency_id=export.agency_id AND hold.data_class='claim_export' AND hold.status='active'
        ) ORDER BY export.agency_id LIMIT $2`, [cutoff, batchSize]);
      const agencyIds = [...new Set((agencies.rows ?? []).map(row => row.agency_id))].sort();
      if (agencyIds.some(agencyId => !UUID.test(agencyId))) throw new Error('Claim export retention encountered invalid tenant metadata.');
      if (!agencyIds.length) return removed;

      for (const agencyId of agencyIds) {
        const key = lockKey(agencyId);
        await client.query('SELECT pg_advisory_lock(hashtextextended($1,0))', [key]);
        heldClassLocks.push(key);
      }

      await client.query('BEGIN');
      inTransaction = true;
      // Recheck holds only after acquiring the class locks. A hold create or
      // release cannot commit between this check and private-byte cleanup.
      const rows = await client.query(`SELECT export.id,export.agency_id,export.storage_key,export.status,export.row_count FROM claim_exports export
        WHERE export.expires_at <= $1 AND export.agency_id=ANY($3::uuid[])
          AND NOT EXISTS (
            SELECT 1 FROM agency_retention_holds hold
            WHERE hold.agency_id=export.agency_id AND hold.data_class='claim_export' AND hold.status='active'
          )
        ORDER BY export.expires_at,export.agency_id,export.id LIMIT $2 FOR UPDATE OF export SKIP LOCKED`, [cutoff, batchSize, agencyIds]);
      if (!rows.rows.length) {
        await client.query('COMMIT');
        inTransaction = false;
        return removed;
      }
      const expiredArtifacts = [];
      for (const row of rows.rows) {
        if (signal?.aborted) break;
        const { id, agency_id: agencyId, storage_key: storageKey } = row;
        if (!UUID.test(id) || !UUID.test(agencyId) || storageKey !== `${agencyId}/exports/${id}.csv`) {
          throw new Error('Claim export retention encountered invalid storage metadata.');
        }
        if (!['ready', 'revoked', 'expired'].includes(row.status)
          || !Number.isSafeInteger(row.row_count) || row.row_count < 1 || row.row_count > 1000) {
          throw new Error('Claim export retention encountered invalid lifecycle metadata.');
        }
        const expired = await client.query("UPDATE claim_exports SET status='expired' WHERE agency_id=$1 AND id=$2 AND expires_at <= $3 RETURNING id", [agencyId, id, cutoff]);
        const changed = expired.rowCount ?? 0;
        if (!Number.isSafeInteger(changed) || changed < 0 || changed > 1) throw new Error('Claim export retention returned an invalid row count.');
        if (changed === 1) {
          if (row.status !== 'expired') {
            const eventId = randomUUID();
            await client.query(`INSERT INTO audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
              VALUES($1,$2,$3,'claim_export.expired','claim_export',$4,'success',$5::jsonb,$6)`,
            [eventId, agencyId, SYSTEM_WORKER_ACTOR_ID, id,
              serializeSafeAuditChanges('claim_export.expired', { claimCount: row.row_count, status: 'expired' }), `ocs-export-retention:${eventId}`]);
          }
          expiredArtifacts.push({ id, agencyId, storageKey });
        }
      }
      if (signal?.aborted) {
        await client.query('ROLLBACK');
        inTransaction = false;
        return removed;
      }
      await client.query('COMMIT');
      inTransaction = false;

      // Keep the session locks through both storage and metadata cleanup. Once
      // metadata is marked expired, finish claimed cleanup even if shutdown is
      // requested; otherwise a new hold could race an in-flight byte removal.
      const cleanedArtifacts = [];
      let storageFailure = null;
      for (const artifact of expiredArtifacts) {
        try {
          await privateStorageAdapter.remove({ storageKey: artifact.storageKey });
          cleanedArtifacts.push(artifact);
        } catch (error) { storageFailure = error; break; }
      }
      if (cleanedArtifacts.length) {
        await client.query('BEGIN');
        inTransaction = true;
        let batchRemoved = 0;
        for (const artifact of cleanedArtifacts) {
          const deleted = await client.query("DELETE FROM claim_exports WHERE agency_id=$1 AND id=$2 AND status='expired' AND expires_at <= $3", [artifact.agencyId, artifact.id, cutoff]);
          const deletedCount = deleted.rowCount ?? 0;
          if (!Number.isSafeInteger(deletedCount) || deletedCount < 0 || deletedCount > 1
            || !Number.isSafeInteger(batchRemoved + deletedCount)) {
            throw new Error('Claim export cleanup returned an invalid row count.');
          }
          batchRemoved += deletedCount;
        }
        if (!Number.isSafeInteger(removed + batchRemoved)) throw new Error('Claim export cleanup total is invalid.');
        await client.query('COMMIT');
        inTransaction = false;
        removed += batchRemoved;
      }
      if (storageFailure) throw storageFailure;
      if (signal?.aborted || rows.rows.length < batchSize) return removed;
    } catch (error) {
      if (inTransaction) {
        try { await client.query('ROLLBACK'); inTransaction = false; }
        catch { discardConnection = true; }
      }
      throw error;
    } finally {
      if (heldClassLocks.length && !discardConnection) await releaseClassLocks();
      else heldClassLocks.length = 0;
      client.release(discardConnection);
    }
  }
}
