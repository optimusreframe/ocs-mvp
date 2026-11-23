import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, appendFile } from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';import { Pool } from 'pg';
import { fixture, pool, admin } from './staff-shared-view-api-fixture.js';
import { syntheticPdfForm } from './pdf-template-form-fixture.js';
import { createTemplateSourceAssetRepository } from '../documents/template-source-assets.js';
import { createTemplateSourceScanWorker } from '../documents/template-source-scan-worker.js';
import { createLocalPrivateStorageAdapter } from '../documents/private-storage.js';
import { assertOcsTestDatabaseUrl, localScannerDatabaseUrl } from '../db/local-config.js';
const scanner=new Pool({connectionString:assertOcsTestDatabaseUrl(localScannerDatabaseUrl(),'ocs_scanner').href,max:3});after(()=>scanner.end());
const actorId='00000000-0000-4000-8000-000000000018';
async function setup(t){
 const h=await fixture(t,{seedViews:false}),actor=h.actors['admin-a'],draftId=randomUUID();
 await admin.query("INSERT INTO agency_document_template_drafts(id,agency_id,name,document_type,content,created_by,updated_by) VALUES($1,$2,'T2118 Synthetic source','estimate','Synthetic {{claim.number}}',$3,$3)",[draftId,h.agency,actor.id]);
 const root=await mkdtemp(path.join(os.tmpdir(),'ocs-template-source-scan-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const storage=createLocalPrivateStorageAdapter({root}),repository=createTemplateSourceAssetRepository({pool,privateStorageAdapter:storage});
 const {bytes}=await syntheticPdfForm();const asset=await repository.register(actor,{draftId,templateVersion:1,key:randomUUID(),bytes});
 const login=(await scanner.query('SELECT session_user')).rows[0].session_user;
 await admin.query('INSERT INTO document_scan_worker_identities(agency_id,db_role,worker_actor_id) VALUES($1,$2,$3)',[h.agency,login,actorId]);
 async function tx(fn,rolePool=scanner,agency=h.agency){const db=await rolePool.connect();try{await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agency,actorId]);const result=await fn(db);await db.query('COMMIT');return result;}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}}
 const lease=()=>tx(async db=>(await db.query('SELECT * FROM app_lease_template_source_scan($1,$2,30)',[h.agency,asset.id])).rows[0]);
 const finish=(l,outcome='clean',over={})=>tx(async db=>(await db.query('SELECT * FROM app_finish_template_source_scan($1,$2,$3,$4,$5,$6)',[h.agency,asset.id,over.token??l.lease_token,over.version??asset.version,over.sha??asset.sha256,outcome])).rows[0]);
 const rows=async(table)=>(await admin.query('SELECT * FROM '+table+' WHERE agency_id=$1 AND '+(table==='document_template_source_assets'?'id':'asset_id')+'=$2',[h.agency,asset.id])).rows;
 return{h,actor,asset,bytes,root,storage,repository,tx,lease,finish,rows,login};
}
test('source scanner leases exact immutable snapshot and seals one attestation without authorizing rendering',async t=>{
 const f=await setup(t),l=await f.lease();assert.equal(l.asset_id,f.asset.id);assert.equal(l.content_sha256,f.asset.sha256);assert.equal(l.source_version,1);assert.equal(l.attempt,1);
 assert.equal(await f.lease(),undefined);assert.deepEqual(await f.finish(l),{status:'clean',retry_after_seconds:null});
 const a=await f.rows('template_source_scan_attestations');assert.equal(a.length,1);assert.equal(a[0].scanner_login,f.login);assert.equal(a[0].content_sha256,f.asset.sha256);
 assert.equal((await f.finish(l)).status,'lease_lost');assert.equal(await f.lease(),undefined);
 assert.equal((await f.rows('document_template_source_assets'))[0].scan_status,'pending');
 await assert.rejects(f.repository.readInventory(f.actor,{draftId:f.asset.draftId,templateVersion:1,assetId:f.asset.id,sourceTemplateVersion:1,sourceVersion:1,sha256:f.asset.sha256,rendererProfile:f.asset.rendererProfile,inspectorVersion:'acroform-inspector-v1'}),e=>e.code==='SOURCE_ASSET_NOT_CLEAN');
});

test('actual dedicated scanner login has no raw source, job or attestation writes and web role cannot call transitions',async t=>{
 const f=await setup(t),identity=(await scanner.query("SELECT session_user,current_user FROM pg_roles WHERE rolname=current_user AND NOT rolsuper AND NOT rolbypassrls")).rows[0];assert.equal(identity.current_user,'ocs_scanner');assert.match(identity.session_user,/^ocs_scan_test_/);
 for(const table of ['document_template_source_assets','template_source_scan_jobs','template_source_scan_attestations'])for(const verb of ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']){
  const allowed=(await scanner.query('SELECT has_table_privilege(current_user,$1,$2) allowed',[table,verb])).rows[0].allowed;assert.equal(allowed,false,table+' '+verb);
 }
 await assert.rejects(f.tx(db=>db.query('SELECT * FROM app_lease_template_source_scan($1,$2,30)',[f.h.agency,f.asset.id]),pool),e=>e.code==='42501');
});

test('token, source version, digest and tenant fences cannot certify a different source',async t=>{
 const f=await setup(t),l=await f.lease();for(const over of [{token:randomUUID()},{version:2},{sha:'a'.repeat(64)}])assert.equal((await f.finish(l,'clean',over)).status,'lease_lost');
 await assert.rejects(f.tx(db=>db.query('SELECT * FROM app_finish_template_source_scan($1,$2,$3,1,$4,\'clean\')',[f.h.agency,f.asset.id,l.lease_token,f.asset.sha256]),scanner,randomUUID()),e=>e.code==='42501');
 assert.equal((await f.rows('template_source_scan_attestations')).length,0);assert.equal((await f.finish(l)).status,'clean');
});

test('expired lease can be reclaimed once and stale result stays fenced',async t=>{
 const f=await setup(t),old=await f.lease();await admin.query("UPDATE template_source_scan_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE agency_id=$1",[f.h.agency]);
 assert.equal((await f.finish(old)).status,'lease_lost');const next=await f.lease();assert.equal(next.attempt,2);assert.notEqual(next.lease_token,old.lease_token);
 assert.equal((await f.finish(old)).status,'lease_lost');assert.equal((await f.finish(next,'rejected')).status,'rejected');assert.equal((await f.rows('template_source_scan_attestations'))[0].outcome,'rejected');
});

test('unavailable retries are delayed and bounded to five attempts without a clean attestation',async t=>{
 const f=await setup(t);
 for(let n=1;n<=5;n++){
  const l=await f.lease();assert.equal(l.attempt,n);const result=await f.finish(l,'unavailable');assert.equal(result.status,n<5?'unavailable':'failed');
  assert.equal(await f.lease(),undefined);
  if(n<5){assert.equal(result.retry_after_seconds,15*2**(n-1));await admin.query("UPDATE template_source_scan_jobs SET retry_after=clock_timestamp()-interval '1 second' WHERE agency_id=$1",[f.h.agency]);}
 }
 assert.equal((await f.rows('template_source_scan_attestations')).length,0);assert.equal((await f.rows('template_source_scan_jobs'))[0].status,'failed');
});

test('five interrupted leases terminate on the next lease pass rather than becoming an immortal leased job',async t=>{
 const f=await setup(t);for(let n=1;n<=5;n++){assert.equal((await f.lease()).attempt,n);await admin.query("UPDATE template_source_scan_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE agency_id=$1",[f.h.agency]);}
 assert.equal(await f.lease(),undefined);assert.equal((await f.rows('template_source_scan_jobs'))[0].status,'failed');assert.equal(await f.lease(),undefined);
 const audit=await admin.query("SELECT changes FROM audit_events WHERE object_id=$1 AND event_type='agency.document_template_source.scan_failed'",[f.asset.id]);assert.deepEqual(audit.rows,[{changes:{}}]);
});

test('revoked scanner identity or inactive agency cannot finish an already leased source',async t=>{
 for(const mode of ['identity','agency']){
  const f=await setup(t),l=await f.lease();
  if(mode==='identity')await admin.query("UPDATE document_scan_worker_identities SET status='revoked' WHERE agency_id=$1",[f.h.agency]);else await admin.query("UPDATE agencies SET status='suspended' WHERE id=$1",[f.h.agency]);
  await assert.rejects(f.finish(l),e=>e.code==='42501');assert.equal((await f.rows('template_source_scan_attestations')).length,0);
 }
});

test('concurrent scanners lease one asset once and immutable attestation audit is atomic',async t=>{
 const f=await setup(t),leases=await Promise.all([f.lease(),f.lease(),f.lease()]);assert.equal(leases.filter(Boolean).length,1);const l=leases.find(Boolean);
 const before=(await f.rows('template_source_scan_jobs'))[0];
 await assert.rejects(f.tx(async db=>{await db.query('SELECT * FROM app_finish_template_source_scan($1,$2,$3,1,$4,\'clean\')',[f.h.agency,f.asset.id,l.lease_token,f.asset.sha256]);throw Error('Synthetic rollback');}),/Synthetic rollback/);
 assert.deepEqual((await f.rows('template_source_scan_jobs'))[0],before);assert.equal((await f.rows('template_source_scan_attestations')).length,0);
 assert.equal((await f.finish(l)).status,'clean');
 for(const sql of ["UPDATE template_source_scan_attestations SET outcome='rejected' WHERE agency_id=$1",'DELETE FROM template_source_scan_attestations WHERE agency_id=$1'])await assert.rejects(admin.query(sql,[f.h.agency]),e=>e.code==='23514');
 const audit=await admin.query("SELECT changes FROM audit_events WHERE object_id=$1 AND event_type='agency.document_template_source.scan_clean'",[f.asset.id]);assert.deepEqual(audit.rows,[{changes:{}}]);
});

for(const status of ['clean','rejected','unavailable','invalid'])test('source worker integrates real PG and verified storage with synthetic AV '+status,async t=>{
 const f=await setup(t);let calls=0;const worker=createTemplateSourceScanWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,scan:async input=>{calls++;assert.equal(input.expectedSha256,f.asset.sha256);assert.equal(input.expectedSize,f.bytes.length);return{status,reason:'arbitrary private detail must never persist'};}});
 const result=await worker.processOne();assert.equal(result.status,status==='invalid'?'unavailable':status);assert.equal(calls,1);
 const attested=await f.rows('template_source_scan_attestations');assert.equal(attested.length,['clean','rejected'].includes(status)?1:0);
 assert.equal((await f.rows('document_template_source_assets'))[0].scan_status,'pending');
});

test('source worker refuses missing, corrupt or changed bytes even when synthetic scanner says clean',async t=>{
 for(const mode of ['missing','corrupt','during']){
  const f=await setup(t),source=(await f.rows('document_template_source_assets'))[0],file=path.join(f.root,source.storage_key);let calls=0;
  if(mode==='missing')await rm(file);if(mode==='corrupt')await appendFile(file,'Synthetic corruption');
  const worker=createTemplateSourceScanWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,scan:async()=>{calls++;if(mode==='during')await appendFile(file,'Synthetic change during scan');return{status:'clean'};}});
  assert.equal((await worker.processOne()).status,'unavailable');assert.equal(calls,mode==='during'?1:0);assert.equal((await f.rows('template_source_scan_attestations')).length,0);
 }
});

test('source worker interruption leaves only an expiring lease and no attestation',async t=>{
 const f=await setup(t),controller=new AbortController();let calls=0;
 const worker=createTemplateSourceScanWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,scan:async()=>{calls++;controller.abort();return{status:'clean'};}});
 assert.deepEqual(await worker.processOne({signal:controller.signal}),{status:'interrupted'});assert.equal(calls,1);assert.equal((await f.rows('template_source_scan_jobs'))[0].status,'leased');assert.equal((await f.rows('template_source_scan_attestations')).length,0);
 assert.deepEqual(await worker.processOne({signal:controller.signal}),{status:'interrupted'});assert.equal((await f.rows('template_source_scan_jobs'))[0].attempts,1);
});

test('wall-clock lease fence is checked after waiting for a real row lock',async t=>{
 const f=await setup(t),l=await f.lease(),lock=await admin.connect();let pending;
 try{
  await lock.query('BEGIN');await lock.query("UPDATE template_source_scan_jobs SET lease_until=clock_timestamp()+interval '400 milliseconds' WHERE agency_id=$1",[f.h.agency]);
  pending=f.finish(l);let blocked=false;
  for(let n=0;n<100&&!blocked;n++){blocked=Number((await admin.query("SELECT count(*) n FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'SELECT * FROM app_finish_template_source_scan%'")).rows[0].n)>0;if(!blocked)await new Promise(r=>setTimeout(r,10));}
  assert(blocked,'fenced completion must actually wait on the job lock');await new Promise(r=>setTimeout(r,450));
 }finally{await lock.query('COMMIT');lock.release();}
 assert.equal((await pending).status,'lease_lost');assert.equal((await f.rows('template_source_scan_attestations')).length,0);
});

test('scanner identity revocation waits for an in-flight sealed completion and denies the next lease',async t=>{
 const f=await setup(t),l=await f.lease(),db=await scanner.connect();let revoke;
 try{
  await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[f.h.agency,actorId]);
  assert.equal((await db.query('SELECT * FROM app_finish_template_source_scan($1,$2,$3,1,$4,\'clean\')',[f.h.agency,f.asset.id,l.lease_token,f.asset.sha256])).rows[0].status,'clean');
  revoke=admin.query("UPDATE document_scan_worker_identities SET status='revoked' WHERE agency_id=$1",[f.h.agency]);let blocked=false;
  for(let n=0;n<100&&!blocked;n++){blocked=Number((await admin.query("SELECT count(*) n FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'UPDATE document_scan_worker_identities SET status=%'")).rows[0].n)>0;if(!blocked)await new Promise(r=>setTimeout(r,10));}
  assert(blocked,'identity revoke must wait on a verified scanner operation');
 }finally{await db.query('COMMIT');db.release();}
 await revoke;await assert.rejects(f.lease(),e=>e.code==='42501');assert.equal((await f.rows('template_source_scan_attestations')).length,1);
});

test('noncooperative synthetic scanner is bounded by deadline and cannot publish a late clean result',async t=>{
 const f=await setup(t);let late,scanSignal;const worker=createTemplateSourceScanWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,scanTimeoutMs:100,scan:input=>{scanSignal=input.signal;return new Promise(resolve=>late=resolve);}});
 assert.equal((await worker.processOne()).status,'unavailable');assert.equal(scanSignal.aborted,true);late({status:'clean'});await new Promise(resolve=>setImmediate(resolve));
 assert.equal((await f.rows('template_source_scan_attestations')).length,0);assert.equal((await f.rows('template_source_scan_jobs'))[0].status,'queued');
});

test('noncooperative synthetic scanner shutdown does not wait for its unresolved callback',async t=>{
 const f=await setup(t),controller=new AbortController();let start;const started=new Promise(resolve=>start=resolve);
 const worker=createTemplateSourceScanWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,scan:()=>{start();return new Promise(()=>{});}});
 const running=worker.processOne({signal:controller.signal});await started;controller.abort();assert.deepEqual(await running,{status:'interrupted'});assert.equal((await f.rows('template_source_scan_attestations')).length,0);
});
