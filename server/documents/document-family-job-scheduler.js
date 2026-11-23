/** Private, explicitly invoked round-robin traversal. A checkpoint is never an effect grant. */
import {copyDocumentFamilyDispositionInput as copy} from './document-family-disposition-plan.js';
import {createDocumentFamilyInventorySnapshot as snapshot} from './document-family-retention-inventory.js';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,errors=new WeakSet();
const states=['reserved','leased','cancelled','execution_pending','reconciliation_required','coverage_pending','known_receipts_complete','review_required'];
const fail=code=>{const e=Object.assign(Error('Document family scheduling is unavailable.'),{code:'DOCUMENT_FAMILY_SCHEDULER_'+code});errors.add(e);return e;},bad=()=>{throw fail('INVALID');};
const id=v=>{if(typeof v!=='string'||!uuid.test(v))bad();return v;},int=(v,min,max)=>{if(!Number.isSafeInteger(v)||v<min||v>max)bad();return v;},freeze=v=>snapshot(v).inventory;
function exact(v,keys){if(!v||![Object.prototype,null].includes(Object.getPrototypeOf(v))||Reflect.ownKeys(v).length!==keys.length||Reflect.ownKeys(v).some(k=>!keys.includes(k)))bad();}
function flags(v){if(v.private!==true||['executionAllowed','effectAuthorization','metadataErasureAllowed','physicalDeletionVerified'].some(k=>v[k]!==false))bad();}
function request(raw,agencyId){
 if(!raw||![Object.prototype,null].includes(Object.getPrototypeOf(raw)))bad();const keys=['mode','runtimeLease','limit','maxObjects','cursor'],own=Reflect.ownKeys(raw),r={};if(keys.some(k=>!own.includes(k))||own.some(k=>![...keys,'signal'].includes(k)))bad();
 for(const k of own){const d=Object.getOwnPropertyDescriptor(raw,k);if(!d?.enumerable||!Object.hasOwn(d,'value'))bad();if(k==='signal'){if(d.value!==undefined&&!(d.value instanceof AbortSignal))bad();r.signal=d.value;}else{try{r[k]=copy(d.value);}catch{bad();}}}
 if(!['execute','reconcile'].includes(r.mode))bad();int(r.limit,1,100);int(r.maxObjects,1,100);
 const lease=r.runtimeLease;exact(lease,['agencyId','deploymentId','workerKind','workerRuntimeId','deploymentGeneration','leaseId','generation','leaseDurationMs']);if(lease.agencyId!==agencyId||lease.workerKind!=='document-blob-retention')bad();for(const k of ['agencyId','deploymentId','workerRuntimeId','leaseId'])id(lease[k]);for(const k of ['deploymentGeneration','generation'])int(lease[k],1,Number.MAX_SAFE_INTEGER);int(lease.leaseDurationMs,300,300000);
 if(r.cursor===null)r.cursor={kind:'ocs-family-scheduler-cursor-v1',agencyId,mode:r.mode,afterId:null,round:0};
 const c=r.cursor;exact(c,['kind','agencyId','mode','afterId','round']);if(c.kind!=='ocs-family-scheduler-cursor-v1'||c.agencyId!==agencyId||c.mode!==r.mode)bad();if(c.afterId!==null)id(c.afterId);int(c.round,0,Number.MAX_SAFE_INTEGER-1);r.runtimeLease=freeze(lease);r.cursor=freeze(c);return Object.freeze(r);
}
function page(raw,limit,afterId){
 let v;try{v=copy(raw);}catch{bad();}exact(v,['kind','private','executionAllowed','effectAuthorization','metadataErasureAllowed','physicalDeletionVerified','items','nextAfterId']);flags(v);if(v.kind!=='ocs-document-family-job-page-v1'||!Array.isArray(v.items)||v.items.length>limit)bad();let last=afterId;
 for(const x of v.items){exact(x,['reservationId','documentId','reservationState']);id(x.reservationId);id(x.documentId);if(last!==null&&x.reservationId<=last||!['reserved','leased','consumed'].includes(x.reservationState))bad();last=x.reservationId;}
 if(v.nextAfterId!==null&&(v.items.length!==limit||!v.items.length||v.nextAfterId!==last))bad();return v;
}
function observation(raw,agencyId,row){
 let v;try{v=copy(raw);}catch{bad();}if(v===null)return null;
 exact(v,['kind','private','executionAllowed','effectAuthorization','metadataErasureAllowed','physicalDeletionVerified','productionEvidence','agencyId','jobId','documentId','state','reservationState','scope','metadataDisposition','totalKnownObjectCount','counts','coverageFingerprint','completionId']);flags(v);
 if(v.kind!=='ocs-document-family-job-summary-v1'||v.productionEvidence!==false||v.agencyId!==agencyId||v.jobId!==row.reservationId||v.documentId!==row.documentId||!states.includes(v.state)||!['reserved','leased','consumed','cancelled'].includes(v.reservationState)||v.scope!=='approved_observed_objects'||v.metadataDisposition!=='preserve_existing_lineage')bad();
 if(v.reservationState==='consumed')int(v.totalKnownObjectCount,0,10001);else if(v.totalKnownObjectCount!==null||v.state!==v.reservationState)bad();return v;
}
export function createDocumentFamilyJobScheduler({agencyId,jobService,current,runtimeCurrent,totalTimeoutMs}={}){
 id(agencyId);int(totalTimeoutMs,100,30000);if(!jobService||['list','read','step'].some(k=>typeof jobService[k]!=='function')||typeof current!=='function'||typeof runtimeCurrent!=='function')bad();let disposed=false,pending=null;
 function check(signal){let active=false;try{active=!disposed&&current()===true;}catch{}if(!active)throw fail('CONTEXT_CHANGED');if(signal?.aborted)throw fail('ABORTED');}
 async function runBatch(raw){
  const r=request(raw,agencyId);check(r.signal);if(pending)throw fail('BUSY');const controller=new AbortController(),signal=controller.signal;pending=controller;let timedOut=false;
  const forward=()=>controller.abort();r.signal?.addEventListener('abort',forward,{once:true});if(r.signal?.aborted)forward();const timer=setTimeout(()=>{timedOut=true;controller.abort();},totalTimeoutMs);
  async function bounded(fn){check(signal);let stop;const interrupted=new Promise((_,reject)=>{stop=()=>reject(fail(timedOut?'TIMEOUT':'ABORTED'));signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();});try{const value=await Promise.race([Promise.resolve().then(()=>{check(signal);return fn();}),interrupted]);check(signal);return value;}finally{signal.removeEventListener('abort',stop);}}
  async function probe(){if(await bounded(()=>runtimeCurrent(r.runtimeLease,{signal}))!==true)throw fail('CONTEXT_CHANGED');}
  try{
   await probe();const found=page(await bounded(()=>jobService.list({limit:r.limit,afterId:r.cursor.afterId,signal})),r.limit,r.cursor.afterId),items=[];
   for(const row of found.items){
    await probe();let status='not_found',processed=0,nextAfterOrdinal=null;
    try{
     const job=observation(await bounded(()=>jobService.read({reservationId:row.reservationId,signal})),agencyId,row);
     if(job){status=['known_receipts_complete','review_required'].includes(job.state)?job.state:job.reservationState==='cancelled'?'cancelled':'awaiting_consumption';
      if(job.reservationState==='consumed'&&!['known_receipts_complete','review_required'].includes(status)){
       const afterOrdinal=job.totalKnownObjectCount===0?0:r.cursor.round%job.totalKnownObjectCount;await probe();
       let result;try{result=copy(await bounded(()=>jobService.step({reservationId:row.reservationId,mode:r.mode,maxObjects:r.maxObjects,afterOrdinal,runtimeLease:r.runtimeLease,signal})));}catch(e){if(errors.has(e))throw e;throw Error('Unavailable step');}
       exact(result,['kind','private','executionAllowed','effectAuthorization','metadataErasureAllowed','physicalDeletionVerified','productionEvidence','status','processed','nextAfterOrdinal','job']);flags(result);
       if(result.kind!=='ocs-document-family-job-step-v1'||result.productionEvidence!==false||![...states,'not_found','awaiting_consumption'].includes(result.status))bad();const observed=observation(result.job,agencyId,row);int(result.processed,0,r.maxObjects);if(result.nextAfterOrdinal!==null)int(result.nextAfterOrdinal,1,observed?.totalKnownObjectCount??0);if(result.status==='not_found'){if(observed!==null||result.processed!==0||result.nextAfterOrdinal!==null)bad();}
       else{if(!observed)bad();if(result.status==='awaiting_consumption'){if(observed.reservationState==='consumed'||result.processed!==0||result.nextAfterOrdinal!==null)bad();}else if(result.status!==observed.state)bad();}status=result.status;processed=result.processed;nextAfterOrdinal=result.nextAfterOrdinal;
      }
     }
    }catch(e){check(signal);if(errors.has(e))throw e;status='job_unavailable';processed=null;nextAfterOrdinal=null;}
    items.push({reservationId:row.reservationId,documentId:row.documentId,status,processed,nextAfterOrdinal});
   }
   await probe();const wrapped=found.nextAfterId===null,cursor={kind:'ocs-family-scheduler-cursor-v1',agencyId,mode:r.mode,afterId:found.nextAfterId,round:wrapped?(r.cursor.round+1)%(Number.MAX_SAFE_INTEGER):r.cursor.round};
   return freeze({kind:'ocs-document-family-scheduler-batch-v1',private:true,executionAllowed:false,effectAuthorization:false,metadataErasureAllowed:false,physicalDeletionVerified:false,productionEvidence:false,agencyId,mode:r.mode,visited:items.length,wrapped,cursor,items});
  }catch(e){if(timedOut)throw fail('TIMEOUT');check(signal);if(errors.has(e))throw e;throw fail('UNAVAILABLE');}
  finally{clearTimeout(timer);r.signal?.removeEventListener('abort',forward);pending=null;}
 }
 return Object.freeze({runBatch,dispose(){disposed=true;pending?.abort();}});
}
