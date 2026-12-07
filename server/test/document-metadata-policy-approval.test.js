import './document-family-utc-parity-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture,admin,pool} from './staff-shared-view-api-fixture.js';
import {nativeFixture} from './document-family-disposition-fixture.js';
import {createDocumentFamilyDispositionRepository} from '../documents/document-family-disposition-record.js';
import {createDocumentFamilyAuthorizationTerms,createDocumentFamilyConsentRequest,decideDocumentFamilyConsent} from '../documents/document-family-authorization-model.js';
async function setup(t){const h=await fixture(t,{seedViews:false}),reviewer={...h.actors['admin-a'],id:randomUUID(),membershipId:randomUUID()};await admin.query('INSERT INTO auth_principals(id)VALUES($1)',[reviewer.id]);await admin.query("INSERT INTO memberships(id,agency_id,user_id,role,status)VALUES($1,$2,$3,'agency_admin','active')",[reviewer.membershipId,h.agency,reviewer.id]);return{h,reviewer}}
async function draft(h,dataClass='document_metadata',fields={}){const c=await h.request('POST','/v1/agency/retention-policy-drafts',{who:'admin-a',headers:{'idempotency-key':randomUUID()},payload:Object.fromEntries(Object.entries({dataClass,retentionDays:90,legalBasis:'T2226 synthetic review policy only',...fields}).filter(([,v])=>v!==null))});assert.equal(c.r.statusCode,201,c.r.body);return c.body}
async function approve(h,reviewer,d,{key=randomUUID(),version=d.version,payload={}}={}){h.setActor(reviewer);return h.app.inject({method:'POST',url:'/v1/agency/retention-policy-drafts/'+d.id+'/approve',headers:{'idempotency-key':key,'if-match':'"'+version+'"'},payload})}
async function raw(h,actor,fn,isolation='READ COMMITTED'){const db=await pool.connect();try{await db.query('BEGIN ISOLATION LEVEL '+isolation);await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[h.agency,actor.id]);return await fn(db)}finally{await db.query('ROLLBACK');db.release()}}
const rows=async h=>(await admin.query('SELECT * FROM agency_retention_policy_approvals WHERE agency_id=$1 ORDER BY id',[h.agency])).rows;
const audits=async h=>(await admin.query("SELECT * FROM audit_events WHERE agency_id=$1 AND event_type='agency.retention_policy.approved' ORDER BY id",[h.agency])).rows;

test('native metadata snapshot and one minimal audit survive exact HTTP replay without authorizing deletion',async t=>{
 const{h,reviewer}=await setup(t),d=await draft(h),key=randomUUID(),first=await approve(h,reviewer,d,{key});assert.equal(first.statusCode,201,first.body);const a=first.json();assert.equal(a.dataClass,'document_metadata');assert.equal(a.draftId,d.id);assert.equal(a.policyVersion,1);assert.equal(a.retentionDays,90);assert.equal(a.approvedBy,reviewer.id);assert.equal(a.isCurrent,true);assert.equal(first.headers['cache-control'],'private, no-store');assert.equal(first.headers.etag,'"1"');assert.deepEqual((await approve(h,reviewer,d,{key})).json(),a);assert.equal((await rows(h)).length,1);const events=await audits(h);assert.equal(events.length,1);assert.deepEqual(events[0].changes,{});assert.equal(events[0].object_id,a.id);assert.equal(events[0].actor_id,reviewer.id);assert.ok(!Object.hasOwn(a,'executionAllowed'));
 const read=await h.get('/v1/agency/retention-policy-drafts/'+d.id+'/approval','admin-a');assert.equal(read.r.statusCode,200);assert.deepEqual(read.body.approval,a);
 const preview=await h.get('/v1/agency/retention-policy-drafts/'+d.id+'/preview','admin-a');assert.equal(preview.body.deletionEnabled,false);assert.equal(preview.body.previewOnly,true);
});

test('version amendment makes old approval explicitly stale, replay retains historical snapshot, new exact version can be approved',async t=>{
 const{h,reviewer}=await setup(t),d=await draft(h),key=randomUUID(),old=(await approve(h,reviewer,d,{key})).json();const edit=await h.request('PATCH','/v1/agency/retention-policy-drafts/'+d.id,{who:'admin-a',headers:{'idempotency-key':randomUUID(),'if-match':'"1"'},payload:{retentionDays:91}});assert.equal(edit.r.statusCode,200,edit.r.body);const read=await h.get('/v1/agency/retention-policy-drafts/'+d.id+'/approval','admin-a');assert.equal(read.body.approval.isCurrent,false);const replay=await approve(h,reviewer,d,{key});assert.equal(replay.statusCode,201,replay.body);assert.deepEqual(replay.json(),{...old,isCurrent:false});assert.equal((await approve(h,reviewer,d)).statusCode,412);assert.equal((await approve(h,reviewer,edit.body)).statusCode,201);assert.equal((await rows(h)).length,2);assert.equal((await audits(h)).length,2);
});

test('self, last editor, staff and revoked principals cannot approve',async t=>{
 const{h,reviewer}=await setup(t),d=await draft(h);assert.equal((await approve(h,h.actors['admin-a'],d)).statusCode,403);assert.equal((await approve(h,h.actors['assistant-a'],d)).statusCode,403);
 h.setActor(reviewer);const edit=await h.app.inject({method:'PATCH',url:'/v1/agency/retention-policy-drafts/'+d.id,headers:{'idempotency-key':randomUUID(),'if-match':'"1"'},payload:{retentionDays:92}});assert.equal(edit.statusCode,200,edit.body);assert.equal((await approve(h,reviewer,edit.json())).statusCode,403);
 await admin.query("UPDATE auth_principals SET status='revoked' WHERE id=$1",[reviewer.id]);assert.equal((await approve(h,reviewer,edit.json())).statusCode,401);assert.equal((await rows(h)).length,0);
});

test('incomplete policies, unrelated classes, extra body and mismatched keys fail without approval rows',async t=>{
 const{h,reviewer}=await setup(t),empty=await draft(h,'document_metadata',{retentionDays:null,legalBasis:null});assert.equal((await approve(h,reviewer,empty)).statusCode,422);const other=await draft(h,'claim_export_job');assert.equal((await approve(h,reviewer,other)).statusCode,422);const complete=await h.request('PATCH','/v1/agency/retention-policy-drafts/'+empty.id,{who:'admin-a',headers:{'idempotency-key':randomUUID(),'if-match':'"1"'},payload:{retentionDays:30,legalBasis:'T2226 synthetic explicit'}});assert.equal(complete.r.statusCode,200);assert.equal((await approve(h,reviewer,complete.body,{payload:{executionAllowed:true}})).statusCode,400);assert.equal((await rows(h)).length,0);
 const key=randomUUID(),first=await approve(h,reviewer,complete.body,{key});assert.equal(first.statusCode,201,first.body);assert.equal((await approve(h,reviewer,complete.body,{key,version:1})).statusCode,409);assert.equal((await rows(h)).length,1);
});

test('foreign and absent draft remain indistinguishable, including direct SQL tenant admission',async t=>{
 const a=await setup(t),b=await setup(t),d=await draft(a.h),unknown={...d,id:randomUUID()};const foreign=await approve(b.h,b.reviewer,d),absent=await approve(b.h,b.reviewer,unknown);assert.equal(foreign.statusCode,404);assert.equal(absent.statusCode,404);assert.equal(foreign.json().error,absent.json().error);assert.equal((await rows(a.h)).length,0);
 await raw(b.h,b.reviewer,async db=>{const r=(await db.query('SELECT * FROM app_approve_document_retention_policy($1,$2,1,$3)',[a.h.agency,d.id,randomUUID()])).rows[0];assert.equal(r.outcome,'invalid')});
});

test('concurrent exact keys converge once; a different key for the same version conflicts',async t=>{
 const{h,reviewer}=await setup(t),d=await draft(h),key=randomUUID();const both=await Promise.all([approve(h,reviewer,d,{key}),approve(h,reviewer,d,{key})]);assert.ok(both.every(r=>r.statusCode===201),both.map(r=>r.body).join('\n'));assert.deepEqual(both[0].json(),both[1].json());assert.equal((await approve(h,reviewer,d)).statusCode,409);assert.equal((await rows(h)).length,1);assert.equal((await audits(h)).length,1);
});

test('legacy blob facade stays blob-only and complete blob HTTP responses remain compatible',async t=>{
 const{h,reviewer}=await setup(t),metadata=await draft(h),blob=await draft(h,'document_blob');await raw(h,reviewer,async db=>{const r=(await db.query('SELECT * FROM app_approve_document_blob_retention_policy($1,$2,1,$3)',[h.agency,metadata.id,randomUUID()])).rows[0];assert.equal(r.outcome,'incomplete')});const approved=await approve(h,reviewer,blob);assert.equal(approved.statusCode,201,approved.body);assert.equal(approved.json().dataClass,'document_blob');assert.equal((await audits(h)).length,1);
});

test('active metadata holds do not block governance approval or become deletion permission',async t=>{
 const{h,reviewer}=await setup(t),d=await draft(h);const held=await h.request('POST','/v1/agency/retention-holds',{who:'admin-a',headers:{'idempotency-key':randomUUID()},payload:{dataClass:'document_metadata',reference:'T2226 synthetic hold'}});assert.equal(held.r.statusCode,201,held.r.body);assert.equal((await approve(h,reviewer,d)).statusCode,201);const preview=await h.get('/v1/agency/retention-policy-drafts/'+d.id+'/preview','admin-a');assert.equal(preview.body.activeHoldCount,1);assert.equal(preview.body.deletionEnabled,false);
});

test('database admission locks the current reviewer through commit and revocation waits',async t=>{
 const{h,reviewer}=await setup(t),d=await draft(h),db=await pool.connect();let revoking;
 try{await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[h.agency,reviewer.id]);const approval=(await db.query('SELECT * FROM app_approve_document_retention_policy($1,$2,1,$3)',[h.agency,d.id,randomUUID()])).rows[0];assert.equal(approval.outcome,'approved');revoking=admin.query("UPDATE memberships SET status='suspended' WHERE id=$1",[reviewer.membershipId]);let waiting=false;for(let n=0;n<100&&!waiting;n++){waiting=(await admin.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'UPDATE memberships SET status=%') waiting")).rows[0].waiting;if(!waiting)await new Promise(r=>setTimeout(r,10))}assert.equal(waiting,true);await db.query('COMMIT');await revoking;assert.equal((await approve(h,reviewer,d)).statusCode,401)}finally{await db.query('ROLLBACK');db.release();if(revoking)await revoking}
});

test('snapshots remain immutable and RLS/privilege/search-path boundaries exclude direct App writes and workers',async t=>{
 const{h,reviewer}=await setup(t),d=await draft(h);assert.equal((await approve(h,reviewer,d)).statusCode,201);await assert.rejects(admin.query('UPDATE agency_retention_policy_approvals SET retention_days=1 WHERE agency_id=$1',[h.agency]),e=>e.code==='55000');await assert.rejects(admin.query('DELETE FROM agency_retention_policy_approvals WHERE agency_id=$1',[h.agency]),e=>e.code==='55000');
 for(const role of ['ocs_app','ocs_scanner','ocs_document_blob_retention_worker','ocs_backup_retention_guard'])for(const privilege of ['INSERT','UPDATE','DELETE','TRUNCATE'])assert.equal((await admin.query("SELECT has_table_privilege($1,'agency_retention_policy_approvals',$2) ok",[role,privilege])).rows[0].ok,false);
 const helper='app_approve_document_retention_policy_for_class(uuid,uuid,integer,uuid,text)',facade='app_approve_document_retention_policy(uuid,uuid,integer,uuid)';for(const role of ['ocs_app','ocs_scanner','ocs_document_blob_retention_worker','ocs_backup_retention_guard'])assert.equal((await admin.query('SELECT has_function_privilege($1,$2,\'EXECUTE\') ok',[role,helper])).rows[0].ok,false);for(const role of ['ocs_scanner','ocs_document_blob_retention_worker','ocs_backup_retention_guard'])assert.equal((await admin.query('SELECT has_function_privilege($1,$2,\'EXECUTE\') ok',[role,facade])).rows[0].ok,false);
 const f=(await admin.query("SELECT pg_get_userbyid(proowner) owner,prosecdef,proconfig FROM pg_proc WHERE oid=$1::regprocedure",[facade])).rows[0];assert.equal(f.owner,'ocs_admin');assert.equal(f.prosecdef,true);assert.ok(f.proconfig.includes('search_path=pg_catalog, public'));
 await raw(h,reviewer,async db=>{assert.equal((await db.query('SELECT count(*)::int n FROM agency_retention_policy_approvals')).rows[0].n,1)});
 await raw(h,reviewer,async db=>{assert.equal((await db.query('SELECT outcome FROM app_approve_document_retention_policy($1,$2,1,$3)',[h.agency,d.id,randomUUID()])).rows[0].outcome,'invalid')},'REPEATABLE READ');
});

test('actual stored metadata approval and genuine archive fact feed the pure consent terms, all execution authority stays false',async t=>{
 const f=await nativeFixture(t,{genuineArchive:true}),d=await draft(f.h),approved=await approve(f.h,f.reviewer,d);assert.equal(approved.statusCode,201,approved.body);const a=approved.json(),repo=createDocumentFamilyDispositionRepository({pool:f.workers,agencyId:f.agency}),p=await repo.preview({documentId:f.document,evidenceId:f.input.evidence.id,reviewId:f.input.review.id}),record=await repo.save({planId:randomUUID(),plan:p});const b=f.input.inventory.inventory.policy;
 const c={dispositionInput:f.input,planRecord:record,blobPolicy:{...b,agencyId:f.agency,dataClass:'document_blob',current:true},metadataPolicy:{agencyId:f.agency,draftId:a.draftId,approvalId:a.id,dataClass:a.dataClass,policyVersion:a.policyVersion,retentionDays:a.retentionDays,hasLegalBasis:!!a.legalBasis,approved:true,current:a.isCurrent},intent:{planId:record.id,planFingerprint:p.planFingerprint,terminalKind:'archive_transition',terminalFactId:f.input.inventory.inventory.archiveEvidence.latestFact.id,blobPolicyApprovalId:b.approvalId,metadataPolicyApprovalId:a.id,disposition:'preserve_existing_lineage'}};
 const terms=createDocumentFamilyAuthorizationTerms(c),actor=v=>({actorId:v.id,membershipId:v.membershipId,agencyId:f.agency,role:'agency_admin',principalActive:true,membershipActive:true}),now=new Date(Date.parse(record.recordedAt)+1).toISOString(),request=createDocumentFamilyConsentRequest({requestId:randomUUID(),termsContext:c,termsFingerprint:terms.termsFingerprint,existingRequest:null,actor:actor(f.requester),requestedAt:now}),consent=decideDocumentFamilyConsent({request,termsContext:c,requester:actor(f.requester),actor:actor(f.reviewer),decisionId:randomUUID(),result:'approve',decidedAt:now});assert.equal(consent.state,'consented_for_persistence');assert.equal(consent.durableAuthorization,false);assert.equal(consent.executionAllowed,false);assert.equal(consent.metadataErasureAllowed,false);assert.deepEqual(f.io,{inspect:0,remove:0,receipt:0});
});

test('different concurrent idempotency scopes serialize on the draft and produce one approval and audit',async t=>{
 const{h,reviewer}=await setup(t),d=await draft(h);const outcomes=await Promise.all([approve(h,reviewer,d),approve(h,reviewer,d)]);assert.deepEqual(outcomes.map(r=>r.statusCode).sort(),[201,409]);assert.equal((await rows(h)).length,1);assert.equal((await audits(h)).length,1);
 assert.equal((await admin.query("SELECT ocs_audit_changes_are_safe('agency.retention_policy.approved',$1::jsonb) ok",[JSON.stringify({retentionDays:90})])).rows[0].ok,false);
});
