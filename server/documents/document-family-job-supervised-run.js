/** Private invocation only: delegates lease supervision, never registers a production process. */
import {setTimeout as delay} from 'node:timers/promises';
import {runWithProductionRuntimeLease} from '../runtime-lease-supervisor.js';
import {assertVerifiedTenantWorkerMatches,getTenantWorkerLeasePolicy} from '../tenant-deployment-manifest.js';
import {copyDocumentFamilyDispositionInput as copy} from './document-family-disposition-plan.js';
import {createDocumentFamilyInventorySnapshot as snapshot} from './document-family-retention-inventory.js';
const kind='document-blob-retention',uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,failures=new WeakSet();
const failure=code=>{const e=Object.assign(Error('Supervised family worker is unavailable.'),{code:'DOCUMENT_FAMILY_RUN_'+code});failures.add(e);return e;},bad=()=>{throw failure('INVALID');},freeze=v=>snapshot(v).inventory;
const integer=(v,min,max)=>{if(!Number.isSafeInteger(v)||v<min||v>max)bad();return v;},id=v=>{if(typeof v!=='string'||!uuid.test(v))bad();return v;};
function exact(v,keys){if(!v||![Object.prototype,null].includes(Object.getPrototypeOf(v))||Reflect.ownKeys(v).length!==keys.length||Reflect.ownKeys(v).some(k=>!keys.includes(k)))bad();}
function captured(v){try{return copy(v);}catch{bad();}}
function flags(v){if(v.private!==true||['executionAllowed','effectAuthorization','metadataErasureAllowed','physicalDeletionVerified','productionEvidence'].some(k=>v[k]!==false))bad();}
function cursor(raw,agencyId,mode){const v=captured(raw);if(v===null)return null;exact(v,['kind','agencyId','mode','afterId','round']);if(v.kind!=='ocs-family-scheduler-cursor-v1'||v.agencyId!==agencyId||v.mode!==mode)bad();if(v.afterId!==null)id(v.afterId);integer(v.round,0,Number.MAX_SAFE_INTEGER-1);return freeze(v);}
function checkedBatch(raw,{agencyId,mode,limit,maxObjects,prior}){
 const v=captured(raw);exact(v,['kind','private','executionAllowed','effectAuthorization','metadataErasureAllowed','physicalDeletionVerified','productionEvidence','agencyId','mode','visited','wrapped','cursor','items']);flags(v);if(v.kind!=='ocs-document-family-scheduler-batch-v1'||v.agencyId!==agencyId||v.mode!==mode||!Array.isArray(v.items)||v.items.length>limit||v.visited!==v.items.length||typeof v.wrapped!=='boolean')bad();const c=cursor(v.cursor,agencyId,mode),round=prior?.round??0;if(!c||c.round!==(v.wrapped?(round+1)%Number.MAX_SAFE_INTEGER:round)||(c.afterId===null)!==v.wrapped)bad();let last=prior?.afterId??null;
 for(const x of v.items){exact(x,['reservationId','documentId','status','processed','nextAfterOrdinal']);id(x.reservationId);id(x.documentId);if(last!==null&&x.reservationId<=last||!['reserved','leased','cancelled','execution_pending','reconciliation_required','coverage_pending','known_receipts_complete','review_required','awaiting_consumption','not_found','job_unavailable'].includes(x.status))bad();last=x.reservationId;if(x.status==='job_unavailable'){if(x.processed!==null||x.nextAfterOrdinal!==null)bad();}else integer(x.processed,0,maxObjects);if(x.nextAfterOrdinal!==null)integer(x.nextAfterOrdinal,1,10001);}
 if(!v.wrapped&&(v.items.length!==limit||c.afterId!==last))bad();return freeze(v);
}
export async function runPrivateDocumentFamilyJobWorker({context,prepareCandidate,leaseProvider,checkpoint,signal,mode,limit,maxObjects,batchIntervalMs,maxBatches,startupTimeoutMs,checkpointTimeoutMs,shutdownTimeoutMs,onResult=()=>{},onEvent=()=>{}}={}){
 let prepared,acquiring,acquired,currentLease,handedOff=false,closing,checkpointClosing,releasing,leaseReleased=false,batches=0,saved=0,position=null;const shutdownPhases=[];
 const emit=code=>{try{Promise.resolve(onEvent(freeze({kind:'ocs-family-worker-event-v1',code,productionEvidence:false}))).catch(()=>{});}catch{}};
 async function bounded(promise,ms,s){let timer,listener;const stopped=new Promise((_,reject)=>{timer=setTimeout(()=>reject(failure('TIMEOUT')),ms);listener=()=>reject(failure('ABORTED'));s?.addEventListener('abort',listener,{once:true});if(s?.aborted)listener();});try{return await Promise.race([promise,stopped]);}finally{clearTimeout(timer);s?.removeEventListener('abort',listener);}}
 const closeOnce=async()=>{if(typeof checkpoint?.close==='function')await(checkpointClosing??=Promise.resolve().then(()=>checkpoint.close()));if(prepared)await(closing??=Promise.resolve().then(()=>prepared.close()));};
 let namespace,policy,identity,workerStop,leaseWritesClosed=false,leaseStateTail=Promise.resolve();
 // Pin the generation only after any own renewal finishes. A checkpoint holds
 // this lane until its real promise settles; an outer timeout cannot release it.
 function withLeaseState(fn){
  const operation=leaseStateTail.then(()=>{if(leaseWritesClosed||signal.aborted||workerStop?.aborted)throw failure('ABORTED');return fn();});
  leaseStateTail=operation.then(()=>{},()=>{});return operation;
 }
 // Local coordination only: an object cannot renew its own generation between
 // the durable attempt and effect settlement. Authority probes remain unchanged.
 function withObjectLease(prior,work,{signal:operationSignal}={}){
  const expected=verifiedLease(prior);if(typeof work!=='function'||operationSignal!==undefined&&!(operationSignal instanceof AbortSignal))bad();
  return withLeaseState(async()=>{
   if(operationSignal?.aborted)throw failure('ABORTED');
   if(!currentLease||currentLease.leaseId!==expected.leaseId||currentLease.generation<expected.generation)throw failure('LEASE_CHANGED');
   try{return await work(currentLease);}catch(e){leaseWritesClosed=true;throw e;}
  });
 }
 function verifiedLease(raw,prior=null){const v=captured(raw);exact(v,['agencyId','deploymentId','workerKind','workerRuntimeId','deploymentGeneration','leaseId','generation','leaseDurationMs']);for(const k of ['agencyId','deploymentId','workerRuntimeId','leaseId'])id(v[k]);integer(v.generation,1,Number.MAX_SAFE_INTEGER);if(Object.keys(identity).some(k=>v[k]!==identity[k])||v.leaseDurationMs!==policy.ttlMs||prior&&(v.leaseId!==prior.leaseId||v.generation!==prior.generation+1))bad();return freeze(v);}
 async function releaseOnce(raw){const v=verifiedLease(raw);releasing??=Promise.resolve().then(()=>leaseProvider.release(v)).then(out=>{if(out?.released!==true)throw failure('RELEASE_UNCONFIRMED');leaseReleased=true;});return releasing;}
 const result=status=>freeze({kind:'ocs-private-family-worker-result-v1',private:true,executionAllowed:false,effectAuthorization:false,metadataErasureAllowed:false,physicalDeletionVerified:false,productionEvidence:false,agencyId:identity.agencyId,mode,status,batches,confirmedCheckpoints:saved,cursor:position,leaseReleased,shutdownIncomplete:shutdownPhases.length>0});
 try{
  if(!(signal instanceof AbortSignal)||!['execute','reconcile'].includes(mode)||typeof prepareCandidate!=='function'||!leaseProvider||['acquire','assertCurrent','renew','release'].some(k=>typeof leaseProvider[k]!=='function')||!checkpoint||['load','save'].some(k=>typeof checkpoint[k]!=='function')||typeof onResult!=='function'||typeof onEvent!=='function')bad();integer(limit,1,100);integer(maxObjects,1,100);integer(batchIntervalMs,100,60000);if(maxBatches!==null)integer(maxBatches,1,10000);for(const n of [startupTimeoutMs,checkpointTimeoutMs,shutdownTimeoutMs])integer(n,100,30000);
  if(context?.runtime!=='production'||context.workerKind!==kind)bad();const agencyId=id(context.agencyId),workerRuntimeId=id(context.workerRuntimeId),deployment=context.tenantDeployment;assertVerifiedTenantWorkerMatches({verified:deployment,agencyId,publicOrigin:deployment?.manifest?.publicOrigin,workerKind:kind,workerRuntimeId,releaseId:context.releaseId});if(deployment.manifest.schemaVersion!==7)bad();policy=getTenantWorkerLeasePolicy({manifest:deployment,workerKind:kind});identity=freeze({agencyId,deploymentId:deployment.manifest.deploymentId,workerKind:kind,workerRuntimeId,deploymentGeneration:deployment.manifest.generation});namespace=freeze({agencyId,workerRuntimeId,mode});const pinnedContext=Object.freeze({runtime:'production',workerKind:kind,agencyId,workerRuntimeId,releaseId:context.releaseId,tenantDeployment:deployment});
  if(signal.aborted)return result('stopped');
  position=cursor(await bounded(Promise.resolve().then(()=>checkpoint.load(namespace,{signal})),checkpointTimeoutMs,signal),agencyId,mode);if(signal.aborted)throw failure('ABORTED');
  const preparing=Promise.resolve().then(()=>prepareCandidate({context:pinnedContext,withObjectLease,assertRuntimeLeaseCurrent:(lease,options)=>leaseProvider.assertCurrent(lease,options)})).then(v=>{prepared=v;return v;});
  try{await bounded(preparing,startupTimeoutMs,signal);}catch(e){preparing.then(()=>bounded(closeOnce(),shutdownTimeoutMs).catch(()=>emit('late_preparation_close_unconfirmed'))).catch(()=>{});throw e;}
  if(!prepared||prepared.runtime!=='production'||prepared.kind!=='ocs-document-family-job-worker-candidate'||prepared.agencyId!==agencyId||prepared.private!==true||prepared.productionEvidence!==false||typeof prepared.processBatch!=='function'||typeof prepared.close!=='function')bad();flags(prepared);
  const started=performance.now();acquiring=Promise.resolve().then(()=>leaseProvider.acquire({...identity,leaseDurationMs:policy.ttlMs})).then(v=>{acquired=v;return v;});currentLease=verifiedLease(await bounded(acquiring,Math.min(startupTimeoutMs,policy.ttlMs),signal));
  if(await bounded(Promise.resolve().then(()=>leaseProvider.assertCurrent(currentLease)),Math.min(startupTimeoutMs,policy.ttlMs),signal)!==true)throw failure('LEASE_CHANGED');const remaining=policy.ttlMs-Math.ceil(performance.now()-started);if(remaining<1)throw failure('LEASE_CHANGED');
  const provider={renew:prior=>withLeaseState(async()=>{try{const next=verifiedLease(await leaseProvider.renew(prior),prior);currentLease=next;return next;}catch(e){leaseWritesClosed=true;throw e;}}),release:releaseOnce};
  const composition={close:closeOnce,async run({signal:stop,onResult:observe}){
   workerStop=stop;
   while(!stop.aborted&&(maxBatches===null||batches<maxBatches)){
    const used=currentLease;let value,advanced=false;batches++;
    try{value=await prepared.processBatch({mode,limit,maxObjects,cursor:position,runtimeLease:used,signal:stop});}
    catch(e){
     if(stop.aborted)break;
     // A native renewal can commit before its provider response publishes the
     // new local generation. Settle that already-started own transition before
     // classifying a stale batch; the signed budget and supervisor abort still
     // apply, and no result/checkpoint from this failed batch is published.
     try{await bounded(leaseStateTail,policy.ttlMs,stop);}catch(waitError){if(stop.aborted)break;throw waitError;}
     if(stop.aborted)break;
     if(currentLease.leaseId!==used.leaseId||currentLease.generation===used.generation)throw e;advanced=true;emit('batch_lease_advanced_outcome_unknown');
    }
    if(stop.aborted)break;
    if(!advanced){const batch=checkedBatch(value,{agencyId,mode,limit,maxObjects,prior:position}),next=batch.cursor;
     try{await bounded(withLeaseState(async()=>{try{const ack=await checkpoint.save(freeze({...namespace,runtimeLease:currentLease,cursor:next}),{signal:stop});if(ack!==true)throw failure('CHECKPOINT_UNCONFIRMED');}catch(e){leaseWritesClosed=true;throw e;}}),checkpointTimeoutMs,stop);}catch(e){leaseWritesClosed=true;throw e;}if(stop.aborted)break;position=next;saved++;observe(batch);
    }
    if(stop.aborted||maxBatches!==null&&batches>=maxBatches)break;try{await delay(batchIntervalMs,undefined,{signal:stop});}catch(e){if(!stop.aborted)throw e;}
   }
   return Object.freeze({status:'stopped',processed:saved});
  }};
  handedOff=true;const outcome=await runWithProductionRuntimeLease({composition,leaseProvider:provider,lease:currentLease,signal,heartbeatIntervalMs:policy.heartbeatMs,initialRemainingLeaseMs:remaining,shutdownTimeoutMs,onResult:value=>{try{Promise.resolve(onResult(value)).catch(()=>emit('observer_failed'));}catch{emit('observer_failed');}},onShutdownTimeout:phase=>{shutdownPhases.push(phase);emit('shutdown_'+phase+'_unconfirmed');}});return result(outcome.status);
 }catch(e){
  if(!handedOff){let didClose=false;try{await bounded(closeOnce(),shutdownTimeoutMs);didClose=true;}catch{emit('startup_close_unconfirmed');}if(didClose&&acquired){try{await bounded(releaseOnce(acquired),shutdownTimeoutMs);}catch{emit('startup_release_unconfirmed');}}else if(didClose&&acquiring)acquiring.then(v=>bounded(releaseOnce(v),shutdownTimeoutMs).catch(()=>emit('late_acquisition_release_unconfirmed'))).catch(()=>{});}
  if(failures.has(e))throw e;throw failure('UNAVAILABLE');
 }
}
