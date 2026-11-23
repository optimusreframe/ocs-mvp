import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { Pool } from 'pg';
import { runLocalOperationSafely, safeOperationalErrorCode } from '../safe-operational-error.js';
import { assertOcsLocalDatabaseUrl, localAppDatabaseUrl, localQaDatabaseName } from './local-config.js';
import { purgeExpiredPostgresRateLimitWindows } from '../rate-limit/postgres-store.js';
import { notifyWorkerObserver } from '../worker-observer.js';
import { writeRetentionWorkerObservation } from '../retention-worker-observation.js';

const DEFAULT_INTERVAL_MS = 60 * 60 * 1000;

export function rateLimitRetentionDatabaseUrl({ env = process.env } = {}) {
  if (!env || typeof env !== 'object') throw new Error('Rate-limit retention worker requires a local database configuration.');
  const allowQa = env.OCS_LOCAL_QA === '1';
  const qaDatabaseName = localQaDatabaseName(env);
  const target = new URL(env.DATABASE_URL ?? localAppDatabaseUrl());
  if (allowQa && target.pathname === '/ocs_local') target.pathname = `/${qaDatabaseName}`;
  const verified = assertOcsLocalDatabaseUrl(target.href, 'ocs_app', { allowQa, qaDatabaseName });
  if (allowQa && verified.pathname !== `/${qaDatabaseName}`) throw new Error('QA rate-limit retention worker requires the explicitly selected local QA database.');
  return verified.href;
}

export function createRateLimitRetentionWorker({
  database,
  purge = purgeExpiredPostgresRateLimitWindows,
  batchSize = 500,
  intervalMs = DEFAULT_INTERVAL_MS,
} = {}) {
  if (!database || typeof database.query !== 'function') throw new TypeError('Rate-limit retention worker requires a database pool.');
  if (typeof purge !== 'function') throw new TypeError('Rate-limit retention worker requires a purge operation.');
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 5000) throw new RangeError('Batch size must be between 1 and 5000.');
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 60_000 || intervalMs > 86_400_000) throw new RangeError('Retention interval must be between one minute and 24 hours.');

  async function processOne({ signal, onResult = () => {}, onError = () => {} } = {}) {
    if (signal?.aborted) return Object.freeze({ status: 'stopped', removed: 0 });
    const startedAt=performance.now();
    let result;
    try {
      const removed = await purge({ database, batchSize, signal });
      if (!Number.isSafeInteger(removed) || removed < 0) throw new Error('Rate-limit retention returned an invalid count.');
      result = Object.freeze({ status: signal?.aborted ? 'stopped' : 'completed', removed });
    } catch (error) {
      result = Object.freeze({ status: signal?.aborted ? 'stopped' : 'failed', code: safeOperationalErrorCode(error) });
    }
    notifyWorkerObserver(result.status === 'failed' ? onError : onResult,{...result,durationMs:Math.max(0,Math.round(performance.now()-startedAt))});
    return result;
  }

  async function run({ signal, onResult = () => {}, onError = () => {}, wait = delay } = {}) {
    if (!signal || typeof signal.aborted !== 'boolean') throw new TypeError('Rate-limit retention worker requires an AbortSignal.');
    if (typeof onResult !== 'function' || typeof onError !== 'function' || typeof wait !== 'function') throw new TypeError('Rate-limit retention callbacks must be functions.');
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
  if (process.env.OCS_RUNTIME !== 'local-development') throw new Error('Rate-limit retention worker only runs in OCS_RUNTIME=local-development.');
  const connectionString = rateLimitRetentionDatabaseUrl();
  const rawInterval = process.env.OCS_RATE_LIMIT_RETENTION_INTERVAL_MS ?? String(DEFAULT_INTERVAL_MS);
  if (!/^\d+$/.test(rawInterval)) throw new Error('OCS_RATE_LIMIT_RETENTION_INTERVAL_MS must be an integer in the accepted range.');
  const database = new Pool({ connectionString, max: 1, application_name: 'ocs-local-rate-limit-retention-worker' });
  const worker = createRateLimitRetentionWorker({ database });
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  writeRetentionWorkerObservation(process.stdout, { worker: 'rate-limit-retention', status: 'started' });
  try {
    await worker.run({
      signal: controller.signal,
      onResult: ({ status, removed, durationMs }) => writeRetentionWorkerObservation(process.stdout, { worker: 'rate-limit-retention', status, affectedCount: removed, durationMs }),
      onError: ({ code, durationMs }) => writeRetentionWorkerObservation(process.stderr, { worker: 'rate-limit-retention', status: 'failed', code, durationMs }),
    });
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    await database.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runLocalOperationSafely('Rate-limit retention worker', runLocalWorker);
