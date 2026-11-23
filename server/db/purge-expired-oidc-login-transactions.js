import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { runLocalOperationSafely } from '../safe-operational-error.js';
import { assertOcsLocalAdminMigrationDatabaseUrl, localAdminDatabaseUrl } from './local-config.js';

const { Pool } = pg;
const MIN_RETENTION_MS = 10 * 60 * 1000;

/** Prune only expired/consumed OIDC state hashes older than an explicit cutoff. */
export async function purgeExpiredOidcLoginTransactions({ database, retentionMs, batchSize = 250, signal } = {}) {
  if (!database || typeof database.query !== 'function') throw new TypeError('OIDC transaction retention requires a database pool.');
  if (!Number.isSafeInteger(retentionMs) || retentionMs < MIN_RETENTION_MS) throw new RangeError('OIDC transaction retention requires an explicit period of at least ten minutes.');
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000) throw new RangeError('OIDC transaction retention batch must be between 1 and 1000.');
  if (signal?.aborted) return 0;
  let totalRemoved = 0;
  for (;;) {
    if (signal?.aborted) return totalRemoved;
    const result = await database.query(`SELECT app_prune_auth_login_transactions_batch(
      clock_timestamp() - ($1::double precision * interval '1 millisecond'),$2::integer
    ) AS removed`, [retentionMs, batchSize]);
    const removed = result.rows?.[0]?.removed;
    if (!Number.isSafeInteger(removed) || removed < 0 || removed > batchSize) throw new Error('OIDC transaction retention returned an invalid count.');
    if (!Number.isSafeInteger(totalRemoved + removed)) throw new Error('OIDC transaction retention total is invalid.');
    totalRemoved += removed;
    if (removed < batchSize) return totalRemoved;
  }
}

async function runLocalPurge() {
  if (process.env.OCS_RUNTIME !== 'local-development') throw new Error('OIDC transaction retention only runs in OCS_RUNTIME=local-development.');
  const rawRetention = process.env.OCS_OIDC_LOGIN_TRANSACTION_RETENTION_MS;
  if (!rawRetention || !/^\d+$/.test(rawRetention)) throw new Error('Set OCS_OIDC_LOGIN_TRANSACTION_RETENTION_MS explicitly; no retention period is assumed.');
  const connectionString = assertOcsLocalAdminMigrationDatabaseUrl(localAdminDatabaseUrl()).href;
  const database = new Pool({ connectionString, max: 1, application_name: 'ocs-local-oidc-transaction-retention' });
  try {
    const removed = await purgeExpiredOidcLoginTransactions({ database, retentionMs: Number(rawRetention) });
    process.stdout.write(`Expired or consumed OIDC state hashes removed: ${removed}; session and identity records were not changed.\n`);
  } finally {
    await database.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runLocalOperationSafely('OIDC login transaction cleanup', runLocalPurge);
