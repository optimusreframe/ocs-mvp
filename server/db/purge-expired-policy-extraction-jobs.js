import { randomUUID } from 'node:crypto';
import { serializeSafeAuditChanges } from '../audit-changes.js';
import pg from 'pg';
import { pathToFileURL } from 'node:url';
import { assertOcsLocalAdminMigrationDatabaseUrl, localAdminDatabaseUrl } from './local-config.js';
import { runLocalOperationSafely } from '../safe-operational-error.js';

const { Pool } = pg;
const DAY_MS = 24 * 60 * 60 * 1000;
const SYSTEM_WORKER_ACTOR_ID = '00000000-0000-4000-8000-000000000020';

/** Remove terminal queue metadata only with an explicitly supplied retention period; drafts/audit remain intact. */
export async function purgeExpiredPolicyExtractionJobs({ database, batchSize = 250, retentionMs, now = Date.now(), signal } = {}) {
  if (!database || typeof database.connect !== 'function') throw new TypeError('Policy job retention requires a database pool.');
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000) throw new RangeError('Policy job retention batch must be between 1 and 1000.');
  if (!Number.isSafeInteger(retentionMs) || retentionMs < DAY_MS) throw new RangeError('Policy job retention period must be explicitly configured and at least 24 hours.');
  if (!Number.isFinite(now)) throw new TypeError('Policy job retention clock must be finite.');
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
      const rows = await client.query(`SELECT agency_id,id FROM policy_extraction_jobs
        WHERE status IN ('succeeded','failed','cancelled') AND updated_at <= $1
          AND NOT EXISTS (SELECT 1 FROM agency_retention_holds hold
            WHERE hold.agency_id=policy_extraction_jobs.agency_id AND hold.data_class='policy_extraction_job' AND hold.status='active')
          AND NOT EXISTS (SELECT 1 FROM agency_ai_usage_reservations usage
            WHERE usage.agency_id=policy_extraction_jobs.agency_id
              AND usage.policy_extraction_job_id=policy_extraction_jobs.id AND usage.status='reserved')
        ORDER BY updated_at,agency_id,id LIMIT $2 FOR UPDATE SKIP LOCKED`, [cutoff, batchSize]);
      // Serialize queue metadata removal with class-wide hold creation/release.
      // Sorted tenant keys keep a multi-agency batch deadlock-free.
      const agencyIds=[...new Set(rows.rows.map(row=>row.agency_id))].sort();
      for(const agencyId of agencyIds)await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${agencyId}:policy_extraction_job`]);
      let batchRemoved = 0;
      for (const row of rows.rows) {
        if (signal?.aborted) break;
        const deleted = await client.query(`DELETE FROM policy_extraction_jobs extraction
          WHERE extraction.agency_id=$1 AND extraction.id=$2
            AND extraction.status IN ('succeeded','failed','cancelled') AND extraction.updated_at <= $3
            AND NOT EXISTS (SELECT 1 FROM agency_retention_holds hold
              WHERE hold.agency_id=extraction.agency_id AND hold.data_class='policy_extraction_job' AND hold.status='active')
            AND NOT EXISTS (SELECT 1 FROM agency_ai_usage_reservations usage
              WHERE usage.agency_id=extraction.agency_id
                AND usage.policy_extraction_job_id=extraction.id AND usage.status='reserved')`, [row.agency_id, row.id, cutoff]);
        const rowCount = deleted.rowCount ?? 0;
        if (!Number.isSafeInteger(rowCount) || rowCount < 0 || rowCount > 1
          || !Number.isSafeInteger(batchRemoved + rowCount)) {
          throw new Error('Policy job cleanup returned an invalid row count.');
        }
        if (rowCount === 1) {
          const eventId = randomUUID();
          await client.query(`INSERT INTO audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
            VALUES($1,$2,$3,'policy.extraction_job.purged','policy_extraction_job',$4,'success',$5::jsonb,$6)`,
          [eventId,row.agency_id,SYSTEM_WORKER_ACTOR_ID,row.id,serializeSafeAuditChanges('policy.extraction_job.purged',{status:'purged'}),`ocs-policy-job-retention:${eventId}`]);
        }
        batchRemoved += rowCount;
      }
      if (signal?.aborted) {
        await client.query('ROLLBACK');
        inTransaction = false;
        return removed;
      }
      if (!Number.isSafeInteger(removed + batchRemoved)) throw new Error('Policy job cleanup total is invalid.');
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
  if (process.env.OCS_RUNTIME !== 'local-development') throw new Error('Policy job retention only runs in OCS_RUNTIME=local-development.');
  const rawRetention = process.env.OCS_POLICY_JOB_RETENTION_MS;
  if (!rawRetention || !/^\d+$/.test(rawRetention)) throw new Error('Set OCS_POLICY_JOB_RETENTION_MS explicitly; no retention period is assumed.');
  const connectionString = assertOcsLocalAdminMigrationDatabaseUrl(localAdminDatabaseUrl()).href;
  const database = new Pool({ connectionString, max: 1, application_name: 'ocs-local-policy-job-retention' });
  try {
    const removed = await purgeExpiredPolicyExtractionJobs({ database, retentionMs: Number(rawRetention) });
    process.stdout.write(`Expired terminal synthetic policy extraction jobs removed: ${removed}; review drafts and audit history were retained.\n`);
  } finally {
    await database.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runLocalOperationSafely('Policy job cleanup', runLocalPurge);
