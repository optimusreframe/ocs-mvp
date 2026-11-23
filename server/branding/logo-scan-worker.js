import { withPooledTransaction } from '../db/pooled-transaction.js';
import { SCANNER_ACTOR_ID } from '../documents/scan-worker.js';
import { scanQuarantinedDocument } from '../documents/scanner.js';
import { normalizeScannerOutcome } from '../documents/scanner-outcome.js';
import { assertPrivateStorageAdapter, readPrivateStorageObjectVerified } from '../documents/private-storage.js';

import { prepareAgencyLogoImage } from './logo-image-isolated.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Internal construction candidate, never registered as a production composition.
// `scan` is a trusted server dependency; no request body can choose an adapter.
export function createAgencyLogoScanWorker({pool,privateStorageAdapter,agencyId,assetId=null,scan=scanQuarantinedDocument,scanTimeoutMs=35000}) {
 if(!pool||typeof pool.connect!=='function'||!uuid.test(agencyId??'')||(assetId!==null&&!uuid.test(assetId))||typeof scan!=='function'||!Number.isSafeInteger(scanTimeoutMs)||scanTimeoutMs<100||scanTimeoutMs>60000)throw TypeError('Agency logo scanner configuration is invalid.');
 const storage=assertPrivateStorageAdapter(privateStorageAdapter);
 async function tx(operation,signal){
  return withPooledTransaction(pool,async db=>{
   await db.query("SET LOCAL lock_timeout='5s'");
   await db.query("SET LOCAL statement_timeout='15s'");
   await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agencyId.toLowerCase(),SCANNER_ACTOR_ID]);
   const result=await operation(db);
   if(signal?.aborted)throw Object.assign(Error('Agency logo scanner interrupted.'),{code:'LOGO_SCAN_INTERRUPTED'});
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
  if(signal!==undefined&&!(signal instanceof AbortSignal))throw TypeError('Agency logo scanner signal is invalid.');
  if(signal?.aborted)return{status:'interrupted'};
  const lease=await tx(async db=>(await db.query('SELECT * FROM app_lease_agency_logo_scan($1,$2,$3)',[agencyId,assetId,360])).rows[0],signal).catch(error=>{
   if(error.code==='LOGO_SCAN_INTERRUPTED')return null;throw error;
  });
  if(signal?.aborted)return{status:'interrupted'};
  if(!lease)return{status:'idle'};
  let outcome;
  const snapshot={adapter:storage,storageKey:lease.storage_key,expectedSha256:lease.content_sha256,expectedSize:lease.byte_size};
  try{
   const bytes=await readPrivateStorageObjectVerified(snapshot);let canonical;
   try{
    canonical=await prepareAgencyLogoImage(bytes,{signal});
    if(canonical.sha256!==lease.content_sha256||canonical.byteSize!==lease.byte_size||canonical.profile!==lease.image_profile||canonical.width!==lease.width||canonical.height!==lease.height){outcome={status:'rejected'};}
   }catch(error){if(signal?.aborted)return{status:'interrupted'};outcome={status:['LOGO_IMAGE_INVALID','LOGO_IMAGE_UNSUPPORTED','LOGO_IMAGE_LIMIT','LOGO_IMAGE_INPUT'].includes(error?.code)?'rejected':'unavailable'};}
   finally{bytes.fill(0);canonical?.bytes.fill(0);}
   if(outcome===undefined){
   outcome=await boundedScan({privateStorageAdapter:storage,storageKey:lease.storage_key,expectedSha256:lease.content_sha256,expectedSize:lease.byte_size},signal);
   if(signal?.aborted||outcome?.status==='interrupted')return{status:'interrupted'};
   outcome=normalizeScannerOutcome(outcome);
   // Even a trusted adapter's clean result cannot attest bytes changed during scanning.
   if(outcome.status==='clean'){const after=await readPrivateStorageObjectVerified(snapshot);after.fill(0);}
   }
  }catch{outcome={status:'unavailable',reason:'scanner_execution_failed'};}
  if(signal?.aborted)return{status:'interrupted'};
  try{
   const result=await tx(async db=>(await db.query('SELECT * FROM app_finish_agency_logo_scan($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[agencyId,lease.asset_id,lease.lease_token,lease.asset_version,lease.content_sha256,lease.byte_size,lease.image_profile,lease.width,lease.height,outcome.status])).rows[0],signal);
   return{status:result.status,...(result.retry_after_seconds===null?{}:{retryAfterSeconds:result.retry_after_seconds})};
  }catch(error){if(error.code==='LOGO_SCAN_INTERRUPTED')return{status:'interrupted'};throw error;}
 }
 return Object.freeze({processOne});
}
