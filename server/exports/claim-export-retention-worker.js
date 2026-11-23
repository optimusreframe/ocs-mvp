import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { Pool } from 'pg';
import { runLocalOperationSafely, safeOperationalErrorCode } from '../safe-operational-error.js';
import { assertOcsLocalAdminMigrationDatabaseUrl, localAdminDatabaseUrl, localQaDatabaseName } from '../db/local-config.js';
import { purgeExpiredClaimExports } from './purge-expired-claim-exports.js';
import { notifyWorkerObserver } from '../worker-observer.js';
import { writeRetentionWorkerObservation } from '../retention-worker-observation.js';

const DEFAULT_INTERVAL_MS = 60 * 60 * 1000;

export function claimExportRetentionDatabaseUrl({ env = process.env } = {}) {
  if (!env || typeof env !== 'object') throw new Error('Claim export retention worker requires local database configuration.');
  const allowQa = env.OCS_LOCAL_QA === '1';
  const qaDatabaseName = localQaDatabaseName(env);
  const target = new URL(env.ADMIN_DATABASE_URL ?? localAdminDatabaseUrl());
  if (allowQa && target.pathname === '/ocs_local') target.pathname = `/${qaDatabaseName}`;
  const verified = assertOcsLocalAdminMigrationDatabaseUrl(target.href, { allowQa, qaDatabaseName });
  if (allowQa && verified.pathname !== `/${qaDatabaseName}`) throw new Error('QA export retention requires the explicitly selected local QA database.');
  return verified.href;
}

export function claimExportRetentionQaDatabaseUrl({ env = process.env } = {}) {
  if (!env || env.OCS_RUNTIME !== 'local-development') {
    throw new Error('Claim export retention only runs in OCS_RUNTIME=local-development.');
  }
  if (env.OCS_LOCAL_QA !== '1') {
    const error = new Error('Claim export retention requires the explicitly selected isolated QA database; the local demo database is not eligible.');
    error.code = 'OCS_QA_DATABASE_REQUIRED';
    throw error;
  }
  return claimExportRetentionDatabaseUrl({ env });
}

export function createClaimExportRetentionWorker({ database, root, privateStorageAdapter, purge = purgeExpiredClaimExports, batchSize = 100, intervalMs = DEFAULT_INTERVAL_MS } = {}) {
  if (!database || typeof database.connect !== 'function') throw new TypeError('Export retention worker requires a database pool.');
  if (!privateStorageAdapter && (typeof root !== 'string' || !root)) throw new TypeError('Export retention worker requires a private storage adapter.');
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 500) throw new RangeError('Export retention batch must be between 1 and 500.');
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 60_000 || intervalMs > 86_400_000) throw new RangeError('Export retention interval must be between one minute and 24 hours.');
  async function processOne({ signal, onResult = () => {}, onError = () => {} } = {}) {
    if (signal?.aborted) return Object.freeze({ status: 'stopped', removed: 0 });
    const startedAt=performance.now();
    let result;
    try {
      const removed = await purge({ database, root, privateStorageAdapter, batchSize, signal });
      if (!Number.isSafeInteger(removed) || removed < 0) throw new Error('Export retention returned an invalid count.');
      result = Object.freeze({ status: signal?.aborted ? 'stopped' : 'completed', removed });
    } catch (error) {
      result = Object.freeze({ status: signal?.aborted ? 'stopped' : 'failed', code: safeOperationalErrorCode(error) });
    }
    notifyWorkerObserver(result.status === 'failed' ? onError : onResult,{...result,durationMs:Math.max(0,Math.round(performance.now()-startedAt))});
    return result;
  }
  async function run({ signal, onResult = () => {}, onError = () => {}, wait = delay } = {}) {
    if (!signal || typeof signal.aborted !== 'boolean') throw new TypeError('Export retention worker requires an AbortSignal.');
    while (!signal.aborted) {
      await processOne({ signal, onResult, onError });
      if (signal.aborted) break;
      try { await wait(intervalMs, undefined, { signal }); }
      catch (error) { if (error?.name !== 'AbortError') throw error; }
    }
    return Object.freeze({ status: 'stopped' });
  }
  return Object.freeze({ processOne, run });
}

async function runLocalWorker() {
  const root = process.env.OCS_LOCAL_DOCUMENT_ROOT;
  if (!root) throw new Error('Claim export retention requires OCS_LOCAL_DOCUMENT_ROOT.');
  const connectionString = claimExportRetentionQaDatabaseUrl();
  const rawInterval = process.env.OCS_CLAIM_EXPORT_RETENTION_INTERVAL_MS ?? String(DEFAULT_INTERVAL_MS);
  if (!/^\d+$/.test(rawInterval)) throw new Error('OCS_CLAIM_EXPORT_RETENTION_INTERVAL_MS must be an integer in the accepted range.');
  const pool = new Pool({ connectionString, max: 1, application_name: 'ocs-local-claim-export-retention' });
  const worker = createClaimExportRetentionWorker({ database: pool, root });
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  writeRetentionWorkerObservation(process.stdout, { worker: 'claim-export-retention', status: 'started' });
  try {
    await worker.run({ signal: controller.signal,
      onResult: ({ status, removed, durationMs }) => writeRetentionWorkerObservation(process.stdout, { worker: 'claim-export-retention', status, affectedCount: removed, durationMs }),
      onError: ({ code, durationMs }) => writeRetentionWorkerObservation(process.stderr, { worker: 'claim-export-retention', status: 'failed', code, durationMs }),
    });
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runLocalOperationSafely('Claim export retention worker', runLocalWorker);
