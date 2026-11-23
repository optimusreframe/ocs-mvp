import test from'node:test';import assert from'node:assert/strict';import{randomUUID}from'node:crypto';
import{admin}from'./staff-shared-view-api-fixture.js';import{consentFixture}from'./document-family-consent-fixture.js';
import{createDocumentFamilyReservationRepository}from'../documents/document-family-reservations.js';import{createDocumentFamilyObjectJournal}from'../documents/document-family-object-journal.js';import{createDocumentFamilyObjectEffectRunner}from'../documents/document-family-object-effect.js';
import{clockFor,runtime}from'../documents/document-family-effect-preparation-test-fixture.js';import{createSignedTenantStorageBinding}from'./fixtures/signed-tenant-storage-binding.js';
async function setup(t){
 const f=await consentFixture(t,{physicalObject:true}),terms=await f.repo.preview(f.requester,f.selectors),requestId=randomUUID();await f.repo.request(f.requester,{...f.selectors,requestId,termsFingerprint:terms.termsFingerprint});const consent=await f.repo.decide(f.reviewer,{documentId:f.document,requestId,decisionId:randomUUID(),result:'approve'});
 const reservations=createDocumentFamilyReservationRepository({pool:f.workers,agencyId:f.agency,current:()=>true}),reservationId=randomUUID(),consumeEventId=randomUUID();await reservations.reserve({documentId:f.document,consentRequestId:requestId,reservationId,termsFingerprint:terms.termsFingerprint});const l=await reservations.lease({reservationId,eventId:randomUUID(),leaseToken:randomUUID(),leaseSeconds:30});await reservations.consume({reservationId,eventId:consumeEventId,leaseToken:l.lastEvent.leaseToken,leaseFence:l.lastEvent.leaseFence});
 const journal=createDocumentFamilyObjectJournal({pool:f.workers,agencyId:f.agency,current:()=>true}),intentId=randomUUID(),object=f.input.evidence.proposal.objects[0];await journal.prepare({intentId,reservationId,consumeEventId,storageKey:object.storageKey});
 const io={remove:0,receipt:0},receipts=new Map();let deleted=false;
 const adapter=Object.freeze({...f.adapter,async inspect(...args){return deleted?null:f.adapter.inspect(...args);},async getRemovalReceipt(s){io.receipt++;return receipts.get(s.intentId)??null;},async removeIfUnchanged(s){io.remove++;assert.deepEqual(s,{intentId,storageKey:object.storageKey,objectVersion:object.objectVersion,contentSha256:object.contentSha256,byteSize:object.byteSize});deleted=true;const receipt={...s,deleted:true,receiptId:'synthetic-'+randomUUID(),deletedAt:'2026-11-18T00:00:00.123Z'};receipts.set(s.intentId,receipt);return{status:'deleted',receipt};}});
 const clock=clockFor(f.agency),config={pool:f.workers,agencyId:f.agency,storageAdapter:adapter,tenantStorageBinding:createSignedTenantStorageBinding({agencyId:f.agency,resourceId:f.resourceId}),clock,current:()=>true,runtimeCurrent:async()=>true,totalTimeoutMs:5000},runner=createDocumentFamilyObjectEffectRunner(config);t.after(()=>{runner.dispose();clock.dispose();});
 const command={intentId,reservationId,consumeEventId,termsFingerprint:terms.termsFingerprint,startEventId:randomUUID(),ambiguousEventId:randomUUID(),receiptEventId:randomUUID(),runtimeLease:runtime(f.agency)};
 return{...f,terms,consent,reservations,journal,io,receipts,adapter,config,runner,command};
}
const read=f=>f.journal.read({intentId:f.command.intentId});const reconcile=(f,runner=f.runner)=>runner.reconcile({intentId:f.command.intentId,receiptEventId:f.command.receiptEventId,runtimeLease:f.command.runtimeLease});
function poolProxy(pool,onQuery){return{async connect(){const db=await pool.connect();return{async query(sql,args){const out=await db.query(sql,args);await onQuery(sql,args,out);return out;},release(discard){db.release(discard);}};}};}
test('Native confirmed claim holds source/time/version fence around one CAS and records its durable receipt',async t=>{
 const f=await setup(t),out=await f.runner.execute(f.command);assert.equal(out.status,'receipt_reported');assert.equal(f.io.remove,1);assert.equal(out.productionEvidence,false);assert.equal(out.metadataErasureAllowed,false);const i=await read(f);assert.equal(i.state,'receipt_observed');assert.equal(i.physicalDeletionVerified,false);assert.equal(i.lastEvent.receipt.deletedAt,'2026-11-18T00:00:00.123000Z');
 assert.equal((await f.runner.execute(f.command)).status,'reconcile_required');assert.equal((await reconcile(f)).status,'receipt_reported');assert.equal(f.io.remove,1);assert.equal((await f.reservations.read({reservationId:f.command.reservationId})).state,'consumed');
});
test('Native concurrent runner instances cannot both dispatch the same intent even with identical command ids',async t=>{
 const f=await setup(t),other=createDocumentFamilyObjectEffectRunner(f.config);t.after(()=>other.dispose());const outcomes=await Promise.all([f.runner.execute(f.command),other.execute(f.command)]);assert.equal(outcomes.filter(x=>x.status==='receipt_reported').length,1);assert.equal(f.io.remove,1);assert.equal((await read(f)).state,'receipt_observed');
});
test('Native real claim COMMIT ACK loss never dispatches and replay/missing receipt cannot authorize another attempt',async t=>{
 const f=await setup(t);let commits=0;const pool=poolProxy(f.workers,sql=>{if(sql==='COMMIT'&&++commits===2)throw Error('synthetic native claim ACK loss');}),runner=createDocumentFamilyObjectEffectRunner({...f.config,pool});t.after(()=>runner.dispose());
 assert.equal((await runner.execute(f.command)).status,'reconcile_required');assert.equal(f.io.remove,0);assert.equal((await read(f)).state,'attempt_started');await f.runner.execute(f.command);assert.equal((await reconcile(f)).reason,'receipt_unavailable');assert.equal(f.io.remove,0);
});
test('Native receipt COMMIT ACK loss recovers by provider receipt and existing journal without another CAS or fact',async t=>{
 const f=await setup(t);let commits=0;const pool=poolProxy(f.workers,sql=>{if(sql==='COMMIT'&&++commits===3)throw Error('synthetic native effect ACK loss');}),runner=createDocumentFamilyObjectEffectRunner({...f.config,pool});t.after(()=>runner.dispose());
 assert.equal((await runner.execute(f.command)).status,'reconcile_required');assert.equal(f.io.remove,1);const before=await read(f);assert.equal(before.state,'receipt_observed');assert.equal((await reconcile(f)).status,'receipt_reported');assert.deepEqual(await read(f),before);assert.equal(f.io.remove,1);
});
test('Native source revoke after confirmed claim but before fence refuses CAS; wrong terms cannot consume prepared intent',async t=>{
 const f=await setup(t);await f.runner.execute({...f.command,termsFingerprint:'f'.repeat(64)});assert.equal((await read(f)).state,'prepared');assert.equal(f.io.remove,0);
 let commits=0;const pool=poolProxy(f.workers,async sql=>{if(sql==='COMMIT'&&++commits===2)await f.repo.revoke(f.requester,{documentId:f.document,requestId:f.consent.id,revocationId:randomUUID()});}),runner=createDocumentFamilyObjectEffectRunner({...f.config,pool});t.after(()=>runner.dispose());
 assert.equal((await runner.execute(f.command)).reason,'pre_effect_refused');assert.equal(f.io.remove,0);assert.equal((await read(f)).state,'attempt_started');
});
test('Native revocation waits while CAS is in flight; receipt-only reconciliation works after revoke',async t=>{
 const f=await setup(t);let enter,release;const entered=new Promise(r=>{enter=r;}),waiting=new Promise(r=>{release=r;});const adapter=Object.freeze({...f.adapter,async removeIfUnchanged(...args){enter();await waiting;return f.adapter.removeIfUnchanged(...args);}}),runner=createDocumentFamilyObjectEffectRunner({...f.config,storageAdapter:adapter});t.after(()=>runner.dispose());
 const pending=runner.execute(f.command);await entered;const revoking=f.repo.revoke(f.requester,{documentId:f.document,requestId:f.consent.id,revocationId:randomUUID()});let blocked=false;
 try{for(let i=0;i<60;i++){const r=await admin.query("SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE '%app_revoke_document_family_consent(%' AND cardinality(pg_blocking_pids(pid))>0");if(r.rowCount){blocked=true;break;}await new Promise(r=>setTimeout(r,10));}assert.equal(blocked,true);}finally{release();}
 assert.equal((await pending).status,'receipt_reported');assert.equal((await revoking).state,'revoked');assert.equal((await reconcile(f)).status,'receipt_reported');assert.equal(f.io.remove,1);
});
test('Native retirement during prior-receipt await prevents a late CAS dispatch',async t=>{
 const f=await setup(t);let active=true;const adapter=Object.freeze({...f.adapter,async getRemovalReceipt(){active=false;return null;}}),runner=createDocumentFamilyObjectEffectRunner({...f.config,storageAdapter:adapter,current:()=>active});t.after(()=>runner.dispose());
 assert.equal((await runner.execute(f.command)).status,'reconcile_required');assert.equal(f.io.remove,0);assert.equal((await read(f)).state,'ambiguous');
});
test('Native timed-out dispatch remains ambiguous when late provider completion arrives; explicit reconcile reads receipt only',async t=>{
 const f=await setup(t);let settle,enter;const entered=new Promise(r=>{enter=r;});const adapter=Object.freeze({...f.adapter,removeIfUnchanged(...args){enter();return new Promise(resolve=>{settle=async()=>resolve(await f.adapter.removeIfUnchanged(...args));});}}),runner=createDocumentFamilyObjectEffectRunner({...f.config,storageAdapter:adapter,totalTimeoutMs:1000});t.after(()=>runner.dispose());
 const pending=runner.execute(f.command);await entered;assert.equal((await pending).status,'reconcile_required');const before=await read(f);assert.equal(before.state,'ambiguous');await settle();await new Promise(r=>setImmediate(r));assert.deepEqual(await read(f),before);assert.equal((await reconcile(f)).status,'receipt_reported');assert.equal(f.io.remove,1);await f.runner.execute(f.command);assert.equal(f.io.remove,1);
});
test('Native changed version, early clock and foreign storage binding do not dispatch',async t=>{
 const f=await setup(t),adapter=Object.freeze({...f.adapter,async inspect(){return{objectVersion:'changed-v2',contentSha256:'a'.repeat(64),byteSize:37};}}),runner=createDocumentFamilyObjectEffectRunner({...f.config,storageAdapter:adapter});t.after(()=>runner.dispose());assert.equal((await runner.execute(f.command)).reason,'pre_effect_refused');assert.equal(f.io.remove,0);
 const other=createSignedTenantStorageBinding({agencyId:randomUUID(),resourceId:f.resourceId});assert.throws(()=>createDocumentFamilyObjectEffectRunner({...f.config,tenantStorageBinding:other}));
 const g=await setup(t),clock=clockFor(g.agency,{observedAt:'2026-01-01T00:00:00.000000Z'}),early=createDocumentFamilyObjectEffectRunner({...g.config,clock});t.after(()=>{early.dispose();clock.dispose();});assert.equal((await early.execute(g.command)).status,'reconcile_required');assert.equal(g.io.remove,0);
});
test('Native new claim/fence RPCs remain worker-only and helper/old journal data confer no portable effect capability',async()=>{
 for(const sig of['app_claim_document_family_object_attempt(uuid,uuid,uuid,uuid,uuid,text)','app_lock_document_family_object_attempt(uuid,uuid,uuid,uuid,uuid)']){
  assert.equal((await admin.query("SELECT has_function_privilege('ocs_document_blob_retention_worker',$1,'EXECUTE')ok",[sig])).rows[0].ok,true);
  for(const role of['ocs_app','ocs_scanner','ocs_backup_retention_guard'])assert.equal((await admin.query('SELECT has_function_privilege($1,$2,\'EXECUTE\')ok',[role,sig])).rows[0].ok,false);
 }
});
