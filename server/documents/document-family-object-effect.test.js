import test from'node:test';import assert from'node:assert/strict';
import{createDocumentFamilyObjectEffectRunner as create}from'./document-family-object-effect.js';
import{model,clockFor,id}from'./document-family-effect-preparation-test-fixture.js';import{agency,withObject,rehash}from'./document-family-disposition-test-fixture.js';
import{createSignedTenantStorageBinding}from'../test/fixtures/signed-tenant-storage-binding.js';
function setup({inspect,remove,getReceipt,runtimeCurrent=async()=>true,time,hook=()=>{},timeout=1000,inputOverride,targetIndex=0,clockOptions={}}={}){
 const f=model({inputOverride}),o=f.input.evidence.proposal.objects[targetIndex],events=[],queries=[],receipts=new Map(),io={inspect:[],remove:0,receipt:0};let active=true,deleted=false;
 const intent={kind:'ocs-document-family-object-intent-v1',private:true,executionAllowed:false,effectAuthorization:false,metadataErasureAllowed:false,physicalDeletionVerified:false,storageReceiptTrust:'worker_reported',id:id(20),agencyId:agency,reservationId:f.reservation.id,consumeEventId:f.reservation.lastEvent.id,storageResourceId:f.input.evidence.proposal.storageResourceId,storageKey:o.storageKey,objectVersion:o.objectVersion,contentSha256:o.contentSha256,byteSize:o.byteSize,workerActorId:f.reservation.workerActorId,recordedAt:f.reservation.recordedAt,state:'prepared',lastEvent:null,commandEvent:null};
 const projection=eventId=>({...intent,state:events.at(-1)?.kind??'prepared',lastEvent:structuredClone(events.at(-1)??null),commandEvent:structuredClone(events.find(e=>e.id===eventId)??null)});
 const add=(kind,eventId,receipt=null)=>{const e={id:eventId,kind,ordinal:events.length+1,receipt,recordedAt:f.reservation.recordedAt};events.push(e);return projection(eventId);};
 const pool={async connect(){await hook('CONNECT');return{async query(sql,args){queries.push({sql,args});await hook(sql,args);let value;
  if(sql.includes('app_read_document_family_object('))value=projection(args[2]);
  else if(sql.includes('app_claim_document_family_object_attempt(')){if(args[5]!==f.terms.termsFingerprint)throw Object.assign(Error('scope'),{code:'40001'});const created=events.length===0;if(created)add('attempt_started',args[2]);else if(events[0].id!==args[2])throw Object.assign(Error('spent'),{code:'55000'});value={kind:'ocs-document-family-object-claim-v1',created,record:projection(args[2])};}
  else if(sql.includes('app_lock_document_family_object_attempt('))value=projection(args[2]);
  else if(sql.includes('app_receipt_document_family_object('))value=add('receipt_observed',args[2],JSON.parse(args[3]));
  else if(sql.includes('app_ambiguous_document_family_object('))value=add('ambiguous',args[2]);
  else if(sql.includes('app_read_document_family_reservation('))value=f.reservation;
  else if(sql.includes('app_lock_document_family_consent'))value=f.consent;
  else if(sql.includes('app_read_document_family_disposition_plan'))value=f.record;
  else if(sql.includes('app_document_family_disposition_context'))value=f.input;
  return{rows:value===undefined?[]:[{value}]};},release(){}};}};
 const adapter=Object.freeze({kind:'synthetic-family-cas',resourceId:intent.storageResourceId,supportsAbortSignal:true,retentionCapabilities:Object.freeze({scope:'tenant-private',versionedConditionalDelete:true,durableRemovalReceipts:true,abortSignal:true}),
  async inspect(s,opt){io.inspect.push(s.storageKey);return inspect?inspect(s,opt):deleted?null:{objectVersion:o.objectVersion,contentSha256:o.contentSha256,byteSize:o.byteSize};},
  async getRemovalReceipt(s,opt){io.receipt++;return getReceipt?getReceipt(s,opt):receipts.get(s.intentId)??null;},
  async removeIfUnchanged(s,opt){io.remove++;if(remove)return remove(s,opt);deleted=true;const r={...s,deleted:true,receiptId:'synthetic-receipt',deletedAt:'2026-11-18T00:00:00.123Z'};receipts.set(s.intentId,r);return{status:'deleted',receipt:r};}
 });
 const clock=clockFor(agency,{observedAt:time,runtimeCurrent,...clockOptions}),config={pool,agencyId:agency,storageAdapter:adapter,tenantStorageBinding:createSignedTenantStorageBinding({agencyId:agency,resourceId:intent.storageResourceId}),clock,current:()=>active,runtimeCurrent,totalTimeoutMs:timeout},runner=create(config);
 const request={...f.command,intentId:intent.id,startEventId:id(21),ambiguousEventId:id(22),receiptEventId:id(23)};
 return{f,intent,events,queries,receipts,io,config,runner,request,projection,retire(){active=false;}};
}
const reconcile=h=>h.runner.reconcile({intentId:h.intent.id,receiptEventId:h.request.receiptEventId,runtimeLease:h.request.runtimeLease});
test('confirmed fresh claim dispatches exactly one versioned CAS under source/time fence and stores its normalized receipt',async()=>{
 const h=setup(),out=await h.runner.execute(h.request);assert.equal(out.status,'receipt_reported');assert.equal(h.io.remove,1);assert.equal(h.events.length,2);assert.equal(h.events[1].receipt.deletedAt,'2026-11-18T00:00:00.123000Z');assert.equal(out.productionEvidence,false);assert.equal(out.metadataErasureAllowed,false);assert.ok(Object.isFrozen(out));
 const replay=await h.runner.execute(h.request);assert.equal(replay.status,'reconcile_required');assert.equal(h.io.remove,1);assert.equal((await reconcile(h)).status,'receipt_reported');assert.equal(h.events.length,2);
});
test('claim COMMIT ACK loss cannot mint a dispatch capability and read/replay cannot remint it',async()=>{
 let commits=0;const h=setup({hook(sql){if(sql==='COMMIT'&&++commits===2)throw Error('PRIVATE lost claim ACK');}}),out=await h.runner.execute(h.request);assert.equal(out.status,'reconcile_required');assert.equal(h.io.remove,0);assert.equal(h.events[0].kind,'attempt_started');await h.runner.execute(h.request);assert.equal(h.io.remove,0);assert.equal((await reconcile(h)).reason,'receipt_unavailable');
});
test('wrong terms fingerprint cannot consume the intent; a later correct selector can claim it',async()=>{
 const h=setup();await h.runner.execute({...h.request,termsFingerprint:'f'.repeat(64)});assert.equal(h.events.length,0);assert.equal(h.io.remove,0);assert.equal((await h.runner.execute(h.request)).status,'receipt_reported');
});
test('target-only reinspection permits another approved object to have already disappeared',async()=>{
 const i=withObject(),a=structuredClone(i.inventory.inventory.objects[0]),o=structuredClone(i.inventory.inventory.observations[0]),p=structuredClone(i.evidence.proposal.objects[0]);
 a.storageKey=a.storageKey.replace(/a{64}/,'b'.repeat(64));a.contentSha256='b'.repeat(64);a.hasCurrentReference=false;a.artifactIds=[id(90)];o.artifactId=id(90);o.ordinal=2;o.storageKey=a.storageKey;o.contentSha256=a.contentSha256;p.storageKey=a.storageKey;p.contentSha256=a.contentSha256;p.artifactIds=[id(90)];i.inventory.inventory.objects.push(a);i.inventory.inventory.observations.push(o);i.evidence.proposal.objects.push(p);i.evidence.proposal.knownObjectCount=2;rehash(i);
 const h=setup({inputOverride:i,targetIndex:1,inspect:async s=>s.storageKey===a.storageKey?{objectVersion:p.objectVersion,contentSha256:a.contentSha256,byteSize:37}:null});
 assert.equal((await h.runner.execute(h.request)).status,'receipt_reported');assert.deepEqual(h.io.inspect,[a.storageKey]);
});
test('retirement during prior receipt await prevents the later CAS dispatch',async()=>{
 let h;h=setup({getReceipt:async()=>{h.retire();return null;}});const out=await h.runner.execute(h.request);assert.equal(out.status,'reconcile_required');assert.equal(h.io.remove,0);assert.ok(h.events.some(e=>e.kind==='ambiguous'));
});
test('early signed time or changed physical version consumes no CAS capability',async()=>{
 for(const opts of[{time:'2026-01-01T00:00:00.000000Z'},{inspect:async()=>({objectVersion:'v2',contentSha256:'a'.repeat(64),byteSize:37})}]){const h=setup(opts);assert.equal((await h.runner.execute(h.request)).status,'reconcile_required');assert.equal(h.io.remove,0);}
});
test('unknown dispatch result recovers a durable receipt without another removal',async()=>{
 let h;h=setup({remove:async s=>{h.receipts.set(s.intentId,{...s,deleted:true,receiptId:'recovered',deletedAt:'2026-11-18T00:00:00.123456Z'});throw Error('lost provider response');}});
 assert.equal((await h.runner.execute(h.request)).status,'receipt_reported');assert.equal(h.io.remove,1);assert.equal((await reconcile(h)).status,'receipt_reported');assert.equal(h.io.remove,1);
});
test('missing receipt after ambiguous changed/failed CAS is never permission to retry',async()=>{
 for(const remove of[async()=>({status:'changed'}),async()=>{throw Error('PRIVATE unknown');}]){const h=setup({remove});assert.equal((await h.runner.execute(h.request)).status,'reconcile_required');assert.equal((await reconcile(h)).status,'reconcile_required');await h.runner.execute(h.request);assert.equal(h.io.remove,1);assert.equal(h.events.at(-1).kind,'ambiguous');}
});
test('timeout with late provider settlement records uncertainty and never writes or dispatches again later',async()=>{
 let settle;const h=setup({timeout:100,remove:s=>new Promise(r=>{settle=()=>{const receipt={...s,deleted:true,receiptId:'late-receipt',deletedAt:'2026-11-18T00:00:00.000Z'};h.receipts.set(s.intentId,receipt);r({status:'deleted',receipt});};})});
 const out=await h.runner.execute(h.request);assert.equal(out.status,'reconcile_required');assert.equal(h.io.remove,1);assert.equal(h.events.at(-1).kind,'ambiguous');const count=h.events.length;settle();await new Promise(r=>setImmediate(r));assert.equal(h.events.length,count);assert.equal((await reconcile(h)).status,'receipt_reported');assert.equal(h.io.remove,1);
});
test('closed inputs reject getters/authority/duplicate command IDs before IO and capture nested scope before await',async()=>{
 const h=setup();let invoked=0;const getter=Object.defineProperty({...h.request},'intentId',{enumerable:true,get(){invoked++;return h.intent.id;}});
 for(const r of[getter,{...h.request,actorId:id(99)},{...h.request,receiptEventId:h.request.startEventId},{...h.request,runtimeLease:{...h.request.runtimeLease,generation:0}}])await assert.rejects(h.runner.execute(r),e=>e.code==='DOCUMENT_FAMILY_OBJECT_EFFECT_INVALID');assert.equal(invoked,0);assert.equal(h.queries.length,0);
 let raw;const g=setup({hook(sql){if(sql==='CONNECT'){raw.intentId=id(99);raw.runtimeLease.generation=99;}}});raw=structuredClone(g.request);assert.equal((await g.runner.execute(raw)).status,'receipt_reported');assert.equal(g.io.remove,1);
});
test('reconciliation never inspects/removes and refuses conflicting reported/provider receipts',async()=>{
 const h=setup();assert.equal((await reconcile(h)).status,'not_started');assert.equal(h.io.receipt,0);await h.runner.execute(h.request);h.receipts.set(h.intent.id,{...h.receipts.get(h.intent.id),receiptId:'conflict'});await assert.rejects(reconcile(h),e=>e.code==='DOCUMENT_FAMILY_OBJECT_EFFECT_RECEIPT_CONFLICT');assert.equal(h.io.remove,1);
});

test('clock expiry during prior receipt lookup is checked again before dispatch',async()=>{
 let now=0n;const h=setup({clockOptions:{monotonicNow:()=>now},getReceipt:async()=>{now=40000000000n;return null;}});
 assert.equal((await h.runner.execute(h.request)).status,'reconcile_required');assert.equal(h.io.remove,0);assert.equal(h.events.at(-1).kind,'ambiguous');
});
test('untrusted receipt accessors are not invoked and cannot manufacture physical success',async()=>{
 let invoked=0;const h=setup({remove:async s=>({status:'deleted',receipt:Object.defineProperty({...s,deleted:true,deletedAt:'2026-11-18T00:00:00.000Z'},'receiptId',{enumerable:true,get(){invoked++;return 'forged';}})})});
 assert.equal((await h.runner.execute(h.request)).status,'reconcile_required');assert.equal(h.io.remove,1);assert.equal(invoked,0);assert.equal(h.events.at(-1).kind,'ambiguous');
});
test('abort or disposal before execution cannot query or claim an intent',async()=>{
 const h=setup(),c=new AbortController();c.abort();await assert.rejects(h.runner.execute({...h.request,signal:c.signal}),e=>e.code==='DOCUMENT_FAMILY_OBJECT_EFFECT_ABORTED');h.runner.dispose();await assert.rejects(h.runner.execute(h.request),e=>e.code==='DOCUMENT_FAMILY_OBJECT_EFFECT_CONTEXT_CHANGED');assert.equal(h.queries.length,0);assert.equal(h.io.remove,0);
});
