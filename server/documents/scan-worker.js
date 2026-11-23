import { createDocumentProcessingPipeline } from './document-processing-pipeline.js';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { Pool } from 'pg';
import { assertOcsLocalDatabaseUrl, localScannerDatabaseUrl } from '../db/local-config.js';
import { formatSafeOperationalFailure } from '../safe-operational-error.js';
import { scanQuarantinedDocument } from './scanner.js';
import { runScannerRuntimePreflight } from './scanner-runtime-preflight.js';
import { verifyClamAvSignatureDatabase } from './signature-database.js';
import { assertPrivateStorageAdapter, createLocalPrivateStorageAdapter } from './private-storage.js';
import { normalizeScannerOutcome } from './scanner-outcome.js';

export const SCANNER_ACTOR_ID = '00000000-0000-4000-8000-000000000018';
const leaseDurationSeconds = 360;
const localScanStatuses = new Set(['clean','rejected','unavailable','idle','interrupted','lease_lost','failed','accepted']);

export function formatLocalDocumentScanStatus(result) {
  const status = localScanStatuses.has(result?.status) ? result.status : 'unknown';
  const retry = Number.isSafeInteger(result?.retryAfterSeconds) && result.retryAfterSeconds >= 1 && result.retryAfterSeconds <= 3600
    ? result.retryAfterSeconds : null;
  const stage=result?.eventType==='template_source.scan'?'template source scan':result?.eventType==='template_source.profile'?'template source profile':'document scan';
  return `${stage} ${status}${retry === null ? '' : `; retry in ${retry}s`}`;
}

export async function assertScannerRuntimeReady({databasePath,maxAgeHours}={}){
  const result=await verifyClamAvSignatureDatabase({databasePath,maxAgeHours});
  if(result.status!=='verified')throw new Error(`Scanner startup refused: signature database is not ready (${result.reason}).`);
  return result;
}

export function createDocumentScanWorker({ pool, documentRoot, privateStorageAdapter:configuredPrivateStorageAdapter, scan = scanQuarantinedDocument, agencyId, documentId = null }) {
  if (!pool || (!configuredPrivateStorageAdapter&&!documentRoot) || !/^[0-9a-f-]{36}$/i.test(agencyId ?? '')) throw new Error('Scanner requires a database pool, private storage adapter, and agency ID.');
  const privateStorageAdapter=assertPrivateStorageAdapter(configuredPrivateStorageAdapter??createLocalPrivateStorageAdapter({root:documentRoot}));
  if (documentId !== null && !/^[0-9a-f-]{36}$/i.test(documentId)) throw new Error('Scanner document filter must be a UUID.');

  async function withTenantTransaction(fn, { signal } = {}) {
    const client = await pool.connect();
    let transactionMayBeOpen = false;
    let discardClient = false;
    try {
      transactionMayBeOpen = true;
      await client.query('BEGIN');
      await client.query("SELECT set_config('ocs.agency_id',$1,true), set_config('ocs.actor_id',$2,true)", [agencyId, SCANNER_ACTOR_ID]);
      const value = await fn(client);
      if (signal?.aborted) {
        throw Object.assign(new Error('Document scan worker was interrupted before commit.'), { code: 'SCANNER_WORKER_INTERRUPTED' });
      }
      await client.query('COMMIT');
      transactionMayBeOpen = false;
      return value;
    } catch (error) {
      if (transactionMayBeOpen) {
        try { await client.query('ROLLBACK'); }
        catch { discardClient = true; }
      }
      throw error;
    } finally {
      client.release(discardClient);
    }
  }

  async function leaseNext() {
    return withTenantTransaction(async (client) => {
      const row = (await client.query(`SELECT id, storage_key AS "storageKey", content_sha256 AS "contentSha256",
          byte_size AS "byteSize", scan_attempts AS "scanAttempts", lease_token AS "leaseToken"
        FROM app_lease_document_scan_job($1,$2,$3)`, [agencyId, documentId, leaseDurationSeconds])).rows[0];
      return row ?? null;
    });
  }

  async function finish(record, outcome, signal) {
    return withTenantTransaction(async (client) => {
      const result = (await client.query(`SELECT status, retry_after_seconds AS "retryAfterSeconds"
        FROM app_finish_document_scan_fenced($1,$2,$3,$4,$5,$6)`, [agencyId, record.id, record.leaseToken,
        record.contentSha256, outcome.status, outcome.reason ?? null])).rows[0];
      return { status: result.status, ...(result.retryAfterSeconds === null ? {} : { retryAfterSeconds: result.retryAfterSeconds }) };
    }, { signal });
  }

  async function processOne({ signal } = {}) {
    if (signal?.aborted) return { status: 'interrupted' };
    const record = await leaseNext();
    if (!record) return { status: 'idle' };
    if (signal?.aborted) return { status: 'interrupted' };
    let outcome;
    try {
      outcome = await scan({ documentRoot, privateStorageAdapter, storageKey: record.storageKey, expectedSha256: record.contentSha256, expectedSize: record.byteSize, signal });
    } catch (error) {
      outcome = error.code === 'ENOENT'
        ? { status: 'rejected', reason: 'quarantined_file_missing' }
        : { status: 'unavailable', reason: 'scanner_execution_failed' };
    }
    // A cancelled operation must never commit a clean/rejected scan result. The
    // lease remains fenced and will become retryable after its bounded expiry.
    if (signal?.aborted || outcome?.status === 'interrupted') return { status: 'interrupted' };
    outcome = normalizeScannerOutcome(outcome);
    try {
      return await finish(record, outcome, signal);
    } catch (error) {
      if (signal?.aborted && error?.code === 'SCANNER_WORKER_INTERRUPTED') return { status: 'interrupted' };
      throw error;
    }
  }

  return { processOne };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let pool;
  let shutdown;
  let abort;
  try {
    const readiness = await runScannerRuntimePreflight();
    if (readiness.status !== 'ready') throw new Error('Scanner startup refused: local preflight is blocked.');
    const agencyId = process.env.OCS_SCANNER_AGENCY_ID;
    const root = process.env.OCS_LOCAL_DOCUMENT_ROOT;
    const databaseUrl = assertOcsLocalDatabaseUrl(localScannerDatabaseUrl(), 'ocs_scanner');
    pool = new Pool({ connectionString: databaseUrl.href, max: 1, application_name: 'ocs-local-document-scanner' });
    const [{createTemplateSourceScanWorker},{createTemplateSourceProfileWorker}]=await Promise.all([import('./template-source-scan-worker.js'),import('./template-source-profile-worker.js')]);
    const resources={pool,privateStorageAdapter:createLocalPrivateStorageAdapter({root}),agencyId};
    const worker=createDocumentProcessingPipeline({documentWorker:createDocumentScanWorker(resources),sourceScanWorker:createTemplateSourceScanWorker(resources),sourceProfileWorker:createTemplateSourceProfileWorker(resources)});
    shutdown = new AbortController();
    abort = () => shutdown.abort();
    process.once('SIGINT', abort);
    process.once('SIGTERM', abort);
    process.stdout.write('OCS local scanner worker started for the configured local tenant; no external services.\n');
    while (!shutdown.signal.aborted) {
      const result = await worker.processOne({ signal: shutdown.signal });
      if (result.status === 'idle' && !shutdown.signal.aborted) await delay(1000, undefined, { signal: shutdown.signal }).catch(() => {});
      else process.stdout.write(`${formatLocalDocumentScanStatus(result)}\n`);
    }
  } catch (error) {
    process.stderr.write(formatSafeOperationalFailure('Scanner worker', error));
    process.exitCode = 1;
  } finally {
    if (abort) {
      process.removeListener('SIGINT', abort);
      process.removeListener('SIGTERM', abort);
    }
    await pool?.end().catch(() => {});
  }
}
