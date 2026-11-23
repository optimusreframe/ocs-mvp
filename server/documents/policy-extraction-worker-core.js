import { setTimeout as delay } from 'node:timers/promises';
import { extractPolicyCandidates } from './policy-extraction-provider.js';
import { readLeasedPolicyExtractionSource } from './policy-extraction-source.js';
import { finishLeasedPolicyExtractionJob } from './policy-extraction-transition.js';
import { assertPrivateStorageAdapter, createLocalPrivateStorageAdapter } from './private-storage.js';
import { assertAiModelExecutionApproved, getAiModelProposal } from '../../packages/ocs-domain/src/ai-model-catalog.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const observableStatuses = new Set(['idle', 'succeeded', 'queued', 'failed', 'interrupted']);

function notifyResult(onResult, result) {
  const status = observableStatuses.has(result?.status) ? result.status : 'failed';
  const event = Object.freeze({ eventType: 'policy.extraction', status });
  try {
    const pending = onResult(event);
    if (pending && typeof pending.then === 'function') pending.catch(() => {});
  } catch {}
}

async function leaseNext({ pool, agencyId, workerActorId, leaseSeconds, maxAttempts, signal }) {
  const client = await pool.connect();
  let transactionMayBeOpen = false;
  let discardClient = false;
  try {
    transactionMayBeOpen = true;
    await client.query('BEGIN');
    await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [agencyId, workerActorId]);
    await client.query('SET LOCAL ROLE ocs_policy_worker');
    const result = await client.query('SELECT * FROM app_lease_policy_extraction_job($1,$2,$3)', [agencyId, leaseSeconds, maxAttempts]);
    if(signal?.aborted)throw Object.assign(new Error('Policy extraction lease acquisition was interrupted.'),{code:'POLICY_WORKER_INTERRUPTED'});
    await client.query('COMMIT');
    transactionMayBeOpen = false;
    return result.rows[0] ?? null;
  } catch (error) {
    let rollbackConfirmed=!transactionMayBeOpen;
    if (transactionMayBeOpen) {
      try { await client.query('ROLLBACK'); }
      catch { discardClient = true; }
      if(!discardClient)rollbackConfirmed=true;
    }
    if(signal?.aborted&&rollbackConfirmed)throw Object.assign(new Error('Policy extraction lease acquisition was interrupted.'),{code:'POLICY_WORKER_INTERRUPTED'});
    throw Object.assign(new Error('Policy extraction worker could not obtain a job lease.'), { code: 'POLICY_WORKER_LEASE_FAILED' });
  } finally {
    client.release(discardClient);
  }
}

function failureFor(error) {
  if (error?.status === 503) return 'provider_unavailable';
  if (error?.code === 'POLICY_SOURCE_INVALID') return 'source_changed';
  if (error?.code === 'POLICY_SOURCE_UNAVAILABLE') return 'permission_changed';
  if (error?.code === 'VALIDATION_ERROR') return 'invalid_result';
  return 'worker_interrupted';
}

export function createPolicyExtractionWorker({
  pool,
  documentRoot,
  privateStorageAdapter:configuredPrivateStorageAdapter,
  agencyId,
  workerActorId,
  provider,
  usageLedger,
  leaseSeconds = 300,
  maxAttempts = 5,
  baseDelaySeconds = 15,
} = {}) {
  if (!pool || typeof pool.connect !== 'function' || (!configuredPrivateStorageAdapter && (typeof documentRoot !== 'string' || !documentRoot))
    || !uuidPattern.test(agencyId ?? '') || !uuidPattern.test(workerActorId ?? '')) {
    throw new TypeError('Policy extraction worker requires a pool, private storage adapter, and tenant-bound worker identity.');
  }
  const privateStorageAdapter=assertPrivateStorageAdapter(configuredPrivateStorageAdapter??createLocalPrivateStorageAdapter({root:documentRoot}));
  if (!provider || typeof provider.enabled !== 'boolean') throw new TypeError('Policy extraction worker requires an explicit provider configuration.');
  if(provider.enabled&&getAiModelProposal(provider.provider,provider.model))assertAiModelExecutionApproved(provider.provider,provider.model);
  if(provider.enabled&&(!usageLedger||typeof usageLedger.reserve!=='function'||typeof usageLedger.markStarted!=='function'
    ||typeof usageLedger.settle!=='function'||typeof usageLedger.release!=='function'||typeof usageLedger.reapUnstarted!=='function')){
    throw new TypeError('Enabled policy extraction requires a tenant-bound AI usage ledger.');
  }
  if (!Number.isSafeInteger(leaseSeconds) || leaseSeconds < 30 || leaseSeconds > 900
    || !Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10
    || !Number.isSafeInteger(baseDelaySeconds) || baseDelaySeconds < 1 || baseDelaySeconds > 300) {
    throw new TypeError('Policy extraction worker bounds are invalid.');
  }
  if(provider.enabled&&(!Number.isSafeInteger(provider.timeoutMs)||provider.timeoutMs<100||provider.timeoutMs>120_000
    ||leaseSeconds*1000<provider.timeoutMs+15_000)){
    throw new TypeError('Enabled policy extraction requires a lease longer than its provider timeout plus a safety margin.');
  }

  async function processOne({ signal } = {}) {
    if (!provider.enabled) return Object.freeze({ status: 'disabled' });
    if (signal?.aborted) return Object.freeze({ status: 'interrupted' });
    await usageLedger.reapUnstarted();
    if(signal?.aborted)return Object.freeze({status:'interrupted'});
    let lease;
    try{lease=await leaseNext({ pool, agencyId, workerActorId, leaseSeconds, maxAttempts, signal });}
    catch(error){if(error?.code==='POLICY_WORKER_INTERRUPTED')return Object.freeze({status:'interrupted'});throw error;}
    if (!lease) return Object.freeze({ status: 'idle' });

    let source;
    let outcome;
    let reservation=null;
    try {
      source = await readLeasedPolicyExtractionSource({ pool, documentRoot, privateStorageAdapter, lease });
      if(signal?.aborted)return Object.freeze({status:'interrupted'});
      reservation=await usageLedger.reserve({lease,provider});
      if(!reservation?.allowed||!uuidPattern.test(reservation.reservationId??'')){
        outcome={status:'failed',failureCode:'provider_rejected'};
      }else if(signal?.aborted){
        await usageLedger.release({lease,reservationId:reservation.reservationId,reason:'worker_interrupted'});
        return Object.freeze({status:'interrupted'});
      }else{
        try{
          const started=await usageLedger.markStarted({lease,reservationId:reservation.reservationId});
          if(!started?.providerStartedAt)throw Object.assign(new Error('Provider-start transition returned no marker.'),{code:'AI_USAGE_LEDGER_FAILED'});
        }catch(error){
          await usageLedger.release({lease,reservationId:reservation.reservationId,reason:'worker_interrupted'}).catch(()=>{});
          throw error;
        }
        const extracted = await extractPolicyCandidates({ provider, sourceDocument: source.sourceDocument, bytes: source.bytes, signal });
        if(!extracted.usage)throw Object.assign(new Error('Policy extraction provider did not return billable usage metadata.'),{code:'VALIDATION_ERROR'});
        await usageLedger.settle({lease,reservationId:reservation.reservationId,usage:extracted.usage});
        outcome = {
          status: 'succeeded',
          candidates: extracted.candidates,
          engine: { provider: extracted.provider, model: extracted.model, version: extracted.version },
        };
      }
    } catch (error) {
      outcome = { status: 'failed', failureCode: failureFor(error) };
    } finally {
      source?.bytes?.fill?.(0);
    }

    // Abort is a request to stop this lease without turning shutdown into a
    // provider failure. Leaving it fenced lets the bounded lease expire and retry.
    if (signal?.aborted) return Object.freeze({ status: 'interrupted' });

    let job;
    try { job = await finishLeasedPolicyExtractionJob({ pool, lease, outcome, maxAttempts, baseDelaySeconds, signal }); }
    catch (error) { if (error?.code === 'POLICY_JOB_INTERRUPTED') return Object.freeze({ status: 'interrupted' }); throw error; }
    return Object.freeze({ status: job.status, jobId: job.id, draftId: job.draft_id ?? null, attempts: job.attempts });
  }

  async function run({ signal, pollIntervalMs = 1000, onResult = () => {} } = {}) {
    if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 100 || pollIntervalMs > 60_000) throw new TypeError('Worker poll interval is invalid.');
    if (typeof onResult !== 'function') throw new TypeError('Worker result callback must be a function.');
    if (!provider.enabled) return Object.freeze({ status: 'disabled', processed: 0 });
    let processed = 0;
    while (!signal?.aborted) {
      const result = await processOne({ signal });
      if (result.status === 'interrupted' && signal?.aborted) {
        // The interrupted result can only occur here after the loop started;
        // processOne either leased this job or finished its bounded read/scan.
        processed += 1;
        break;
      }
      if (result.status !== 'idle') processed += 1;
      notifyResult(onResult, result);
      if (result.status === 'idle' && !signal?.aborted) {
        try { await delay(pollIntervalMs, undefined, { signal }); }
        catch (error) { if (error?.name !== 'AbortError') throw error; }
      }
    }
    return Object.freeze({ status: 'stopped', processed });
  }

  return Object.freeze({ processOne, run });
}
