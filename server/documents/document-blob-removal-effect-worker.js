import {setTimeout as delay} from 'node:timers/promises';
import {createDocumentBlobRemovalEffectDatabase} from './document-blob-removal-effect-database.js';
import {runDocumentBlobRemovalEffect} from './document-blob-removal-effect.js';
import {assertDocumentBlobRemovalWorkerStorageAdapter} from './document-blob-storage-lifecycle.js';
import {notifyWorkerObserver} from '../worker-observer.js';

const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function leaseNext({pool,agencyId,workerActorId,leaseSeconds}){
  const client=await pool.connect();let transactionOpen=false;let discardClient=false;
  try{
    await client.query('BEGIN');transactionOpen=true;
    await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agencyId,workerActorId]);
    await client.query('SET LOCAL ROLE ocs_document_blob_retention_worker');
    const result=await client.query('SELECT * FROM public.app_lease_document_blob_deletion_intent($1,$2)',[agencyId,leaseSeconds]);
    await client.query('COMMIT');transactionOpen=false;
    return result.rows[0]??null;
  }catch{
    if(transactionOpen){
      try{await client.query('ROLLBACK');}
      catch{discardClient=true;}
    }
    throw Object.assign(new Error('Document blob worker could not obtain a fenced lease.'),{code:'DOCUMENT_BLOB_LEASE_FAILED'});
  }finally{client.release(discardClient);}
}

/** Disabled from all entry points; this core runs only when explicitly composed with injected adapters. */
export function createDocumentBlobRemovalEffectWorker({pool,storageAdapter,tenantStorageBinding,agencyId,workerActorId,leaseSeconds=120,storageTimeoutMs=10_000}={}){
  if(!pool||typeof pool.connect!=='function'||!uuidPattern.test(agencyId??'')||!uuidPattern.test(workerActorId??''))
    throw new TypeError('Document blob worker requires a database pool and tenant-bound worker identity.');
  assertDocumentBlobRemovalWorkerStorageAdapter(storageAdapter,{tenantStorageBinding,agencyId});
  if(!Number.isSafeInteger(leaseSeconds)||leaseSeconds<30||leaseSeconds>900
    ||!Number.isSafeInteger(storageTimeoutMs)||storageTimeoutMs<100||storageTimeoutMs>30_000
    ||leaseSeconds*1000<storageTimeoutMs+5_000)
    throw new TypeError('Document blob worker lease and storage timeout bounds are invalid.');
  const database=createDocumentBlobRemovalEffectDatabase(pool);

  async function processOne({signal}={}){
    if(signal?.aborted)return Object.freeze({status:'interrupted'});
    const lease=await leaseNext({pool,agencyId,workerActorId,leaseSeconds});
    if(!lease)return Object.freeze({status:'idle'});
    if(signal?.aborted)return Object.freeze({status:'interrupted'});
    let result;
    try{
      result=await runDocumentBlobRemovalEffect({database,storageAdapter,agencyId,intentId:lease.intent_id,
        leaseToken:lease.lease_token,leaseFence:String(lease.lease_fence),workerActorId,storageTimeoutMs,signal});
    }catch(error){if(signal?.aborted)return Object.freeze({status:'interrupted'});throw error;}
    return Object.freeze({status:result.status});
  }

  async function run({signal,pollIntervalMs=1_000,onResult=()=>{}}={}){
    if(!Number.isSafeInteger(pollIntervalMs)||pollIntervalMs<100||pollIntervalMs>60_000||typeof onResult!=='function')
      throw new TypeError('Document blob worker polling options are invalid.');
    let processed=0;
    while(!signal?.aborted){
      const result=await processOne({signal});
      if(result.status!=='idle')processed+=1;
      notifyWorkerObserver(onResult,result);
      if(result.status==='idle'&&!signal?.aborted){
        try{await delay(pollIntervalMs,undefined,{signal});}
        catch(error){if(error?.name!=='AbortError')throw error;}
      }
    }
    return Object.freeze({status:'stopped',processed});
  }

  return Object.freeze({processOne,run});
}
