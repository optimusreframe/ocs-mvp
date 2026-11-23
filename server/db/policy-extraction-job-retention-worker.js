import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { Pool } from 'pg';
import { runLocalOperationSafely, safeOperationalErrorCode } from '../safe-operational-error.js';
import { assertOcsLocalAdminMigrationDatabaseUrl, localAdminDatabaseUrl, localQaDatabaseName } from './local-config.js';
import { purgeExpiredPolicyExtractionJobs } from './purge-expired-policy-extraction-jobs.js';
import { notifyWorkerObserver } from '../worker-observer.js';
import { writeRetentionWorkerObservation } from '../retention-worker-observation.js';

const DEFAULT_INTERVAL_MS = 60 * 60 * 1000;

export function policyExtractionRetentionDatabaseUrl({ env = process.env } = {}) {
  if (!env || typeof env !== 'object') throw new Error('Policy job retention requires local database configuration.');
  const allowQa = env.OCS_LOCAL_QA === '1';
  const qaDatabaseName = localQaDatabaseName(env);
  const target = new URL(env.ADMIN_DATABASE_URL ?? localAdminDatabaseUrl());
  if (allowQa && target.pathname === '/ocs_local') target.pathname = `/${qaDatabaseName}`;
  const verified = assertOcsLocalAdminMigrationDatabaseUrl(target.href, { allowQa, qaDatabaseName });
  if (allowQa && verified.pathname !== `/${qaDatabaseName}`) throw new Error('QA policy job retention requires the explicitly selected local QA database.');
  return verified.href;
}

export function createPolicyExtractionRetentionWorker({ database, purge = purgeExpiredPolicyExtractionJobs, retentionMs, intervalMs = DEFAULT_INTERVAL_MS } = {}) {
  if (!database || typeof database.connect !== 'function') throw new TypeError('Policy job retention worker requires a database pool.');
  if (typeof purge !== 'function') throw new TypeError('Policy job retention worker requires a purge operation.');
  if (!Number.isSafeInteger(retentionMs) || retentionMs < 24 * 60 * 60 * 1000) throw new RangeError('Policy job retention worker requires an explicitly configured period of at least 24 hours.');
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 60_000 || intervalMs > 86_400_000) throw new RangeError('Policy job retention interval must be between one minute and 24 hours.');

  async function processOne({ signal } = {}) {
    if (signal?.aborted) return Object.freeze({ status: 'stopped', removed: 0 });
    try {
      const removed = await purge({ database, retentionMs, signal });
      if (!Number.isSafeInteger(removed) || removed < 0) throw new Error('Policy job retention returned an invalid count.');
      return Object.freeze({ status: signal?.aborted ? 'stopped' : 'completed', removed });
    } catch (error) {
      return Object.freeze({ status: signal?.aborted ? 'stopped' : 'failed', code: safeOperationalErrorCode(error) });
    }
  }

  async function run({ signal, onResult = () => {}, onError = () => {}, wait = delay } = {}) {
    if (!signal || typeof signal.aborted !== 'boolean' || typeof onResult !== 'function' || typeof onError !== 'function' || typeof wait !== 'function') {
      throw new TypeError('Policy job retention worker callbacks and AbortSignal are required.');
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
  if (process.env.OCS_RUNTIME !== 'local-development') throw new Error('Policy job retention worker only runs in OCS_RUNTIME=local-development.');
  const connectionString = policyExtractionRetentionDatabaseUrl();
  const rawRetention = process.env.OCS_POLICY_JOB_RETENTION_MS;
  if (!rawRetention || !/^\d+$/.test(rawRetention)) throw new Error('Set OCS_POLICY_JOB_RETENTION_MS explicitly; no retention period is assumed.');
  const rawInterval = process.env.OCS_POLICY_JOB_RETENTION_INTERVAL_MS ?? String(DEFAULT_INTERVAL_MS);
  if (!/^\d+$/.test(rawInterval)) throw new Error('OCS_POLICY_JOB_RETENTION_INTERVAL_MS must be an integer in the accepted range.');
  const database = new Pool({ connectionString, max: 1, application_name: 'ocs-local-policy-job-retention-worker' });
  const worker = createPolicyExtractionRetentionWorker({ database });
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);process.once('SIGTERM', stop);
  writeRetentionWorkerObservation(process.stdout, { worker: 'policy-job-retention', status: 'started' });
  try {
    await worker.run({signal:controller.signal,onResult:({status,removed,durationMs})=>writeRetentionWorkerObservation(process.stdout,{worker:'policy-job-retention',status,affectedCount:removed,durationMs}),onError:({code,durationMs})=>writeRetentionWorkerObservation(process.stderr,{worker:'policy-job-retention',status:'failed',code,durationMs})});
  } finally {
    process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);await database.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runLocalOperationSafely('Policy job retention worker', runLocalWorker);
