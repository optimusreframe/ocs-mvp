import { assertDocumentBlobLifecycleStorageAdapter, removeDocumentBlobIfUnchanged } from './document-blob-storage-lifecycle.js';

const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const positiveIntegerPattern=/^[1-9][0-9]*$/;

function assertEffectRequest({agencyId,intentId,leaseToken,leaseFence,workerActorId}={}){
  if(!uuidPattern.test(agencyId??'')||!uuidPattern.test(intentId??'')||!uuidPattern.test(leaseToken??'')
    ||!uuidPattern.test(workerActorId??'')||!positiveIntegerPattern.test(String(leaseFence??''))) {
    throw new TypeError('Document blob effect requires a tenant, intent, active worker identity, and fenced lease.');
  }
}

function oneRow(result){
  if(Array.isArray(result))return result[0]??null;
  if(Array.isArray(result?.rows))return result.rows[0]??null;
  return result??null;
}

/**
 * Runs one conditional blob removal inside the DB transaction that acquires
 * the hold guard. `database.withTransaction` must keep its connection and
 * transaction open until this callback returns. The worker runtime does not
 * compose this module yet; callers must inject a reviewed storage adapter.
 */
export async function runDocumentBlobRemovalEffect({database,storageAdapter,agencyId,intentId,leaseToken,leaseFence,workerActorId,storageTimeoutMs=10_000,signal}={}){
  assertEffectRequest({agencyId,intentId,leaseToken,leaseFence,workerActorId});
  assertDocumentBlobLifecycleStorageAdapter(storageAdapter);
  if(!Number.isSafeInteger(storageTimeoutMs)||storageTimeoutMs<100||storageTimeoutMs>30_000)
    throw new TypeError('Document blob storage timeout must be between 100 and 30000 milliseconds.');
  if(storageAdapter.supportsAbortSignal!==true)
    throw new TypeError('Document blob effect requires a storage adapter with abortable conditional deletion.');
  if(!database||typeof database.withTransaction!=='function')throw new TypeError('Document blob effect requires a transaction-scoped database adapter.');

  return database.withTransaction({agencyId,actorId:workerActorId},async transaction=>{
    if(!transaction||typeof transaction.beginDocumentBlobRemovalEffect!=='function'
      ||typeof transaction.finishDocumentBlobRemovalEffect!=='function') {
      throw new TypeError('Document blob effect transaction is missing its guarded begin/finish operations.');
    }
    const candidate=oneRow(await transaction.beginDocumentBlobRemovalEffect({agencyId,intentId,leaseToken,leaseFence}));
    if(!candidate)return Object.freeze({status:'not_eligible'});
    if(candidate.intent_id!==intentId||candidate.lease_token!==leaseToken||String(candidate.lease_fence)!==String(leaseFence)) {
      throw new Error('Document blob effect guard returned a different fenced intent.');
    }

    let outcome;
    let adapterResult;
    const abortController=new AbortController();
    const abortFromCaller=()=>abortController.abort(signal?.reason??new Error('worker_interrupted'));
    if(signal?.aborted)throw new Error('Document blob effect was interrupted before storage began.');
    signal?.addEventListener('abort',abortFromCaller,{once:true});
    let storageTimedOut=false;
    const timeout=setTimeout(()=>{
      storageTimedOut=true;
      abortController.abort(new Error('storage_timeout'));
    },storageTimeoutMs);
    try{
      adapterResult=await removeDocumentBlobIfUnchanged(storageAdapter,{
        intentId,
        storageKey:candidate.storage_key,
        objectVersion:candidate.object_version,
        contentSha256:candidate.content_sha256,
        byteSize:Number(candidate.byte_size),
      },{signal:abortController.signal});
      outcome=adapterResult.status==='deleted'
        ? {outcome:'bytes_removed',receipt:adapterResult.receipt}
        : storageTimedOut
          ? {outcome:'reconcile_required',reason:'ambiguous_storage_result'}
          : {outcome:'reconcile_required',reason:'object_changed'};
    }catch{
      // Storage may have committed before losing its response. Never label an
      // unknown result retryable; leave a reconciler to recover its durable receipt.
      outcome={outcome:'reconcile_required',reason:'ambiguous_storage_result'};
    }finally{
      clearTimeout(timeout);
      signal?.removeEventListener('abort',abortFromCaller);
    }

    const finished=oneRow(await transaction.finishDocumentBlobRemovalEffect({
      agencyId,intentId,leaseToken,leaseFence,...outcome,
    }));
    if(!finished||finished.status!==outcome.outcome) {
      throw new Error('Document blob effect outcome was not accepted by its current lease fence.');
    }
    return Object.freeze({
      status:finished.status,
      ...(finished.removal_receipt?.receiptId?{receiptId:finished.removal_receipt.receiptId}:{}),
    });
  });
}
