import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { createTemplateSourceProfileWorker } from '../documents/template-source-profile-worker.js';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, appendFile } from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';import { Pool } from 'pg';
import { fixture, pool, admin } from './staff-shared-view-api-fixture.js';
import { syntheticPdfForm } from './pdf-template-form-fixture.js';
import { createTemplateSourceAssetRepository } from '../documents/template-source-assets.js';
import { runPdfTemplateFormOperation } from '../documents/pdf-template-form-isolated.js';
import { createLocalPrivateStorageAdapter } from '../documents/private-storage.js';
import { assertOcsTestDatabaseUrl, localScannerDatabaseUrl } from '../db/local-config.js';
const scanner=new Pool({connectionString:assertOcsTestDatabaseUrl(localScannerDatabaseUrl(),'ocs_scanner').href,max:3});after(()=>scanner.end());
const actorId='00000000-0000-4000-8000-000000000018';
async function setup(t,{av='clean',sourceBytes}={}){
 const h=await fixture(t,{seedViews:false}),actor=h.actors['admin-a'],draftId=randomUUID();
 await admin.query("INSERT INTO agency_document_template_drafts(id,agency_id,name,document_type,content,created_by,updated_by) VALUES($1,$2,'T2119 Synthetic source','estimate','Synthetic {{claim.number}}',$3,$3)",[draftId,h.agency,actor.id]);
 const root=await mkdtemp(path.join(os.tmpdir(),'ocs-template-source-profile-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const storage=createLocalPrivateStorageAdapter({root}),repository=createTemplateSourceAssetRepository({pool,privateStorageAdapter:storage});
 const bytes=sourceBytes??(await syntheticPdfForm()).bytes;const asset=await repository.register(actor,{draftId,templateVersion:1,key:randomUUID(),bytes});
 const login=(await scanner.query('SELECT session_user')).rows[0].session_user;
 await admin.query('INSERT INTO document_scan_worker_identities(agency_id,db_role,worker_actor_id) VALUES($1,$2,$3)',[h.agency,login,actorId]);
 async function tx(fn,rolePool=scanner,agency=h.agency){const db=await rolePool.connect();try{await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agency,actorId]);const result=await fn(db);await db.query('COMMIT');return result;}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}}
 if(av!=='pending')await tx(async db=>{const l=(await db.query('SELECT * FROM app_lease_template_source_scan($1,$2,30)',[h.agency,asset.id])).rows[0];await db.query('SELECT * FROM app_finish_template_source_scan($1,$2,$3,1,$4,$5)',[h.agency,asset.id,l.lease_token,asset.sha256,av]);});
 const lease=()=>tx(async db=>(await db.query('SELECT * FROM app_lease_template_source_profile($1,$2,30)',[h.agency,asset.id])).rows[0]);
 const finish=(l,inventory,outcome='accepted',over={})=>tx(async db=>(await db.query('SELECT * FROM app_finish_template_source_profile($1,$2,$3,$4,$5,$6,$7)',[h.agency,asset.id,over.token??l.lease_token,over.version??asset.version,over.sha??asset.sha256,outcome,inventory])).rows[0]);
 const rows=async(table)=>(await admin.query('SELECT * FROM '+table+' WHERE agency_id=$1 AND '+(table==='document_template_source_assets'?'id':'asset_id')+'=$2',[h.agency,asset.id])).rows;
 const inspect=()=>runPdfTemplateFormOperation('inspect',{bytes,source:{id:asset.id,version:asset.version,sha256:asset.sha256}});

 return{h,actor,asset,bytes,root,storage,repository,tx,lease,finish,rows,login,inspect};
}
test('clean AV source receives isolated profile inventory but id-only rendering requests remain invalid',async t=>{
 const f=await setup(t),l=await f.lease(),inventory=await f.inspect();
 assert.deepEqual(await f.finish(l,inventory),{status:'accepted',retry_after_seconds:null});
 const saved=(await f.rows('template_source_profile_inventories'))[0];assert.deepEqual(saved.inventory,inventory);assert.equal(saved.inspector_version,'acroform-inspector-v1');assert.equal(saved.content_sha256,f.asset.sha256);assert.equal(saved.source_version,1);assert.match(saved.inventory_sha256,/^[a-f0-9]{64}$/);
 assert.equal(await f.lease(),undefined);assert.equal((await f.finish(l,inventory)).status,'lease_lost');
 await assert.rejects(f.repository.loadForRendering(f.actor,f.asset.id),e=>e.code==='SOURCE_ASSET_INPUT');
});

test('default profile worker uses real isolated inspector and seals a stable exact-source snapshot',async t=>{
 const f=await setup(t),worker=createTemplateSourceProfileWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id});
 assert.deepEqual(await worker.processOne(),{status:'accepted'});assert.deepEqual(await worker.processOne(),{status:'idle'});
 const saved=(await f.rows('template_source_profile_inventories'))[0];assert.equal(saved.inventory.pages,2);assert.deepEqual(saved.inventory.fields.map(v=>v.name),['Client Name','Claim Number','Loss Region']);assert.equal(saved.inspector_login,f.login);
 assert.equal(saved.inventory.source.sha256,f.asset.sha256);assert.equal(saved.inventory.source.id,f.asset.id);
 const av=(await f.rows('template_source_scan_attestations'))[0];assert.equal(saved.av_attested_at.toISOString(),av.attested_at.toISOString());assert.equal((await f.rows('document_template_source_assets'))[0].scan_status,'pending');
 const audit=await admin.query("SELECT changes FROM audit_events WHERE object_id=$1 AND event_type='agency.document_template_source.profile_accepted'",[f.asset.id]);assert.deepEqual(audit.rows,[{changes:{}}]);
});

test('pending, rejected, unavailable and failed AV never call parser or produce profile evidence',async t=>{
 for(const av of ['pending','rejected','unavailable','failed']){
  const f=await setup(t,{av:av==='failed'?'pending':av});if(av==='failed')await admin.query("UPDATE template_source_scan_jobs SET status='failed' WHERE agency_id=$1",[f.h.agency]);let calls=0;
  const worker=createTemplateSourceProfileWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,inspect:()=>{calls++;throw Error('Parser must not run');}});
  assert.deepEqual(await worker.processOne(),{status:'idle'});assert.equal(calls,0);assert.equal((await f.rows('template_source_profile_jobs')).length,0);assert.equal((await f.rows('template_source_profile_inventories')).length,0);
 }
});

test('SQL inventory admission independently rejects wrong snapshots, open keys, non-text fields and invalid bounds',async t=>{
 const f=await setup(t),l=await f.lease(),valid=await f.inspect();
 const changes=[v=>v.source.id=randomUUID(),v=>v.source.version=2,v=>v.source.sha256='a'.repeat(64),v=>v.profile='anything',v=>v.pages=21,v=>v.fields=[],v=>v.extra='Private arbitrary body',v=>v.fields[0].value='Private arbitrary body',v=>v.fields[0].type=null,v=>v.fields[0].type='checkbox',v=>v.fields[0].required=null,v=>v.fields[0].maxLength=0,v=>v.fields[0].name=' leading',v=>v.fields[0].name='control\u001f',v=>v.fields[1].name=v.fields[0].name.toLowerCase(),v=>v.fields[0].widgets=101];
 for(const change of changes){const bad=structuredClone(valid);change(bad);await assert.rejects(f.finish(l,bad),e=>e.code==='22023');}
 const nul=structuredClone(valid);nul.fields[0].name='control\u0000';await assert.rejects(f.finish(l,nul),e=>e.code==='22P05');
 assert.equal((await f.rows('template_source_profile_inventories')).length,0);assert.equal((await f.finish(l,valid)).status,'accepted');
});

for(const mode of ['invalid','active','unsupported'])test('real isolated parser rejects AV-clean synthetic PDF '+mode,async t=>{
 let bytes;
 if(mode==='invalid')bytes=Buffer.from('%PDF-1.4 Synthetic opaque bytes are not a valid source form.');else{
  const form=await syntheticPdfForm(),doc=await PDFDocument.load(form.bytes);
  if(mode==='active')doc.catalog.set(PDFName.of('OpenAction'),doc.context.obj({S:PDFName.of('JavaScript'),JS:PDFString.of('Synthetic test only')}));
  else doc.getForm().getTextField('Client Name').enableReadOnly();
  bytes=await doc.save({useObjectStreams:false});
 }
 const f=await setup(t,{sourceBytes:bytes}),worker=createTemplateSourceProfileWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id});
 assert.deepEqual(await worker.processOne(),{status:'rejected'});assert.equal((await f.rows('template_source_profile_inventories')).length,0);assert.equal((await f.rows('template_source_scan_attestations'))[0].outcome,'clean');
});

test('source bytes missing, tampered or changed during real inspection cannot receive inventory',async t=>{
 for(const mode of ['missing','tampered','during']){
  const f=await setup(t),file=path.join(f.root,(await f.rows('document_template_source_assets'))[0].storage_key);let calls=0;
  if(mode==='missing')await rm(file);if(mode==='tampered')await appendFile(file,'Synthetic damage');
  const worker=createTemplateSourceProfileWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,inspect:async(input,options)=>{calls++;const result=await runPdfTemplateFormOperation('inspect',input,options);if(mode==='during')await appendFile(file,'Synthetic change');return result;}});
  assert.equal((await worker.processOne()).status,'unavailable');assert.equal(calls,mode==='during'?1:0);assert.equal((await f.rows('template_source_profile_inventories')).length,0);
 }
});

test('dedicated scanner has no direct profile table rights; application cannot inspect, lease or finish',async t=>{
 const f=await setup(t),identity=(await scanner.query('SELECT current_user,session_user,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];assert.equal(identity.current_user,'ocs_scanner');assert.match(identity.session_user,/^ocs_scan_test_/);assert.equal(identity.rolsuper,false);assert.equal(identity.rolbypassrls,false);
 for(const role of ['ocs_app','ocs_scanner'])for(const table of ['template_source_profile_jobs','template_source_profile_inventories'])for(const privilege of ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE'])assert.equal((await admin.query('SELECT has_table_privilege($1,$2,$3) allowed',[role,table,privilege])).rows[0].allowed,false);
 await assert.rejects(f.tx(db=>db.query('SELECT * FROM app_lease_template_source_profile($1,$2,30)',[f.h.agency,f.asset.id]),pool),e=>e.code==='42501');
 const l=await f.lease();await assert.rejects(f.tx(db=>db.query("SELECT * FROM app_finish_template_source_profile($1,$2,$3,1,$4,'rejected',NULL)",[f.h.agency,f.asset.id,l.lease_token,f.asset.sha256]),pool),e=>e.code==='42501');
});

test('profile fence rejects foreign tenant, wrong source version, digest, token, expired and replaced lease',async t=>{
 const f=await setup(t),old=await f.lease(),inventory=await f.inspect();
 for(const over of [{version:2},{sha:'a'.repeat(64)},{token:randomUUID()}])assert.equal((await f.finish(old,inventory,'accepted',over)).status,'lease_lost');
 await assert.rejects(f.tx(db=>db.query('SELECT * FROM app_lease_template_source_profile($1,$2,30)',[f.h.agency,f.asset.id]),scanner,randomUUID()),e=>e.code==='42501');
 await admin.query("UPDATE template_source_profile_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE agency_id=$1",[f.h.agency]);assert.equal((await f.finish(old,inventory)).status,'lease_lost');
 const next=await f.lease();assert.equal(next.attempt,2);assert.notEqual(next.lease_token,old.lease_token);assert.equal((await f.finish(old,inventory)).status,'lease_lost');assert.equal((await f.finish(next,inventory)).status,'accepted');
});

test('identity or agency revoked during real inspection denies final inventory',async t=>{
 for(const mode of ['identity','agency']){
  const f=await setup(t),worker=createTemplateSourceProfileWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,inspect:async(input,options)=>{
   const result=await runPdfTemplateFormOperation('inspect',input,options);
   if(mode==='identity')await admin.query("UPDATE document_scan_worker_identities SET status='revoked' WHERE agency_id=$1",[f.h.agency]);else await admin.query("UPDATE agencies SET status='suspended' WHERE id=$1",[f.h.agency]);return result;
  }});
  await assert.rejects(worker.processOne(),e=>e.code==='42501');assert.equal((await f.rows('template_source_profile_inventories')).length,0);
 }
});

test('three concurrent profile workers inspect one asset once',async t=>{
 const f=await setup(t);let calls=0;const worker=createTemplateSourceProfileWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,inspect:async(input,options)=>{calls++;return runPdfTemplateFormOperation('inspect',input,options);}});
 const result=await Promise.all([worker.processOne(),worker.processOne(),worker.processOne()]);assert.deepEqual(result.map(v=>v.status).sort(),['accepted','idle','idle']);assert.equal(calls,1);assert.equal((await f.rows('template_source_profile_inventories')).length,1);
});

test('profile inventory, terminal job and audit rollback atomically and inventory cannot be overwritten',async t=>{
 const f=await setup(t),l=await f.lease(),inventory=await f.inspect();
 await assert.rejects(f.tx(async db=>{await db.query("SELECT * FROM app_finish_template_source_profile($1,$2,$3,1,$4,'accepted',$5)",[f.h.agency,f.asset.id,l.lease_token,f.asset.sha256,inventory]);throw Error('Synthetic rollback');}),/Synthetic rollback/);
 assert.equal((await f.rows('template_source_profile_inventories')).length,0);assert.equal((await f.rows('template_source_profile_jobs'))[0].status,'leased');assert.equal((await f.finish(l,inventory)).status,'accepted');
 for(const sql of ["UPDATE template_source_profile_inventories SET inspector_version='other' WHERE agency_id=$1",'DELETE FROM template_source_profile_inventories WHERE agency_id=$1'])await assert.rejects(admin.query(sql,[f.h.agency]),e=>e.code==='23514');
 const count=await admin.query("SELECT count(*) n FROM audit_events WHERE object_id=$1 AND event_type='agency.document_template_source.profile_accepted'",[f.asset.id]);assert.equal(Number(count.rows[0].n),1);
});

test('profile unavailable errors back off and terminate after five attempts',async t=>{
 const f=await setup(t),worker=createTemplateSourceProfileWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,inspect:async()=>{throw Object.assign(Error('Synthetic parser infrastructure failure'),{code:'PDF_TEMPLATE_TIMEOUT'});}});
 for(let n=1;n<=5;n++){
  const result=await worker.processOne();assert.equal(result.status,n===5?'failed':'unavailable');if(n<5)assert.equal(result.retryAfterSeconds,15*2**(n-1));
  assert.equal((await worker.processOne()).status,'idle');if(n<5)await admin.query("UPDATE template_source_profile_jobs SET retry_after=clock_timestamp()-interval '1 second' WHERE agency_id=$1",[f.h.agency]);
 }
 assert.equal((await f.rows('template_source_profile_inventories')).length,0);assert.equal((await f.rows('template_source_profile_jobs'))[0].attempts,5);
});

test('fifth expired profile lease becomes failed once instead of staying leased forever',async t=>{
 const f=await setup(t);for(let n=1;n<=5;n++){assert.equal((await f.lease()).attempt,n);await admin.query("UPDATE template_source_profile_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE agency_id=$1",[f.h.agency]);}
 assert.equal(await f.lease(),undefined);assert.equal(await f.lease(),undefined);assert.equal((await f.rows('template_source_profile_jobs'))[0].status,'failed');
 assert.deepEqual((await admin.query("SELECT changes FROM audit_events WHERE object_id=$1 AND event_type='agency.document_template_source.profile_failed'",[f.asset.id])).rows,[{changes:{}}]);
});

test('profile deadline rejects late noncooperative inspection and clears retained source buffer',async t=>{
 const f=await setup(t),valid=await f.inspect();let late,captured,inspectSignal;
 const worker=createTemplateSourceProfileWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,inspectTimeoutMs:100,inspect:(input,options)=>{captured=input.bytes;inspectSignal=options.signal;return new Promise(resolve=>late=resolve);}});
 assert.equal((await worker.processOne()).status,'unavailable');assert.equal(inspectSignal.aborted,true);assert(captured.every(v=>v===0));late(valid);await new Promise(resolve=>setImmediate(resolve));assert.equal((await f.rows('template_source_profile_inventories')).length,0);
});

test('profile cancellation leaves an expiring lease and does not wait for an uncooperative inspector',async t=>{
 const f=await setup(t),controller=new AbortController();let start,captured;const started=new Promise(resolve=>start=resolve);
 const worker=createTemplateSourceProfileWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,inspect:input=>{captured=input.bytes;start();return new Promise(()=>{});}});
 const running=worker.processOne({signal:controller.signal});await started;controller.abort();assert.deepEqual(await running,{status:'interrupted'});assert(captured.every(v=>v===0));assert.equal((await f.rows('template_source_profile_jobs'))[0].status,'leased');assert.equal((await f.rows('template_source_profile_inventories')).length,0);
 assert.deepEqual(await worker.processOne({signal:controller.signal}),{status:'interrupted'});assert.equal((await f.rows('template_source_profile_jobs'))[0].attempts,1);
});

test('invalid or mutable trusted inspector result cannot persist arbitrary fields or change a reviewed snapshot',async t=>{
 const f=await setup(t),valid=await f.inspect();const invalid=structuredClone(valid);invalid.fields[0].value='Synthetic secret forbidden';
 const worker=createTemplateSourceProfileWorker({pool:scanner,privateStorageAdapter:f.storage,agencyId:f.h.agency,assetId:f.asset.id,inspect:async()=>invalid});assert.equal((await worker.processOne()).status,'rejected');assert.equal((await f.rows('template_source_profile_inventories')).length,0);
 const next=await setup(t),result=await next.inspect(),original=structuredClone(result);let reads=0;
 const storage={...next.storage,async read(input){const bytes=await next.storage.read(input);if(++reads===2)result.fields[0].name='Synthetic late mutation';return bytes;}};
 const second=createTemplateSourceProfileWorker({pool:scanner,privateStorageAdapter:storage,agencyId:next.h.agency,assetId:next.asset.id,inspect:async()=>result});assert.equal((await second.processOne()).status,'accepted');assert.deepEqual((await next.rows('template_source_profile_inventories'))[0].inventory,original);
});

test('profile wall-clock expiry is rechecked after a real blocked completion',async t=>{
 const f=await setup(t),l=await f.lease(),inventory=await f.inspect(),lock=await admin.connect();let pending;
 try{
  await lock.query('BEGIN');await lock.query("UPDATE template_source_profile_jobs SET lease_until=clock_timestamp()+interval '400 milliseconds' WHERE agency_id=$1",[f.h.agency]);pending=f.finish(l,inventory);let blocked=false;
  for(let n=0;n<100&&!blocked;n++){blocked=Number((await admin.query("SELECT count(*) n FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'SELECT * FROM app_finish_template_source_profile%'")).rows[0].n)>0;if(!blocked)await new Promise(r=>setTimeout(r,10));}
  assert(blocked,'completion must wait on an actual job row lock');await new Promise(r=>setTimeout(r,450));
 }finally{await lock.query('COMMIT');lock.release();}
 assert.equal((await pending).status,'lease_lost');assert.equal((await f.rows('template_source_profile_inventories')).length,0);
});
