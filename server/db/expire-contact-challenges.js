import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { Pool } from 'pg';
import { runLocalOperationSafely, safeOperationalErrorCode } from '../safe-operational-error.js';
import { assertOcsLocalAdminMigrationDatabaseUrl, localAdminDatabaseUrl } from './local-config.js';
import { notifyWorkerObserver } from '../worker-observer.js';
import { writeRetentionWorkerObservation } from '../retention-worker-observation.js';

const DEFAULT_INTERVAL_MS = 60_000;
const DEFAULT_BATCH_SIZE = 100;

export function contactChallengeExpiryDatabaseUrl({ env = process.env } = {}) {
  if (!env || typeof env !== 'object') throw new Error('Contact challenge expiry requires local database configuration.');
  if (env.OCS_LOCAL_QA === '1') throw new Error('Contact challenge expiry is limited to the project local database.');
  return assertOcsLocalAdminMigrationDatabaseUrl(env.ADMIN_DATABASE_URL ?? localAdminDatabaseUrl()).href;
}

export async function expirePendingLocalContactChallenges({ database, batchSize = DEFAULT_BATCH_SIZE, signal } = {}) {
  if (!database || typeof database.query !== 'function') throw new TypeError('Contact challenge expiry requires a local admin database.');
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 250) throw new RangeError('Contact challenge expiry batch must be between 1 and 250.');
  if (signal?.aborted) return 0;
  const agencies = await database.query('SELECT id FROM agencies ORDER BY id');
  let expired = 0;
  for (const { id } of agencies.rows ?? []) {
    if (signal?.aborted) break;
    const result = await database.query('SELECT app_expire_local_contact_challenges($1,$2) AS expired',[id,batchSize]);
    const batchExpired = result.rows?.[0]?.expired ?? 0;
    if (!Number.isSafeInteger(batchExpired) || batchExpired < 0 || batchExpired > batchSize
      || !Number.isSafeInteger(expired + batchExpired)) {
      throw new Error('Contact challenge expiry returned an invalid count.');
    }
    expired += batchExpired;
  }
  return expired;
}

export function createContactChallengeExpiryWorker({ database, expire = expirePendingLocalContactChallenges, batchSize = DEFAULT_BATCH_SIZE, intervalMs = DEFAULT_INTERVAL_MS } = {}) {
  if (!database || typeof database.query !== 'function') throw new TypeError('Contact challenge expiry worker requires a database pool.');
  if (typeof expire !== 'function') throw new TypeError('Contact challenge expiry worker requires an expiry operation.');
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 250) throw new RangeError('Contact challenge expiry batch must be between 1 and 250.');
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 60_000 || intervalMs > 86_400_000) throw new RangeError('Contact challenge expiry interval must be between one minute and 24 hours.');

  async function processOne({ signal, onResult = () => {}, onError = () => {} } = {}) {
    if (signal?.aborted) return Object.freeze({ status: 'stopped', expired: 0 });
    const startedAt=performance.now();
    let result;
    try {
      const expired = await expire({ database, batchSize, signal });
      if (!Number.isSafeInteger(expired) || expired < 0) throw new Error('Contact challenge expiry returned an invalid count.');
      result = Object.freeze({ status: signal?.aborted ? 'stopped' : 'completed', expired });
    } catch (error) {
      result = Object.freeze({ status: signal?.aborted ? 'stopped' : 'failed', code: safeOperationalErrorCode(error) });
    }
    notifyWorkerObserver(result.status === 'failed' ? onError : onResult,{...result,durationMs:Math.max(0,Math.round(performance.now()-startedAt))});
    return result;
  }

  async function run({ signal, onResult = () => {}, onError = () => {}, wait = delay } = {}) {
    if (!signal || typeof signal.aborted !== 'boolean' || typeof onResult !== 'function' || typeof onError !== 'function' || typeof wait !== 'function') {
      throw new TypeError('Contact challenge expiry worker callbacks and AbortSignal are required.');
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
  if (process.env.OCS_RUNTIME !== 'local-development') throw new Error('Contact challenge expiry only runs in OCS_RUNTIME=local-development.');
  const connectionString = contactChallengeExpiryDatabaseUrl();
  const rawInterval = process.env.OCS_CONTACT_CHALLENGE_EXPIRY_INTERVAL_MS ?? String(DEFAULT_INTERVAL_MS);
  const rawBatch = process.env.OCS_CONTACT_CHALLENGE_EXPIRY_BATCH_SIZE ?? String(DEFAULT_BATCH_SIZE);
  if (!/^\d+$/.test(rawInterval) || !/^\d+$/.test(rawBatch)) throw new Error('Contact challenge expiry interval and batch must be integers.');
  const database = new Pool({ connectionString, max: 1, application_name: 'ocs-local-contact-challenge-expiry' });
  const worker = createContactChallengeExpiryWorker({ database, batchSize: Number(rawBatch) });
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
  writeRetentionWorkerObservation(process.stdout, { worker: 'contact-challenge-expiry', status: 'started' });
  try {
    await worker.run({
      signal:controller.signal,
      onResult:({status,expired,durationMs})=>writeRetentionWorkerObservation(process.stdout,{worker:'contact-challenge-expiry',status,affectedCount:expired,durationMs}),
      onError:({code,durationMs})=>writeRetentionWorkerObservation(process.stderr,{worker:'contact-challenge-expiry',status:'failed',code,durationMs}),
    });
  } finally {
    process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);await database.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runLocalOperationSafely('Contact challenge expiry',runLocalWorker);
