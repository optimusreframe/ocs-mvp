import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { Pool } from 'pg';
import { runLocalOperationSafely, safeOperationalErrorCode } from '../safe-operational-error.js';
import { assertOcsLocalAdminMigrationDatabaseUrl, localAdminDatabaseUrl, localQaDatabaseName } from './local-config.js';
import { purgeExpiredOidcLoginTransactions } from './purge-expired-oidc-login-transactions.js';
import { notifyWorkerObserver } from '../worker-observer.js';
import { writeRetentionWorkerObservation } from '../retention-worker-observation.js';

const DEFAULT_INTERVAL_MS = 60 * 60 * 1000;
const MIN_RETENTION_MS = 10 * 60 * 1000;

export function oidcLoginTransactionRetentionDatabaseUrl({ env = process.env } = {}) {
  if (!env || typeof env !== 'object') throw new Error('OIDC transaction retention requires local database configuration.');
  const allowQa = env.OCS_LOCAL_QA === '1';
  const qaDatabaseName = localQaDatabaseName(env);
  const target = new URL(env.ADMIN_DATABASE_URL ?? localAdminDatabaseUrl());
  if (allowQa && target.pathname === '/ocs_local') target.pathname = `/${qaDatabaseName}`;
  const verified = assertOcsLocalAdminMigrationDatabaseUrl(target.href, { allowQa, qaDatabaseName });
  if (allowQa && verified.pathname !== `/${qaDatabaseName}`) throw new Error('QA OIDC transaction retention requires the explicitly selected local QA database.');
  return verified.href;
}

export function createOidcLoginTransactionRetentionWorker({ database, purge = purgeExpiredOidcLoginTransactions, retentionMs, intervalMs = DEFAULT_INTERVAL_MS } = {}) {
  if (!database || typeof database.query !== 'function') throw new TypeError('OIDC transaction retention worker requires a database pool.');
  if (typeof purge !== 'function') throw new TypeError('OIDC transaction retention worker requires a purge operation.');
  if (!Number.isSafeInteger(retentionMs) || retentionMs < MIN_RETENTION_MS) throw new RangeError('OIDC transaction retention worker requires an explicitly configured period of at least ten minutes.');
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 60_000 || intervalMs > 86_400_000) throw new RangeError('OIDC transaction retention interval must be between one minute and 24 hours.');

  async function processOne({ signal } = {}) {
    if (signal?.aborted) return Object.freeze({ status: 'stopped', removed: 0 });
    try {
      const removed = await purge({ database, retentionMs, signal });
      if (!Number.isSafeInteger(removed) || removed < 0) throw new Error('OIDC transaction retention returned an invalid count.');
      return Object.freeze({ status: signal?.aborted ? 'stopped' : 'completed', removed });
    } catch (error) {
      return Object.freeze({ status: signal?.aborted ? 'stopped' : 'failed', code: safeOperationalErrorCode(error) });
    }
  }

  async function run({ signal, onResult = () => {}, onError = () => {}, wait = delay } = {}) {
    if (!signal || typeof signal.aborted !== 'boolean' || typeof onResult !== 'function' || typeof onError !== 'function' || typeof wait !== 'function') {
      throw new TypeError('OIDC transaction retention worker callbacks and AbortSignal are required.');
    }
    while (!signal.aborted) {
      const startedAt=performance.now();
      const result = await processOne({ signal });
      const observed={...result,durationMs:Math.max(0,Math.round(performance.now()-startedAt))};
      notifyWorkerObserver(result.status === 'failed' ? onError : onResult,observed);
      if (signal.aborted) break;
      try { await wait(intervalMs, undefined, { signal }); }
      catch (error) { if (error?.name !== 'AbortError') throw error; }
    }
    return Object.freeze({ status: 'stopped' });
  }
  return Object.freeze({ processOne, run });
}

async function runLocalWorker() {
  if (process.env.OCS_RUNTIME !== 'local-development') throw new Error('OIDC transaction retention worker only runs in OCS_RUNTIME=local-development.');
  const connectionString = oidcLoginTransactionRetentionDatabaseUrl();
  const rawRetention = process.env.OCS_OIDC_LOGIN_TRANSACTION_RETENTION_MS;
  if (!rawRetention || !/^\d+$/.test(rawRetention)) throw new Error('Set OCS_OIDC_LOGIN_TRANSACTION_RETENTION_MS explicitly; no retention period is assumed.');
  const rawInterval = process.env.OCS_OIDC_LOGIN_TRANSACTION_RETENTION_INTERVAL_MS ?? String(DEFAULT_INTERVAL_MS);
  if (!/^\d+$/.test(rawInterval)) throw new Error('OCS_OIDC_LOGIN_TRANSACTION_RETENTION_INTERVAL_MS must be an integer in the accepted range.');
  const database = new Pool({ connectionString, max: 1, application_name: 'ocs-local-oidc-transaction-retention-worker' });
  const worker = createOidcLoginTransactionRetentionWorker({ database });
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  writeRetentionWorkerObservation(process.stdout, { worker: 'oidc-login-transaction-retention', status: 'started' });
  try {
    await worker.run({ signal: controller.signal,
      onResult: ({ status, removed, durationMs }) => writeRetentionWorkerObservation(process.stdout, { worker: 'oidc-login-transaction-retention', status, affectedCount: removed, durationMs }),
      onError: ({ code, durationMs }) => writeRetentionWorkerObservation(process.stderr, { worker: 'oidc-login-transaction-retention', status: 'failed', code, durationMs }),
    });
  } finally {
    process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop); await database.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runLocalOperationSafely('OIDC login transaction retention worker', runLocalWorker);
