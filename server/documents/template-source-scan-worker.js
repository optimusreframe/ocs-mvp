import { withPooledTransaction } from '../db/pooled-transaction.js';
import { SCANNER_ACTOR_ID } from './scan-worker.js';
import { scanQuarantinedDocument } from './scanner.js';
import { normalizeScannerOutcome } from './scanner-outcome.js';
import { assertPrivateStorageAdapter, readPrivateStorageObjectVerified } from './private-storage.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Internal construction candidate, never registered as a production composition.
// `scan` is a trusted server dependency; no request body can choose an adapter.
export function createTemplateSourceScanWorker({pool,privateStorageAdapter,agencyId,assetId=null,scan=scanQuarantinedDocument,scanTimeoutMs=35000}) {
 if(!pool||typeof pool.connect!=='function'||!uuid.test(agencyId??'')||(assetId!==null&&!uuid.test(assetId))||typeof scan!=='function'||!Number.isSafeInteger(scanTimeoutMs)||scanTimeoutMs<100||scanTimeoutMs>60000)throw TypeError('Source scanner configuration is invalid.');
 const storage=assertPrivateStorageAdapter(privateStorageAdapter);
 async function tx(operation,signal){
  return withPooledTransaction(pool,async db=>{
   await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agencyId.toLowerCase(),SCANNER_ACTOR_ID]);
   const result=await operation(db);
   if(signal?.aborted)throw Object.assign(Error('Source scanner interrupted.'),{code:'SOURCE_SCAN_INTERRUPTED'});
   return result;
  });
 }
 async function boundedScan(input,signal){
  const controller=new AbortController();
  return new Promise(resolve=>{
   let settled=false;
   const finish=result=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);resolve(result);};
   const abort=()=>{controller.abort();finish({status:'interrupted'});};
   const timer=setTimeout(()=>{controller.abort();finish({status:'unavailable',reason:'scanner_timeout'});},scanTimeoutMs);
   signal?.addEventListener('abort',abort,{once:true});
   if(signal?.aborted){abort();return;}
   Promise.resolve().then(()=>scan({...input,signal:controller.signal})).then(finish,()=>finish({status:'unavailable',reason:'scanner_execution_failed'}));
  });
 }
 async function processOne({signal}={}){
  if(signal!==undefined&&!(signal instanceof AbortSignal))throw TypeError('Source scanner signal is invalid.');
  if(signal?.aborted)return{status:'interrupted'};
  const lease=await tx(async db=>(await db.query('SELECT * FROM app_lease_template_source_scan($1,$2,$3)',[agencyId,assetId,360])).rows[0],signal).catch(error=>{
   if(error.code==='SOURCE_SCAN_INTERRUPTED')return null;throw error;
  });
  if(signal?.aborted)return{status:'interrupted'};
  if(!lease)return{status:'idle'};
  let outcome;
  const snapshot={adapter:storage,storageKey:lease.storage_key,expectedSha256:lease.content_sha256,expectedSize:lease.byte_size};
  try{
   const bytes=await readPrivateStorageObjectVerified(snapshot);bytes.fill(0);
   outcome=await boundedScan({privateStorageAdapter:storage,storageKey:lease.storage_key,expectedSha256:lease.content_sha256,expectedSize:lease.byte_size},signal);
   if(signal?.aborted||outcome?.status==='interrupted')return{status:'interrupted'};
   outcome=normalizeScannerOutcome(outcome);
   // Even a trusted adapter's clean result cannot attest bytes changed during scanning.
   if(outcome.status==='clean'){const after=await readPrivateStorageObjectVerified(snapshot);after.fill(0);}
  }catch{outcome={status:'unavailable',reason:'scanner_execution_failed'};}
  if(signal?.aborted)return{status:'interrupted'};
  try{
   const result=await tx(async db=>(await db.query('SELECT * FROM app_finish_template_source_scan($1,$2,$3,$4,$5,$6)',[agencyId,lease.asset_id,lease.lease_token,lease.source_version,lease.content_sha256,outcome.status])).rows[0],signal);
   return{status:result.status,...(result.retry_after_seconds===null?{}:{retryAfterSeconds:result.retry_after_seconds})};
  }catch(error){if(error.code==='SOURCE_SCAN_INTERRUPTED')return{status:'interrupted'};throw error;}
 }
 return Object.freeze({processOne});
}
