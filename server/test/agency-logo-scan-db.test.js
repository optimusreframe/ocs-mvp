import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID,createHash } from 'node:crypto';
import {execFileSync} from 'node:child_process';
import { mkdtemp, rm, appendFile,writeFile } from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';import { Pool } from 'pg';
import { fixture, pool, admin } from './staff-shared-view-api-fixture.js';
import { syntheticAgencyLogoPng } from './agency-logo-fixture.js';
import { prepareAgencyLogoPng } from '../branding/logo-image.js';
import { createAgencyLogoAssetRepository } from '../branding/logo-assets.js';
import { createAgencyLogoScanWorker } from '../branding/logo-scan-worker.js';
import { createLocalPrivateStorageAdapter } from '../documents/private-storage.js';
import { assertOcsTestDatabaseUrl, localScannerDatabaseUrl } from '../db/local-config.js';
const scanner=new Pool({connectionString:assertOcsTestDatabaseUrl(localScannerDatabaseUrl(),'ocs_scanner').href,max:3});after(()=>scanner.end());
let scannerVersion=null;try{scannerVersion=execFileSync(process.env.CLAMSCAN_BIN??'clamscan',['--version'],{encoding:'utf8'}).trim();}catch{}
const actorId='00000000-0000-4000-8000-000000000018';
async function setup(t){
 const h=await fixture(t,{seedViews:false}),actor=h.actors['admin-a'];
 const root=await mkdtemp(path.join(os.tmpdir(),'ocs-agency-logo-scan-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const storage=createLocalPrivateStorageAdapter({root}),repository=createAgencyLogoAssetRepository({pool,privateStorageAdapter:storage});
 const original=syntheticAgencyLogoPng(),bytes=prepareAgencyLogoPng(original).bytes;
 const asset=await repository.register(actor,{settingsVersion:1,key:randomUUID(),bytes:original});
 const login=(await scanner.query('SELECT session_user')).rows[0].session_user;
 await admin.query('INSERT INTO document_scan_worker_identities(agency_id,db_role,worker_actor_id) VALUES($1,$2,$3)',[h.agency,login,actorId]);
 async function tx(fn,rolePool=scanner,agency=h.agency){const db=await rolePool.connect();try{await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agency,actorId]);const result=await fn(db);await db.query('COMMIT');return result;}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}}
 const lease=()=>tx(async db=>(await db.query('SELECT * FROM app_lease_agency_logo_scan($1,$2,30)',[h.agency,asset.id])).rows[0]);
 const finish=(l,outcome='clean',over={})=>tx(async db=>(await db.query('SELECT * FROM app_finish_agency_logo_scan($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[h.agency,asset.id,over.token??l.lease_token,over.version??asset.version,over.sha??asset.sha256,over.bytes??asset.byteSize,over.profile??asset.profile,over.width??asset.width,over.height??asset.height,outcome])).rows[0]);
 const rows=async(table)=>(await admin.query('SELECT * FROM '+table+' WHERE agency_id=$1 AND '+(table==='agency_logo_assets'?'id':'asset_id')+'=$2',[h.agency,asset.id])).rows;
 return{h,actor,asset,bytes,root,storage,repository,tx,lease,finish,rows,login};
}
test('logo scanner leases exact immutable snapshot and seals one attestation without authorizing publication',async t=>{
 const f=await setup(t),l=await f.lease();assert.equal(l.asset_id,f.asset.id);assert.equal(l.content_sha256,f.asset.sha256);assert.equal(l.asset_version,1);assert.equal(l.attempt,1);
 assert.equal(await f.lease(),undefined);assert.deepEqual(await f.finish(l),{status:'clean',retry_after_seconds:null});
 const a=await f.rows('agency_logo_scan_attestations');assert.equal(a.length,1);assert.equal(a[0].scanner_login,f.login);assert.equal(a[0].content_sha256,f.asset.sha256);
 assert.equal((await f.finish(l)).status,'lease_lost');assert.equal(await f.lease(),undefined);
 assert.equal((await f.rows('agency_logo_assets'))[0].scan_status,'pending');
 const lifecycle=await f.repository.readScanLifecycle(f.actor,{assetId:f.asset.id,assetVersion:f.asset.version,sha256:f.asset.sha256});assert.equal(lifecycle.reviewEligible,true);assert.equal(lifecycle.publicationAllowed,false);assert.equal(lifecycle.scan.state,'clean');
});

test('actual dedicated scanner login has no raw logo, job or attestation writes and web role cannot call transitions',async t=>{
 const f=await setup(t),identity=(await scanner.query("SELECT session_user,current_user FROM pg_roles WHERE rolname=current_user AND NOT rolsuper AND NOT rolbypassrls")).rows[0];assert.equal(identity.current_user,'ocs_scanner');assert.match(identity.session_user,/^ocs_scan_test_/);
 for(const table of ['agency_logo_assets','agency_logo_scan_jobs','agency_logo_scan_attestations'])for(const verb of ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']){
  const allowed=(await scanner.query('SELECT has_table_privilege(current_user,$1,$2) allowed',[table,verb])).rows[0].allowed;assert.equal(allowed,false,table+' '+verb);
 }
 await assert.rejects(f.tx(db=>db.query('SELECT * FROM app_lease_agency_logo_scan($1,$2,30)',[f.h.agency,f.asset.id]),pool),e=>e.code==='42501');
});

test('token, asset version, digest, byte size, dimensions and tenant fences cannot certify a different logo',async t=>{
 const f=await setup(t),l=await f.lease();for(const over of [{token:randomUUID()},{version:2},{sha:'a'.repeat(64)},{bytes:1},{width:3},{height:3}])assert.equal((await f.finish(l,'clean',over)).status,'lease_lost');
 await assert.rejects(f.tx(db=>db.query('SELECT * FROM app_finish_agency_logo_scan($1,$2,$3,1,$4,$5,$6,$7,$8,\'clean\')',[f.h.agency,f.asset.id,l.lease_token,f.asset.sha256,f.asset.byteSize,f.asset.profile,f.asset.width,f.asset.height]),scanner,randomUUID()),e=>e.code==='42501');
 assert.equal((await f.rows('agency_logo_scan_attestations')).length,0);assert.equal((await f.finish(l)).status,'clean');
});

test('expired lease can be reclaimed once and stale result stays fenced',async t=>{
 const f=await setup(t),old=await f.lease();await admin.query("UPDATE agency_logo_scan_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE agency_id=$1",[f.h.agency]);
 assert.equal((await f.finish(old)).status,'lease_lost');const next=await f.lease();assert.equal(next.attempt,2);assert.notEqual(next.lease_token,old.lease_token);
 assert.equal((await f.finish(old)).status,'lease_lost');assert.equal((await f.finish(next,'rejected')).status,'rejected');assert.equal((await f.rows('agency_logo_scan_attestations'))[0].outcome,'rejected');
});

test('unavailable retries are delayed and bounded to five attempts without a clean attestation',async t=>{
 const f=await setup(t);
 for(let n=1;n<=5;n++){
  const l=await f.lease();assert.equal(l.attempt,n);const result=await f.finish(l,'unavailable');assert.equal(result.status,n<5?'unavailable':'failed');
  assert.equal(await f.lease(),undefined);
  if(n<5){assert.equal(result.retry_after_seconds,15*2**(n-1));await admin.query("UPDATE agency_logo_scan_jobs SET retry_after=clock_timestamp()-interval '1 second' WHERE agency_id=$1",[f.h.agency]);}
 }
 assert.equal((await f.rows('agency_logo_scan_attestations')).length,0);assert.equal((await f.rows('agency_logo_scan_jobs'))[0].status,'failed');
});

test('five interrupted leases terminate on the next lease pass rather than becoming an immortal leased job',async t=>{
 const f=await setup(t);for(let n=1;n<=5;n++){assert.equal((await f.lease()).attempt,n);await admin.query("UPDATE agency_logo_scan_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE agency_id=$1",[f.h.agency]);}
 assert.equal(await f.lease(),undefined);assert.equal((await f.rows('agency_logo_scan_jobs'))[0].status,'failed');assert.equal(await f.lease(),undefined);
 const audit=await admin.query("SELECT changes FROM audit_events WHERE object_id=$1 AND event_type='agency.logo.scan_failed'",[f.asset.id]);assert.deepEqual(audit.rows,[{changes:{}}]);
});

test('revoked scanner identity or inactive agency cannot finish an already leased logo',async t=>{
 for(const mode of ['identity','agency']){
  const f=await setup(t),l=await f.lease();
  if(mode==='identity')await admin.query("UPDATE document_scan_worker_identities SET status='revoked' WHERE agency_id=$1",[f.h.agency]);else await admin.query("UPDATE agencies SET status='suspended' WHERE id=$1",[f.h.agency]);
  await assert.rejects(f.finish(l),e=>e.code==='42501');assert.equal((await f.rows('agency_logo_scan_attestations')).length,0);
 }
});

test('concurrent scanners lease one asset once and immutable attestation audit is atomic',async t=>{
 const f=await setup(t),leases=await Promise.all([f.lease(),f.lease(),f.lease()]);assert.equal(leases.filter(Boolean).length,1);const l=leases.find(Boolean);
 const before=(await f.rows('agency_logo_scan_jobs'))[0];
 await assert.rejects(f.tx(async db=>{await db.query('SELECT * FROM app_finish_agency_logo_scan($1,$2,$3,1,$4,$5,$6,$7,$8,\'clean\')',[f.h.agency,f.asset.id,l.lease_token,f.asset.sha256,f.asset.byteSize,f.asset.profile,f.asset.width,f.asset.height]);throw Error('Synthetic rollback');}),/Synthetic rollback/);
 assert.deepEqual((await f.rows('agency_logo_scan_jobs'))[0],before);assert.equal((await f.rows('agency_logo_scan_attestations')).length,0);
 assert.equal((await f.finish(l)).status,'clean');
 for(const sql of ["UPDATE agency_logo_scan_attestations SET outcome='rejected' WHERE agency_id=$1",'DELETE FROM agency_logo_scan_attestations WHERE agency_id=$1'])await assert.rejects(admin.query(sql,[f.h.agency]),e=>e.code==='23514');
 const audit=await admin.query("SELECT changes FROM audit_events WHERE object_id=$1 AND event_type='agency.logo.scan_clean'",[f.asset.id]);assert.deepEqual(audit.rows,[{changes:{}}]);
});

for(const status of ['clean','rejected','unavailable','invalid'])test('logo worker integrates real PG and verified storage with synthetic AV '+status,async t=>{
 const f=await setup(t);let calls=0;const worker=createAgencyLogoScanWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,scan:async input=>{calls++;assert.equal(input.expectedSha256,f.asset.sha256);assert.equal(input.expectedSize,f.bytes.length);return{status,reason:'arbitrary private detail must never persist'};}});
 const result=await worker.processOne();assert.equal(result.status,status==='invalid'?'unavailable':status);assert.equal(calls,1);
 const attested=await f.rows('agency_logo_scan_attestations');assert.equal(attested.length,['clean','rejected'].includes(status)?1:0);
 assert.equal((await f.rows('agency_logo_assets'))[0].scan_status,'pending');
});

test('logo worker refuses missing, corrupt or changed bytes even when synthetic scanner says clean',async t=>{
 for(const mode of ['missing','corrupt','during']){
  const f=await setup(t),source=(await f.rows('agency_logo_assets'))[0],file=path.join(f.root,source.storage_key);let calls=0;
  if(mode==='missing')await rm(file);if(mode==='corrupt')await appendFile(file,'Synthetic corruption');
  const worker=createAgencyLogoScanWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,scan:async()=>{calls++;if(mode==='during')await appendFile(file,'Synthetic change during scan');return{status:'clean'};}});
  assert.equal((await worker.processOne()).status,'unavailable');assert.equal(calls,mode==='during'?1:0);assert.equal((await f.rows('agency_logo_scan_attestations')).length,0);
 }
});

test('logo worker interruption leaves only an expiring lease and no attestation',async t=>{
 const f=await setup(t),controller=new AbortController();let calls=0;
 const worker=createAgencyLogoScanWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,scan:async()=>{calls++;controller.abort();return{status:'clean'};}});
 assert.deepEqual(await worker.processOne({signal:controller.signal}),{status:'interrupted'});assert.equal(calls,1);assert.equal((await f.rows('agency_logo_scan_jobs'))[0].status,'leased');assert.equal((await f.rows('agency_logo_scan_attestations')).length,0);
 assert.deepEqual(await worker.processOne({signal:controller.signal}),{status:'interrupted'});assert.equal((await f.rows('agency_logo_scan_jobs'))[0].attempts,1);
});

test('wall-clock lease fence is checked after waiting for a real row lock',async t=>{
 const f=await setup(t),l=await f.lease(),lock=await admin.connect();let pending;
 try{
  await lock.query('BEGIN');await lock.query("UPDATE agency_logo_scan_jobs SET lease_until=clock_timestamp()+interval '400 milliseconds' WHERE agency_id=$1",[f.h.agency]);
  pending=f.finish(l);let blocked=false;
  for(let n=0;n<100&&!blocked;n++){blocked=Number((await admin.query("SELECT count(*) n FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'SELECT * FROM app_finish_agency_logo_scan%'")).rows[0].n)>0;if(!blocked)await new Promise(r=>setTimeout(r,10));}
  assert(blocked,'fenced completion must actually wait on the job lock');await new Promise(r=>setTimeout(r,450));
 }finally{await lock.query('COMMIT');lock.release();}
 assert.equal((await pending).status,'lease_lost');assert.equal((await f.rows('agency_logo_scan_attestations')).length,0);
});

test('scanner identity revocation waits for an in-flight sealed completion and denies the next lease',async t=>{
 const f=await setup(t),l=await f.lease(),db=await scanner.connect();let revoke;
 try{
  await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[f.h.agency,actorId]);
  assert.equal((await db.query('SELECT * FROM app_finish_agency_logo_scan($1,$2,$3,1,$4,$5,$6,$7,$8,\'clean\')',[f.h.agency,f.asset.id,l.lease_token,f.asset.sha256,f.asset.byteSize,f.asset.profile,f.asset.width,f.asset.height])).rows[0].status,'clean');
  revoke=admin.query("UPDATE document_scan_worker_identities SET status='revoked' WHERE agency_id=$1",[f.h.agency]);let blocked=false;
  for(let n=0;n<100&&!blocked;n++){blocked=Number((await admin.query("SELECT count(*) n FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'UPDATE document_scan_worker_identities SET status=%'")).rows[0].n)>0;if(!blocked)await new Promise(r=>setTimeout(r,10));}
  assert(blocked,'identity revoke must wait on a verified scanner operation');
 }finally{await db.query('COMMIT');db.release();}
 await revoke;await assert.rejects(f.lease(),e=>e.code==='42501');assert.equal((await f.rows('agency_logo_scan_attestations')).length,1);
});

test('noncooperative synthetic scanner is bounded by deadline and cannot publish a late clean result',async t=>{
 const f=await setup(t);let late,scanSignal;const worker=createAgencyLogoScanWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,scanTimeoutMs:100,scan:input=>{scanSignal=input.signal;return new Promise(resolve=>late=resolve);}});
 assert.equal((await worker.processOne()).status,'unavailable');assert.equal(scanSignal.aborted,true);late({status:'clean'});await new Promise(resolve=>setImmediate(resolve));
 assert.equal((await f.rows('agency_logo_scan_attestations')).length,0);assert.equal((await f.rows('agency_logo_scan_jobs'))[0].status,'queued');
});

test('noncooperative synthetic scanner shutdown does not wait for its unresolved callback',async t=>{
 const f=await setup(t),controller=new AbortController();let start;const started=new Promise(resolve=>start=resolve);
 const worker=createAgencyLogoScanWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,scan:()=>{start();return new Promise(()=>{});}});
 const running=worker.processOne({signal:controller.signal});await started;controller.abort();assert.deepEqual(await running,{status:'interrupted'});assert.equal((await f.rows('agency_logo_scan_attestations')).length,0);
});
test('Admin lifecycle reads current reference and keeps queued/leased/rejected/inconsistent states nonpublic',async t=>{
 const f=await setup(t),ref={assetId:f.asset.id,assetVersion:f.asset.version,sha256:f.asset.sha256};let view=await f.repository.readScanLifecycle(f.actor,ref);assert.equal(view.scan.state,'queued');assert.equal(view.reviewEligible,false);assert.equal(view.publicationAllowed,false);assert.equal(view.metadataOnly,true);assert.equal(JSON.stringify(view).includes('lease_token'),false);assert.equal(JSON.stringify(view).includes('storage'),false);
 await assert.rejects(f.repository.readScanLifecycle(f.actor,{...ref,assetVersion:2}),e=>e.code==='LOGO_ASSET_STALE');await assert.rejects(f.repository.readScanLifecycle(f.actor,{...ref,assetId:randomUUID()}),e=>e.code==='LOGO_ASSET_NOT_FOUND');await assert.rejects(f.repository.readScanLifecycle(f.actor,{...ref,agencyId:randomUUID()}),e=>e.code==='LOGO_ASSET_INPUT');
 const l=await f.lease();view=await f.repository.readScanLifecycle(f.actor,ref);assert.equal(view.scan.state,'leased');assert.equal(view.scan.leaseExpired,false);await f.finish(l,'rejected');view=await f.repository.readScanLifecycle(f.actor,ref);assert.equal(view.scan.state,'rejected');assert.equal(view.reviewEligible,false);
 const g=await setup(t),gref={assetId:g.asset.id,assetVersion:g.asset.version,sha256:g.asset.sha256};await admin.query("UPDATE agency_logo_scan_jobs SET status='clean' WHERE agency_id=$1",[g.h.agency]);view=await g.repository.readScanLifecycle(g.actor,gref);assert.equal(view.scan.state,'inconsistent');assert.equal(view.reviewEligible,false);assert.equal(view.publicationAllowed,false);await admin.query("UPDATE memberships SET status='suspended' WHERE id=$1",[g.actor.membershipId]);await assert.rejects(g.repository.readScanLifecycle(g.actor,gref),e=>e.code==='LOGO_ASSET_DENIED');
});
test('worker independently rejects forged canonical profile metadata before a synthetic clean AV callback',async t=>{
 for(const mode of ['ancillary','svg','dimensions']){
  const f=await setup(t),id=randomUUID(),bytes=mode==='ancillary'?syntheticAgencyLogoPng():mode==='svg'?Buffer.from('<svg>synthetic</svg>'):f.bytes,sha=createHash('sha256').update(bytes).digest('hex'),key=`${f.h.agency}/branding/logos/${id}/${sha}.quarantine`;
  await f.storage.write({storageKey:key,bytes});const db=await pool.connect();try{await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[f.h.agency,f.actor.id]);await db.query(`INSERT INTO agency_logo_assets(agency_id,id,asset_version,expected_settings_version,content_sha256,byte_size,width,height,media_type,image_profile,storage_key,created_by,created_by_membership,created_by_role,creation_key_hash,creation_request_hash) VALUES($1,$2,2,1,$3,$4,$5,2,'image/png','ocs-agency-logo-static-png-v1',$6,$7,$8,'agency_admin',$9,$10)`,[f.h.agency,id,sha,bytes.length,mode==='dimensions'?3:2,key,f.actor.id,f.actor.membershipId,createHash('sha256').update(randomUUID()).digest('hex'),createHash('sha256').update('synthetic adversarial SQL precondition').digest('hex')]);await db.query('COMMIT');}finally{await db.query('ROLLBACK');db.release();}
  let calls=0;const worker=createAgencyLogoScanWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:id,scan:async()=>{calls++;return{status:'clean'};}});assert.equal((await worker.processOne()).status,'rejected');assert.equal(calls,0);const view=await f.repository.readScanLifecycle(f.actor,{assetId:id,assetVersion:2,sha256:sha});assert.equal(view.reviewEligible,false);assert.equal(view.publicationAllowed,false);assert.equal((await f.rows('agency_logo_scan_jobs'))[0].status,'queued');
 }
});
for(const scenario of ['clean','rejected','synthetic-not-opted-in'])test('actual local ClamAV with synthetic signatures integrates private logo '+scenario,{skip:scannerVersion?false:'Local ClamAV binary unavailable; never treated as a clean result'},async t=>{
 const f=await setup(t),signatures=path.join(f.root,'synthetic-logo.ndb');await writeFile(signatures,scenario==='rejected'?'OCS.Synthetic.LogoReject:0:0:89504e470d0a1a0a\n':'OCS.Synthetic.LogoClean:0:*:4f43532d5343414e2d44454d4f\n',{mode:0o600});
 const{scanQuarantinedDocument}=await import('../documents/scanner.js');const worker=createAgencyLogoScanWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,scan:input=>scanQuarantinedDocument({...input,scannerPath:process.env.CLAMSCAN_BIN??'clamscan',signatureDatabasePath:signatures,allowSyntheticSignatureDatabase:scenario!=='synthetic-not-opted-in'})});const expected=scenario==='synthetic-not-opted-in'?'unavailable':scenario;assert.equal((await worker.processOne()).status,expected);const attested=await f.rows('agency_logo_scan_attestations');assert.equal(attested.length,expected==='unavailable'?0:1);if(attested.length)assert.equal(attested[0].outcome,expected);assert.equal((await f.rows('agency_logo_assets'))[0].scan_status,'pending');const view=await f.repository.readScanLifecycle(f.actor,{assetId:f.asset.id,assetVersion:f.asset.version,sha256:f.asset.sha256});assert.equal(view.reviewEligible,expected==='clean');assert.equal(view.publicationAllowed,false);
});
test('worker database lock waits are bounded locally and rollback restores connection settings without leasing',async t=>{
 const f=await setup(t),locker=await admin.connect();let avCalls=0;
 try{await locker.query('BEGIN');await locker.query("UPDATE document_scan_worker_identities SET status='active' WHERE agency_id=$1",[f.h.agency]);const worker=createAgencyLogoScanWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,scan:async()=>{avCalls++;return{status:'clean'};}});const started=Date.now();await assert.rejects(worker.processOne(),e=>e.code==='55P03');assert.ok(Date.now()-started>=4000);assert.equal(avCalls,0);}finally{await locker.query('ROLLBACK');locker.release();}
 const row=(await f.rows('agency_logo_scan_jobs'))[0];assert.equal(row.status,'queued');assert.equal(row.attempts,0);assert.equal((await f.rows('agency_logo_scan_attestations')).length,0);assert.equal((await scanner.query('SHOW lock_timeout')).rows[0].lock_timeout,'0');assert.equal((await scanner.query('SHOW statement_timeout')).rows[0].statement_timeout,'0');
});
