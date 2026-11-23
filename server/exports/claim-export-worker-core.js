import {lockStorageReference,storageReferenceRemovalAllowed,removeUnreferencedStorageObject} from '../db/storage-reference-lock.js';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { buildClaimsCsv, MAX_CLAIMS_EXPORT_BYTES, MAX_CLAIMS_EXPORT_ROWS } from './claims-csv.js';
import { assertPrivateStorageAdapter, createLocalPrivateStorageAdapter } from '../documents/private-storage.js';
import { notifyWorkerObserver } from '../worker-observer.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WORKER_ROLE = 'ocs_claim_export_worker';
const FAILURE_CODES = new Set(['storage_unavailable', 'worker_interrupted', 'permission_changed', 'source_changed', 'limit_exceeded', 'no_rows']);
const OBSERVABLE_STATUSES = new Set(['idle', 'ready', 'queued', 'failed', 'interrupted', 'lease_lost', 'stopped']);

function filterSummary(filters) {
  const parts = [];
  if (filters.fromDate && filters.toDate) parts.push(`Created ${filters.fromDate} through ${filters.toDate}`);
  if (filters.assigneeMembershipId) parts.push('Assigned to selected staff member');
  if (filters.lossType) parts.push(`Loss type ${filters.lossType}`);
  if (filters.region) parts.push(`Region ${filters.region}`);
  return parts.join(' · ') || 'All authorized claims';
}

function csvRows(rows) {
  return rows.map((row) => ({
    claimNumber: row.claim_number,
    clientName: row.client_name,
    lossDate: row.loss_date,
    lossType: row.loss_type,
    region: row.region,
    status: row.status,
    stage: row.stage,
    updatedAt: row.updated_at,
  }));
}

function errorFailureCode(error) {
  if (error?.code === 'CLAIM_EXPORT_LEASE_LOST' || error?.code === '42501') return null;
  if (error?.code === 'CLAIM_EXPORT_STORAGE_FAILED') return 'storage_unavailable';
  if (error instanceof RangeError) return 'limit_exceeded';
  if (error?.code === 'CLAIM_EXPORT_PERMISSION_CHANGED') return 'permission_changed';
  if (error?.code === 'CLAIM_EXPORT_SOURCE_CHANGED') return 'source_changed';
  return 'worker_interrupted';
}

function createFailure(code, message, cause) {
  const error = new Error(message, cause ? { cause } : undefined);
  error.code = code;
  return error;
}

async function beginWorkerTransaction(client, { agencyId, workerActorId }) {
  await client.query('BEGIN');
  await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [agencyId, workerActorId]);
  await client.query(`SET LOCAL ROLE ${WORKER_ROLE}`);
}

function assertNotAborted(signal) {
  if (signal?.aborted) throw createFailure('CLAIM_EXPORT_INTERRUPTED', 'The local export worker was interrupted.');
}

async function commitWorkerTransaction(client, connectionState, signal) {
  assertNotAborted(signal);
  connectionState.commitAttempted = true;
  await client.query('COMMIT');
  connectionState.transactionMayBeOpen = false;
}

async function leaseNext({ pool, agencyId, workerActorId, leaseSeconds, maxAttempts, signal }) {
  const client = await pool.connect();
  let transactionMayBeOpen = false;
  let discardClient = false;
  try {
    transactionMayBeOpen = true;
    await beginWorkerTransaction(client, { agencyId, workerActorId });
    const { rows } = await client.query('SELECT * FROM app_lease_claim_export_job($1,$2,$3)', [agencyId, leaseSeconds, maxAttempts]);
    assertNotAborted(signal);
    await client.query('COMMIT');
    transactionMayBeOpen = false;
    return rows[0] ?? null;
  } catch (error) {
    let rollbackConfirmed = !transactionMayBeOpen;
    if (transactionMayBeOpen) {
      try { await client.query('ROLLBACK'); }
      catch { discardClient = true; }
      if (!discardClient) rollbackConfirmed = true;
    }
    if (signal?.aborted && rollbackConfirmed) throw createFailure('CLAIM_EXPORT_INTERRUPTED', 'The local export worker was interrupted.', error);
    throw createFailure('CLAIM_EXPORT_LEASE_FAILED', 'The local export worker could not obtain a job lease.', error);
  } finally {
    client.release(discardClient);
  }
}

async function finishFailure({ client, connectionState, lease, agencyId, workerActorId, failureCode, maxAttempts, baseDelaySeconds, signal }) {
  if (!FAILURE_CODES.has(failureCode)) failureCode = 'worker_interrupted';
  try {
    connectionState.transactionMayBeOpen = true;
    connectionState.commitAttempted = false;
    await beginWorkerTransaction(client, { agencyId, workerActorId });
    const { rows } = await client.query(`SELECT * FROM app_finish_claim_export_job_fenced(
      $1::uuid,$2::uuid,$3::uuid,NULL,NULL,NULL,NULL,NULL,$4::text,$5::integer,$6::integer)`,
    [agencyId, lease.id, lease.lease_token, failureCode, maxAttempts, baseDelaySeconds]);
    if (!rows[0]) throw createFailure('CLAIM_EXPORT_LEASE_LOST', 'The local export worker lease is no longer active.');
    await commitWorkerTransaction(client, connectionState, signal);
    return rows[0];
  } catch (error) {
    if (connectionState.transactionMayBeOpen) {
      try { await client.query('ROLLBACK'); connectionState.transactionMayBeOpen = false; }
      catch { connectionState.discardClient = true; }
    }
    if (signal?.aborted && !connectionState.transactionMayBeOpen) throw createFailure('CLAIM_EXPORT_INTERRUPTED', 'The local export worker was interrupted.', error);
    throw createFailure('CLAIM_EXPORT_FINISH_FAILED', 'The local export worker could not record the job result.', error);
  }
}

export function createClaimExportWorker({
  pool,
  documentRoot,
  privateStorageAdapter:configuredPrivateStorageAdapter,
  agencyId,
  workerActorId,
  leaseSeconds = 300,
  maxAttempts = 5,
  baseDelaySeconds = 15,
  now = () => new Date(),
} = {}) {
  if (!pool || typeof pool.connect !== 'function' || (!configuredPrivateStorageAdapter && (typeof documentRoot !== 'string' || !documentRoot))
    || !UUID.test(agencyId ?? '') || !UUID.test(workerActorId ?? '')) {
    throw new TypeError('Claims export worker requires a database pool, private storage adapter, and tenant-bound identity.');
  }
  const privateStorageAdapter=assertPrivateStorageAdapter(configuredPrivateStorageAdapter??createLocalPrivateStorageAdapter({root:documentRoot}));
  if (!Number.isSafeInteger(leaseSeconds) || leaseSeconds < 30 || leaseSeconds > 900
    || !Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10
    || !Number.isSafeInteger(baseDelaySeconds) || baseDelaySeconds < 1 || baseDelaySeconds > 300) {
    throw new TypeError('Claims export worker bounds are invalid.');
  }

  async function processOne({ signal } = {}) {
    if (signal?.aborted) return Object.freeze({ status: 'interrupted' });
    let lease;
    try { lease = await leaseNext({ pool, agencyId, workerActorId, leaseSeconds, maxAttempts, signal }); }
    catch (error) { if (error?.code === 'CLAIM_EXPORT_INTERRUPTED') return Object.freeze({ status: 'interrupted' }); throw error; }
    if (!lease) return Object.freeze({ status: 'idle' });
    if (signal?.aborted) return Object.freeze({ status: 'interrupted', jobId: lease.id });

    const client = await pool.connect();
    const connectionState = { transactionMayBeOpen: false, discardClient: false, commitAttempted: false };
    let storageKeyWritten;
    let artifactBytes;
    try {
      connectionState.transactionMayBeOpen = true;
      await beginWorkerTransaction(client, { agencyId, workerActorId });
      const source = await client.query('SELECT * FROM app_read_leased_claim_export_rows($1,$2,$3)', [agencyId, lease.id, lease.lease_token]);
      if (signal?.aborted) throw createFailure('CLAIM_EXPORT_INTERRUPTED', 'The local export worker was interrupted.');
      let failureCode = null;
      if (source.rows.length === 0) failureCode = 'no_rows';
      else if (source.rows.length > MAX_CLAIMS_EXPORT_ROWS) failureCode = 'limit_exceeded';

      if (failureCode) {
        if (signal?.aborted) throw createFailure('CLAIM_EXPORT_INTERRUPTED', 'The local export worker was interrupted.');
        const finished = await client.query(`SELECT * FROM app_finish_claim_export_job_fenced(
          $1::uuid,$2::uuid,$3::uuid,NULL,NULL,NULL,NULL,NULL,$4::text,$5::integer,$6::integer)`,
        [agencyId, lease.id, lease.lease_token, failureCode, maxAttempts, baseDelaySeconds]);
        if (!finished.rows[0]) throw createFailure('CLAIM_EXPORT_LEASE_LOST', 'The local export worker lease is no longer active.');
        await commitWorkerTransaction(client, connectionState, signal);
        return Object.freeze({ status: finished.rows[0].status, jobId: finished.rows[0].id,
          attempts: finished.rows[0].attempts, failureCode: finished.rows[0].failure_code });
      }

      const generatedAt = now();
      const csv = buildClaimsCsv(csvRows(source.rows), { generatedAt: generatedAt.toISOString(), filterSummary: filterSummary(lease.filters) });
      artifactBytes = Buffer.from(csv, 'utf8');
      if (artifactBytes.length > MAX_CLAIMS_EXPORT_BYTES) throw createFailure('CLAIM_EXPORT_LIMIT', 'The claims export exceeds its byte limit.');
      const exportId = randomUUID();
      const storageKey = `${agencyId}/exports/${exportId}.csv`;
      const contentSha256 = createHash('sha256').update(artifactBytes).digest('hex');
      try {
        await lockStorageReference(client,{agencyId,storageKey});storageKeyWritten = storageKey;
        await privateStorageAdapter.write({ storageKey, bytes: artifactBytes });
      } catch (error) {
        throw createFailure('CLAIM_EXPORT_STORAGE_FAILED', 'The private export artifact could not be written.', error);
      } finally {
        // The adapter has completed (or failed) its write; avoid retaining the
        // generated claim data in this worker's mutable byte buffer.
        artifactBytes?.fill(0);
      }

      if (signal?.aborted) throw createFailure('CLAIM_EXPORT_INTERRUPTED', 'The local export worker was interrupted.');
      const claimIds = source.rows.map((row) => row.claim_id);
      const finished = await client.query(`SELECT * FROM app_finish_claim_export_job_fenced(
        $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid[],$6::text,$7::text,$8::integer,NULL,$9::integer,$10::integer)`,
      [agencyId, lease.id, lease.lease_token, exportId, claimIds, storageKey, contentSha256, artifactBytes.length, maxAttempts, baseDelaySeconds]);
      if (!finished.rows[0]) throw createFailure('CLAIM_EXPORT_LEASE_LOST', 'The local export job could not be published.');
      if (signal?.aborted) throw createFailure('CLAIM_EXPORT_INTERRUPTED', 'The local export worker was interrupted.');
      if (finished.rows[0].status !== 'ready') {
        if (storageKeyWritten) {
          if(await storageReferenceRemovalAllowed(client,{agencyId,storageKey:storageKeyWritten}))await privateStorageAdapter.remove({ storageKey: storageKeyWritten });
          storageKeyWritten = null;
        }
        await commitWorkerTransaction(client, connectionState, signal);
        return Object.freeze({ status: finished.rows[0].status, jobId: lease.id,
          attempts: finished.rows[0].attempts, failureCode: finished.rows[0].failure_code });
      }
      await commitWorkerTransaction(client, connectionState, signal);
      storageKeyWritten = null;
      return Object.freeze({ status: 'ready', jobId: lease.id, exportId, attempts: finished.rows[0].attempts, rowCount: claimIds.length, byteSize: artifactBytes.length });
    } catch (error) {
      let rollbackConfirmed = !connectionState.transactionMayBeOpen;
      if (connectionState.transactionMayBeOpen) {
        try { await client.query('ROLLBACK'); connectionState.transactionMayBeOpen = false; rollbackConfirmed = true; }
        catch { connectionState.discardClient = true; }
      }
      // ROLLBACK acknowledgement after a COMMIT error does not prove non-publication.
      // Preserve the object and never record a retry/failure for an uncertain publication.
      if (storageKeyWritten && rollbackConfirmed && !connectionState.commitAttempted) await removeUnreferencedStorageObject({pool:{async connect(){return{query:client.query.bind(client),release(discard){if(discard)connectionState.discardClient=true;}};}},privateStorageAdapter,agencyId,storageKey:storageKeyWritten}).catch(() => {});
      if (!rollbackConfirmed || connectionState.commitAttempted) return Object.freeze({ status: 'interrupted', jobId: lease.id });
      if (signal?.aborted) return Object.freeze({ status: 'interrupted', jobId: lease.id });
      if (error?.code === 'CLAIM_EXPORT_LEASE_LOST' || error?.code === '42501') return Object.freeze({ status: 'lease_lost', jobId: lease.id });
      const failureCode = error?.code === 'CLAIM_EXPORT_LIMIT' ? 'limit_exceeded' : errorFailureCode(error) ?? 'worker_interrupted';
      let finished;
      try { finished = await finishFailure({ client, connectionState, lease, agencyId, workerActorId, failureCode, maxAttempts, baseDelaySeconds, signal }); }
      catch (finishError) { if (signal?.aborted && finishError?.code === 'CLAIM_EXPORT_INTERRUPTED') return Object.freeze({ status: 'interrupted', jobId: lease.id }); throw finishError; }
      return Object.freeze({ status: finished.status, jobId: lease.id, attempts: finished.attempts, failureCode: finished.failure_code });
    } finally {
      artifactBytes?.fill(0);
      client.release(connectionState.discardClient);
    }
  }

  async function run({ signal, pollIntervalMs = 1000, onResult = () => {} } = {}) {
    if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 100 || pollIntervalMs > 60_000 || typeof onResult !== 'function') {
      throw new TypeError('Claims export worker polling options are invalid.');
    }
    let processed = 0;
    while (!signal?.aborted) {
      const result = await processOne({ signal });
      if (result.status !== 'idle') processed += 1;
      const observation = Object.freeze({
        status: OBSERVABLE_STATUSES.has(result.status) ? result.status : 'failed',
        ...(Number.isSafeInteger(result.rowCount) && result.rowCount >= 0 ? { rowCount: result.rowCount } : {}),
        ...(Number.isSafeInteger(result.byteSize) && result.byteSize >= 0 ? { byteSize: result.byteSize } : {}),
      });
      notifyWorkerObserver(onResult,observation);
      if (result.status === 'idle' && !signal?.aborted) {
        try { await delay(pollIntervalMs, undefined, { signal }); }
        catch (error) { if (error?.name !== 'AbortError') throw error; }
      }
    }
    return Object.freeze({ status: 'stopped', processed });
  }

  return Object.freeze({ processOne, run });
}
