import pg from 'pg';
import { pathToFileURL } from 'node:url';
import { assertOcsLocalAdminMigrationDatabaseUrl, localAdminDatabaseUrl } from './local-config.js';
import { runLocalOperationSafely } from '../safe-operational-error.js';

const { Client } = pg;
const DEFAULT_BATCH_SIZE = 500;

/** Remove only expired idempotency response snapshots, in bounded lock-friendly batches. */
export async function purgeExpiredIdempotencyRecords({ client, batchSize = DEFAULT_BATCH_SIZE, signal } = {}) {
  if (!client || typeof client.query !== 'function') throw new TypeError('A database client is required.');
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 5000) throw new RangeError('Batch size must be between 1 and 5000.');

  let removed = 0;
  for (;;) {
    if (signal?.aborted) return removed;
    let inTransaction=false;
    let batchRemoved=0;
    const connection=typeof client.connect==='function'?await client.connect():client;
    let discardConnection=false;
    try{
      await connection.query('BEGIN');inTransaction=true;
      const candidates=await connection.query(`SELECT DISTINCT record.agency_id FROM idempotency_records record
        WHERE record.expires_at<=now() AND NOT EXISTS (SELECT 1 FROM agency_retention_holds hold
          WHERE hold.agency_id=record.agency_id AND hold.data_class='idempotency_snapshot' AND hold.status='active')
        ORDER BY record.agency_id LIMIT $1`,[batchSize]);
      const agencyIds=[...new Set((candidates.rows??[]).map(row=>row.agency_id))].sort();
      for(const agencyId of agencyIds){
        if(signal?.aborted)break;
        await connection.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${agencyId}:idempotency_snapshot`]);
      }
      if(signal?.aborted){await connection.query('ROLLBACK');inTransaction=false;return removed;}
      const { rowCount } = await connection.query(`
        WITH expired AS (
          SELECT record.ctid
          FROM idempotency_records record
          WHERE record.expires_at <= now() AND record.agency_id=ANY($2::uuid[])
            AND NOT EXISTS (SELECT 1 FROM agency_retention_holds hold
              WHERE hold.agency_id=record.agency_id AND hold.data_class='idempotency_snapshot' AND hold.status='active')
          ORDER BY record.expires_at,record.agency_id,record.actor_id,record.operation,record.idempotency_key
          LIMIT $1
          FOR UPDATE OF record SKIP LOCKED
        )
        DELETE FROM idempotency_records AS record
        USING expired
        WHERE record.ctid = expired.ctid`, [batchSize,agencyIds]);
      batchRemoved = rowCount ?? 0;
      if (!Number.isSafeInteger(batchRemoved) || batchRemoved < 0 || batchRemoved > batchSize
        || !Number.isSafeInteger(removed + batchRemoved)) {
        throw new Error('Idempotency cleanup returned an invalid row count.');
      }
      await connection.query('COMMIT');inTransaction=false;
    }catch(error){
      if(inTransaction){
        try{await connection.query('ROLLBACK');}
        catch{discardConnection=true;}
      }
      throw error;
    }finally{if(connection!==client)connection.release(discardConnection);}
    removed += batchRemoved;
    if (batchRemoved < batchSize) return removed;
  }
}

async function runLocalPurge() {
  if (process.env.OCS_RUNTIME !== 'local-development') throw new Error('Idempotency cleanup only runs in OCS_RUNTIME=local-development.');
  const connectionString = assertOcsLocalAdminMigrationDatabaseUrl(localAdminDatabaseUrl()).href;
  const client = new Client({ connectionString, application_name: 'ocs-local-idempotency-retention' });
  await client.connect();
  try {
    const removed = await purgeExpiredIdempotencyRecords({ client });
    process.stdout.write(`Expired synthetic/local idempotency snapshots removed: ${removed}. No non-expired records were changed.\n`);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runLocalOperationSafely('Idempotency cleanup', runLocalPurge);
