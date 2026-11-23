import './family-dedicated-test-database.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
const apiEvidenceRoot=apiTestEvidenceDirectory(import.meta.url);
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {admin} from './staff-shared-view-api-fixture.js';
import {claimCommandFixture} from './claim-command-write-fixture.js';
import {familyCandidateFixture} from './document-family-job-candidate-fixture.js';
import {realControlPlaneFixture} from './family-real-control-plane-fixture.js';
import {runPrivateDocumentFamilyControlPlaneWorker} from '../documents/document-family-control-plane-run.js';
const root=apiEvidenceRoot;
await mkdir(root,{recursive:true});
async function exercise(t,base,variant){
 const f=await familyCandidateFixture(t,{baseFixture:base,deferPrepare:true,ttlMs:2400,heartbeatMs:400});
 const trace=[],phase=kind=>trace.push({kind,at:performance.now()});
 let cp,lastAuthorityEvent,barrierUsed=false,criticalOpen=false,ownRenewalInsideEffect=false,externalRenewing=false;
 cp=await realControlPlaneFixture(t,f.config.context.tenantDeployment.manifest,{queryHook:async sql=>{
  if(sql!=='COMMIT'||!cp)return;
  const last=(await cp.pool.query('SELECT event_id,event_type,generation FROM ocs_control.tenant_runtime_lease_events ORDER BY created_at DESC,event_id DESC LIMIT 1')).rows[0];
  if(!last||last.event_id===lastAuthorityEvent)return;lastAuthorityEvent=last.event_id;
  if(last.event_type==='renewed'){if(criticalOpen&&!externalRenewing)ownRenewalInsideEffect=true;trace.push({kind:externalRenewing?'external-renew-commit':'own-renew-commit',generation:Number(last.generation),at:performance.now()});}
 }});
 const holdMs=variant==='expiry'?2600:650;
 const database={async connect(){
  const db=await f.config.database.connect();let transactionKind='other';
  return{async query(sql,args){
   const value=await db.query(sql,args);
   if(sql.includes('app_claim_document_family_object_attempt')){transactionKind='claim';phase('attempt-claim-return');}
   if(sql.includes('app_lock_document_family_object_attempt')){transactionKind='effect-fence';phase('effect-attempt-lock');}
   if(sql.includes('app_lock_document_family_checkpoint'))transactionKind='checkpoint';
   if(sql==='COMMIT'||sql==='ROLLBACK'){
    phase(transactionKind+'-'+sql.toLowerCase());
    if(sql==='COMMIT'&&transactionKind==='claim'&&!barrierUsed){
     barrierUsed=true;criticalOpen=true;phase('attempt-durable-hold-start');
     if(variant==='suspend'){await cp.suspend();phase('external-suspension');}
     if(variant==='external-renew'){const last=(await cp.events()).at(-1);externalRenewing=true;try{await cp.repo.renewRuntimeLease({...cp.identity,leaseId:last.lease_id,generation:Number(last.generation),leaseDurationMs:2400});}finally{externalRenewing=false;}}
     await delay(holdMs);phase('claim-ack-after-hold');
    }
    if(transactionKind==='effect-fence')criticalOpen=false;
    transactionKind='other';
   }
   return value;
  },release:d=>db.release(d)};
 }};
 const adapter=Object.freeze({...f.adapter,
  async inspect(s,o){phase('storage-inspect');return f.adapter.inspect(s,o);},
  async removeIfUnchanged(s,o){phase('physical-remove-dispatched');return f.adapter.removeIfUnchanged(s,o);},
  async getRemovalReceipt(s,o){phase('receipt-query');return f.adapter.getRemovalReceipt(s,o);}
 });
 const batches=[],events=[],stop=new AbortController();let out,error;
 try{out=await runPrivateDocumentFamilyControlPlaneWorker({
  context:cp.context,controlPlaneRepository:cp.repo,tenantPool:database,databaseResourceId:f.config.databaseResourceId,
  storageAdapter:adapter,time:f.config.time,closeTenantResources:f.config.close,mode:'execute',signal:stop.signal,
  operationTimeoutMs:10000,batchTimeoutMs:12000,drainTimeoutMs:1000,pageSize:1,checkpointTimeoutMs:1200,
  startupTimeoutMs:1200,shutdownTimeoutMs:2000,limit:1,maxObjects:1,batchIntervalMs:700,maxBatches:12,
  onResult:batch=>{batches.push({round:batch.cursor.round,items:batch.items.map(({reservationId,status,processed,nextAfterOrdinal})=>({target:reservationId===f.request.reservationId,status,processed,nextAfterOrdinal}))});if(batch.items.some(i=>i.reservationId===f.request.reservationId&&i.status==='known_receipts_complete'))stop.abort();},
  onEvent:event=>events.push(event.code)
 });}catch(e){error={code:e.code};}
 // Before fixture cleanup, retain only safe phase enums and aggregate facts.
 const journal=(await admin.query('SELECT dense_rank() OVER(ORDER BY i.recorded_at,i.id)::int AS object,e.ordinal,e.kind FROM document_family_object_removal_intents i LEFT JOIN document_family_object_removal_events e ON e.agency_id=i.agency_id AND e.intent_id=i.id WHERE i.agency_id=$1 AND i.reservation_id=$2 ORDER BY i.recorded_at,i.id,e.ordinal',[f.agency,f.request.reservationId])).rows;
 const completion=await f.repo.read({reservationId:f.request.reservationId});
 const checkpoints=(await admin.query('SELECT revision::int,lease_generation::int,round::int FROM document_family_worker_checkpoints WHERE agency_id=$1 AND deployment_id=$2 ORDER BY revision',[f.agency,cp.manifest.deploymentId])).rows.map(({revision,lease_generation,round})=>({revision,generation:lease_generation,round}));
 const facts={variant,nativePostgres:true,separateRealControlPlane:true,syntheticStorage:true,productionEvidence:false,
  policy:{ttlMs:2400,heartbeatMs:400,checkpointTimeoutMs:1200,maxBatches:12},holdMs,barrierUsed,ownRenewalInsideEffect,trace,journal,batches,events,
  io:f.io,checkpoints,coverageComplete:completion.completion?.coverage.complete??false,
  authorityEvents:(await cp.events()).map(e=>({kind:e.event_type,generation:Number(e.generation)})),
  result:out?{status:out.status,batches:out.batches,confirmedCheckpoints:out.confirmedCheckpoints,leaseReleased:out.leaseReleased}:null,error:error??null};
 await writeFile(root+'/execute-'+variant+'.json',JSON.stringify(facts,null,2));
 assert.equal(barrierUsed,true);assert.equal(f.closed(),1);
 assert.equal(ownRenewalInsideEffect,false);
 if(variant==='progress'){
  assert.equal(error,undefined);assert.equal(out.leaseReleased,true);assert.ok(out.batches<=12);
  assert.equal(f.io.remove,2);assert.equal(facts.coverageComplete,true);
  assert.equal(journal.filter(e=>e.kind==='attempt_started').length,2);
  assert.equal(journal.filter(e=>e.kind==='receipt_observed').length,2);
  assert.ok(facts.authorityEvents.some(e=>e.kind==='renewed'));
 }else{
  assert.equal(f.io.remove,0);assert.equal(facts.coverageComplete,false);
  assert.equal(journal.filter(e=>e.kind==='attempt_started').length,1);
  assert.equal(journal.filter(e=>e.kind==='receipt_observed').length,0);
  assert.equal(batches.flatMap(b=>b.items).filter(i=>i.target).length,0);
  if(variant==='suspend'){assert.equal(error?.code,'DOCUMENT_FAMILY_CONTROL_PLANE_UNAVAILABLE');assert.equal(facts.authorityEvents.at(-1).kind,'revoked');}
  if(variant==='external-renew'){assert.equal(error?.code,'DOCUMENT_FAMILY_CONTROL_PLANE_UNAVAILABLE');assert.ok(trace.some(e=>e.kind==='external-renew-commit'));assert.ok(trace.some(e=>e.kind==='effect-fence-rollback'));}
  if(variant==='expiry'){assert.equal(error,undefined);assert.equal(out.status,'lease-lost');assert.equal(out.leaseReleased,true);const heldAt=trace.find(e=>e.kind==='attempt-durable-hold-start').at;assert.equal(trace.filter(e=>e.kind==='own-renew-commit'&&e.at>=heldAt).length,0);}
 }
}
test('Native object execute coordination with real control-plane authority',async t=>{
 const marker=(await admin.query('SELECT agency_id FROM ocs_runtime_identity')).rows[0];
 const base=await claimCommandFixture(t,'transition',{existingAgencyId:marker?.agency_id??null});
 await t.test('Own renewal waits across a650ms durable attempt and both objects complete',t=>exercise(t,base,'progress'));
 await t.test('External suspension during that attempt still denies physical dispatch',t=>exercise(t,base,'suspend'));
 await t.test('External generation advance still rejects the old object lease',t=>exercise(t,base,'external-renew'));
 await t.test('Real lease expiry during a2600ms attempt hold still aborts without dispatch',t=>exercise(t,base,'expiry'));
});
