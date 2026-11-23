import { randomUUID } from 'node:crypto';
import { serializeSafeAuditChanges } from '../audit-changes.js';
import pg from 'pg';
import { pathToFileURL } from 'node:url';
import { assertOcsLocalAdminMigrationDatabaseUrl, localAdminDatabaseUrl } from '../db/local-config.js';
import { runLocalOperationSafely } from '../safe-operational-error.js';

const { Pool } = pg;
const DAY_MS = 24 * 60 * 60 * 1000;
const SYSTEM_WORKER_ACTOR_ID = '00000000-0000-4000-8000-000000000020';

/** Remove terminal queue metadata only after replay snapshots expire; export artifacts have a separate lifecycle. */
export async function purgeExpiredClaimExportJobs({ database, batchSize = 250, retentionMs, now = Date.now(), signal } = {}) {
  if (!database || typeof database.connect !== 'function') throw new TypeError('Claim export job retention requires a database pool.');
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000) throw new RangeError('Claim export job retention batch must be between 1 and 1000.');
  if (!Number.isSafeInteger(retentionMs) || retentionMs < DAY_MS) throw new RangeError('Claim export job retention period must be explicitly configured and at least 24 hours.');
  if (!Number.isFinite(now)) throw new TypeError('Claim export job retention clock must be finite.');
  const cutoff = new Date(now - retentionMs);
  let removed = 0;
  for (;;) {
    if (signal?.aborted) return removed;
    const client = await database.connect();
    let inTransaction = false;
    let discardClient = false;
    try {
      await client.query('BEGIN');
      inTransaction = true;
      const rows = await client.query(`SELECT job.agency_id,job.id FROM claim_export_jobs job
        WHERE job.status IN ('ready','failed','cancelled') AND job.updated_at <= $1
          AND NOT EXISTS (SELECT 1 FROM agency_retention_holds hold
            WHERE hold.agency_id=job.agency_id AND hold.data_class='claim_export_job' AND hold.status='active')
          AND NOT EXISTS (SELECT 1 FROM idempotency_records replay
            WHERE replay.agency_id=job.agency_id AND replay.operation IN ('claim-export-job.create','claim-export-job.cancel')
              AND replay.response_body->>'id'=job.id::text AND replay.expires_at>clock_timestamp())
        ORDER BY job.updated_at,job.agency_id,job.id LIMIT $2 FOR UPDATE OF job SKIP LOCKED`, [cutoff, batchSize]);
      // Serialize queue metadata removal with class-wide hold creation/release.
      const agencyIds = [...new Set(rows.rows.map(row => row.agency_id))].sort();
      for (const agencyId of agencyIds) await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`${agencyId}:claim_export_job`]);
      let batchRemoved = 0;
      for (const row of rows.rows) {
        if (signal?.aborted) break;
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`claim-export-job:${row.agency_id}:${row.id}`]);
        if (signal?.aborted) break;
        const deleted = await client.query(`DELETE FROM claim_export_jobs job
          WHERE job.agency_id=$1 AND job.id=$2 AND job.status IN ('ready','failed','cancelled') AND job.updated_at <= $3
            AND NOT EXISTS (SELECT 1 FROM agency_retention_holds hold
              WHERE hold.agency_id=job.agency_id AND hold.data_class='claim_export_job' AND hold.status='active')
            AND NOT EXISTS (SELECT 1 FROM idempotency_records replay
              WHERE replay.agency_id=job.agency_id AND replay.operation IN ('claim-export-job.create','claim-export-job.cancel')
                AND replay.response_body->>'id'=job.id::text AND replay.expires_at>clock_timestamp())`, [row.agency_id, row.id, cutoff]);
        const rowCount = deleted.rowCount ?? 0;
        if (!Number.isSafeInteger(rowCount) || rowCount < 0 || rowCount > 1 || !Number.isSafeInteger(batchRemoved + rowCount)) {
          throw new Error('Claim export job cleanup returned an invalid row count.');
        }
        if (rowCount === 1) {
          const eventId = randomUUID();
          await client.query(`INSERT INTO audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
            VALUES($1,$2,$3,'claim_export_job.purged','claim_export_job',$4,'success',$5::jsonb,$6)`,
          [eventId, row.agency_id, SYSTEM_WORKER_ACTOR_ID, row.id,
            serializeSafeAuditChanges('claim_export_job.purged', { status: 'purged' }), `ocs-export-job-retention:${eventId}`]);
        }
        batchRemoved += rowCount;
      }
      if (signal?.aborted) {
        await client.query('ROLLBACK');
        inTransaction = false;
        return removed;
      }
      if (!Number.isSafeInteger(removed + batchRemoved)) throw new Error('Claim export job cleanup total is invalid.');
      await client.query('COMMIT');
      inTransaction = false;
      removed += batchRemoved;
      if (rows.rows.length < batchSize || batchRemoved === 0) return removed;
    } catch (error) {
      if (inTransaction) {
        try { await client.query('ROLLBACK'); }
        catch { discardClient = true; }
      }
      throw error;
    } finally {
      client.release(discardClient);
    }
  }
}

async function runLocalPurge() {
  if (process.env.OCS_RUNTIME !== 'local-development') throw new Error('Claim export job retention only runs in OCS_RUNTIME=local-development.');
  const rawRetention = process.env.OCS_CLAIM_EXPORT_JOB_RETENTION_MS;
  if (!rawRetention || !/^\d+$/.test(rawRetention)) throw new Error('Set OCS_CLAIM_EXPORT_JOB_RETENTION_MS explicitly; no retention period is assumed.');
  const connectionString = assertOcsLocalAdminMigrationDatabaseUrl(localAdminDatabaseUrl()).href;
  const database = new Pool({ connectionString, max: 1, application_name: 'ocs-local-claim-export-job-retention' });
  try {
    const removed = await purgeExpiredClaimExportJobs({ database, retentionMs: Number(rawRetention) });
    process.stdout.write(`Expired terminal synthetic claim export jobs removed: ${removed}; artifacts, replay windows, and audit history were retained.\n`);
  } finally {
    await database.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runLocalOperationSafely('Claim export job cleanup', runLocalPurge);
