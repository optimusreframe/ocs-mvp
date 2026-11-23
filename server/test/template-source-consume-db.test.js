import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { createTemplateSourceProfileWorker } from '../documents/template-source-profile-worker.js';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, appendFile } from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';import { Pool } from 'pg';
import { fixture, pool, admin } from './staff-shared-view-api-fixture.js';
import { syntheticPdfForm, syntheticMappings, syntheticContext } from './pdf-template-form-fixture.js';
import { createTemplateSourceAssetRepository } from '../documents/template-source-assets.js';
import { runPdfTemplateFormOperation } from '../documents/pdf-template-form-isolated.js';
import { createLocalPrivateStorageAdapter } from '../documents/private-storage.js';
import { assertOcsTestDatabaseUrl, localScannerDatabaseUrl } from '../db/local-config.js';
const scanner=new Pool({connectionString:assertOcsTestDatabaseUrl(localScannerDatabaseUrl(),'ocs_scanner').href,max:3});after(()=>scanner.end());
const actorId='00000000-0000-4000-8000-000000000018';
async function setup(t,{av='clean',sourceBytes,profile='accepted'}={}){
 const h=await fixture(t,{seedViews:false}),actor=h.actors['admin-a'],draftId=randomUUID();
 await admin.query("INSERT INTO agency_document_template_drafts(id,agency_id,name,document_type,content,created_by,updated_by) VALUES($1,$2,'T2120 Synthetic source','estimate','Synthetic {{claim.number}}',$3,$3)",[draftId,h.agency,actor.id]);
 const root=await mkdtemp(path.join(os.tmpdir(),'ocs-template-source-consume-'));t.after(()=>rm(root,{recursive:true,force:true}));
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
 if(av==='clean'&&profile!=='pending'){
  const worker=createTemplateSourceProfileWorker({pool:scanner,privateStorageAdapter:storage,agencyId:h.agency,assetId:asset.id,...(profile==='rejected'?{inspect:async()=>{throw Object.assign(Error('Synthetic unsupported profile'),{code:'PDF_TEMPLATE_UNSUPPORTED'});}}:{})});
  assert.equal((await worker.processOne()).status,profile);
 }
 const ref={draftId,templateVersion:1,assetId:asset.id,sourceTemplateVersion:asset.templateVersion,sourceVersion:asset.version,sha256:asset.sha256,rendererProfile:asset.rendererProfile,inspectorVersion:'acroform-inspector-v1'};
 const review=(input=ref,who=actor)=>repository.readInventory(who,input);
 const load=(reference,who=actor)=>repository.loadForRendering(who,reference);

 return{h,actor,asset,bytes,root,storage,repository,tx,lease,finish,rows,login,inspect,ref,review,load};
}
test('authorized exact-source review and load return closed immutable inventory and verified PDF bytes',async t=>{
 const f=await setup(t),review=await f.review();assert.deepEqual(Object.keys(review).sort(),['reference','inventory','byteSize','mediaType'].sort());assert.equal(Object.isFrozen(review),true);assert(Object.isFrozen(review.inventory.fields[0]));assert.equal(review.reference.sourceTemplateVersion,1);assert.match(review.reference.inventorySha256,/^[a-f0-9]{64}$/);
 const loaded=await f.load(review.reference);assert.deepEqual(loaded.bytes,Buffer.from(f.bytes));assert.deepEqual(loaded.inventory,review.inventory);assert.deepEqual(loaded.reference,review.reference);
 const output=await runPdfTemplateFormOperation('fill',{bytes:loaded.bytes,source:loaded.inventory.source,mappings:syntheticMappings(),context:syntheticContext()});
 assert.equal(output.source.id,f.asset.id);assert.equal(output.source.sha256,f.asset.sha256);const pdf=await PDFDocument.load(output.bytes);assert.equal(pdf.getForm().getTextField('Claim Number').getText(),syntheticContext().claim.number);loaded.bytes.fill(0);output.bytes.fill(0);
});

test('id-only or open references fail before database or storage, including missing reviewed inventory hash',async t=>{
 const f=await setup(t),review=await f.review();let connected=0,read=0;
 const repo=createTemplateSourceAssetRepository({pool:{async connect(){connected++;throw Error('Unexpected database call');}},privateStorageAdapter:{...f.storage,async read(){read++;throw Error('Unexpected storage call');}}});
 const bad=[f.asset.id,{},f.ref,{...review.reference,extra:'forbidden'},{...review.reference,templateVersion:0},{...review.reference,sourceTemplateVersion:0},{...review.reference,sourceVersion:0},{...review.reference,inventorySha256:'bad'},{...review.reference,inspectorVersion:'unknown'}];
 for(const input of bad)await assert.rejects(repo.loadForRendering(f.actor,input),e=>e.code==='SOURCE_ASSET_INPUT');
 await assert.rejects(repo.readInventory(f.actor,review.reference),e=>e.code==='SOURCE_ASSET_INPUT');assert.equal(connected,0);assert.equal(read,0);
});

test('each of the three current capabilities and active identity is required even when caller claims cached authority',async t=>{
 for(const missing of ['documents.read','documents.write','documents.templates.manage']){
  const f=await setup(t),a=f.h.actors['adjuster-a'];await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,a.role,['documents.read','documents.write','documents.templates.manage']]);
  const reviewed=await f.review(f.ref,a);await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,a.role,['documents.read','documents.write','documents.templates.manage'].filter(v=>v!==missing)]);
  await assert.rejects(f.review(f.ref,{...a,capabilities:['documents.read','documents.write','documents.templates.manage']}),e=>e.code==='SOURCE_ASSET_DENIED');await assert.rejects(f.load(reviewed.reference,a),e=>e.code==='SOURCE_ASSET_DENIED');
 }
 for(const kind of ['membership','principal','agency','forgedRole']){
  const f=await setup(t),reviewed=await f.review();
  if(kind==='membership')await admin.query("UPDATE memberships SET status='suspended' WHERE id=$1",[f.actor.membershipId]);
  if(kind==='principal')await admin.query("UPDATE auth_principals SET status='revoked' WHERE id=$1",[f.actor.id]);
  if(kind==='agency')await admin.query("UPDATE agencies SET status='suspended' WHERE id=$1",[f.h.agency]);
  await assert.rejects(f.load(reviewed.reference,kind==='forgedRole'?{...f.actor,role:'adjuster'}:f.actor),e=>e.code==='SOURCE_ASSET_DENIED');
 }
});

test('all source references and tenant/template scope are pinned; stale reads fail before storage',async t=>{
 const f=await setup(t),reviewed=await f.review();let reads=0;const guarded=createTemplateSourceAssetRepository({pool,privateStorageAdapter:{...f.storage,async read(input){reads++;return f.storage.read(input);}}});
 for(const over of [{templateVersion:2},{sourceTemplateVersion:2},{sourceVersion:2},{sha256:'a'.repeat(64)},{inventorySha256:'a'.repeat(64)}])await assert.rejects(guarded.loadForRendering(f.actor,{...reviewed.reference,...over}),e=>e.code==='SOURCE_ASSET_STALE');
 for(const over of [{assetId:randomUUID()},{draftId:randomUUID()}])await assert.rejects(guarded.loadForRendering(f.actor,{...reviewed.reference,...over}),e=>e.code==='SOURCE_ASSET_NOT_FOUND');
 assert.equal(reads,0);const other=await setup(t);await assert.rejects(other.repository.readInventory(other.actor,f.ref),e=>e.code==='SOURCE_ASSET_NOT_FOUND');assert.deepEqual((await f.load(reviewed.reference)).reference,reviewed.reference);
});

test('current template version is separate from immutable intake version and archive blocks consumption',async t=>{
 const f=await setup(t),first=await f.review();await admin.query('UPDATE agency_document_template_drafts SET version=2 WHERE agency_id=$1 AND id=$2',[f.h.agency,f.asset.draftId]);
 await assert.rejects(f.load(first.reference),e=>e.code==='SOURCE_ASSET_STALE');const next=await f.review({...f.ref,templateVersion:2});assert.equal(next.reference.sourceTemplateVersion,1);assert.equal(next.reference.templateVersion,2);assert.equal((await f.load(next.reference)).bytes.length,f.bytes.length);
 await admin.query("UPDATE agency_document_template_drafts SET status='archived',version=3 WHERE agency_id=$1 AND id=$2",[f.h.agency,f.asset.draftId]);await assert.rejects(f.review({...f.ref,templateVersion:3}),e=>e.code==='SOURCE_ASSET_STALE');
});

test('a newer source does not implicitly replace the exact older reviewed asset',async t=>{
 const f=await setup(t),reviewed=await f.review();const next=await f.repository.register(f.actor,{draftId:f.asset.draftId,templateVersion:1,key:randomUUID(),bytes:f.bytes});assert.equal(next.version,2);
 const loaded=await f.load(reviewed.reference);assert.equal(loaded.reference.assetId,f.asset.id);assert.equal(loaded.reference.sourceVersion,1);assert.notEqual(loaded.reference.assetId,next.id);loaded.bytes.fill(0);
});

test('pending, rejected and unavailable AV or absent/rejected profile never expose source data',async t=>{
 for(const options of [{av:'pending'},{av:'rejected'},{av:'unavailable'},{profile:'pending'},{profile:'rejected'}]){
  const f=await setup(t,options);let reads=0;const repo=createTemplateSourceAssetRepository({pool,privateStorageAdapter:{...f.storage,async read(input){reads++;return f.storage.read(input);}}});
  await assert.rejects(repo.readInventory(f.actor,f.ref),e=>e.code==='SOURCE_ASSET_NOT_CLEAN');await assert.rejects(repo.loadForRendering(f.actor,{...f.ref,inventorySha256:'a'.repeat(64)}),e=>e.code==='SOURCE_ASSET_NOT_CLEAN');assert.equal(reads,0);
 }
});

test('missing or tampered source fails both inventory review and byte loading without regeneration',async t=>{
 for(const mode of ['missing','tampered']){
  const f=await setup(t),reviewed=await f.review(),file=path.join(f.root,(await f.rows('document_template_source_assets'))[0].storage_key);
  if(mode==='missing')await rm(file);else await appendFile(file,'Synthetic damage');
  await assert.rejects(f.review(),e=>e.code==='SOURCE_ASSET_UNAVAILABLE');await assert.rejects(f.load(reviewed.reference),e=>e.code==='SOURCE_ASSET_UNAVAILABLE');
  assert.equal((await f.rows('document_template_source_assets')).length,1);assert.equal((await f.rows('template_source_profile_inventories')).length,1);
 }
});

test('read-only source consumption creates no rows, audits, nonce or private writes',async t=>{
 const f=await setup(t);let writes=0,removes=0;const repository=createTemplateSourceAssetRepository({pool,privateStorageAdapter:{...f.storage,async write(){writes++;throw Error('No write allowed');},async remove(){removes++;throw Error('No delete allowed');}}});
 const snapshot=async()=>JSON.stringify((await admin.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows);
 const tables=(await admin.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows.map(r=>r.tablename),fingerprint=async()=>{
  const result={};for(const table of tables)result[table]=(await admin.query('SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text),\'[]\') rows FROM "'+table+'" x')).rows[0].rows;return result;
 };
 const before=await fingerprint(),reviewed=await repository.readInventory(f.actor,f.ref),loaded=await repository.loadForRendering(f.actor,reviewed.reference);loaded.bytes.fill(0);assert.deepEqual(await fingerprint(),before);assert.equal(writes,0);assert.equal(removes,0);assert.equal(await snapshot(),JSON.stringify(tables.map(tablename=>({tablename}))));
});

test('authority and parent locks serialize revocation or archive with an in-flight source read',async t=>{
 for(const mode of ['capability','archive']){
  const f=await setup(t),actor=f.h.actors['adjuster-a'];await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[f.h.agency,actor.role,['documents.read','documents.write','documents.templates.manage']]);
  const reviewed=await f.review(f.ref,actor);let entered,release;const ready=new Promise(resolve=>entered=resolve),wait=new Promise(resolve=>release=resolve);
  const repo=createTemplateSourceAssetRepository({pool,privateStorageAdapter:{...f.storage,async read(input){const bytes=await f.storage.read(input);entered();await wait;return bytes;}}});
  const loading=repo.loadForRendering(actor,reviewed.reference);await ready;
  const statement=mode==='capability'?"UPDATE agency_role_capabilities SET capabilities=ARRAY[]::text[],version=version+1 WHERE agency_id=$1 AND role='adjuster'":"UPDATE agency_document_template_drafts SET status='archived',version=version+1 WHERE agency_id=$1";
  const mutation=admin.query(statement,[f.h.agency]);let blocked=false;
  try{
   for(let n=0;n<100&&!blocked;n++){blocked=Number((await admin.query("SELECT count(*) n FROM pg_stat_activity WHERE wait_event_type='Lock' AND query=$1",[statement])).rows[0].n)>0;if(!blocked)await new Promise(r=>setTimeout(r,10));}
   assert(blocked,'current authority/parent mutation must wait on the actual source read');
  }finally{release();}
  const loaded=await loading;loaded.bytes.fill(0);await mutation;
  await assert.rejects(f.load(reviewed.reference,actor),e=>e.code===(mode==='capability'?'SOURCE_ASSET_DENIED':'SOURCE_ASSET_STALE'));
 }
});

test('SQL read guard cannot be bypassed by a forged membership and scanner cannot execute it',async t=>{
 const f=await setup(t),args=[f.actor.membershipId,f.actor.role,f.ref.draftId,1,f.ref.assetId,1,1,f.ref.sha256,f.ref.rendererProfile,f.ref.inspectorVersion,null],query='SELECT * FROM app_read_template_source_profile($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)';
 const call=(who,args)=>f.tx(async db=>{await db.query("SELECT set_config('ocs.actor_id',$1,true)",[f.actor.id]);return db.query(query,args);},who);
 assert.equal((await call(pool,args)).rows[0].state,'eligible');await assert.rejects(call(pool,[randomUUID(),...args.slice(1)]),e=>e.code==='42501');await assert.rejects(call(scanner,args),e=>e.code==='42501');
 await admin.query("UPDATE memberships SET status='suspended' WHERE id=$1",[f.actor.membershipId]);await assert.rejects(call(pool,args),e=>e.code==='42501');
});

test('read references snapshot canonical UUIDs and remain stable while caller mutates its object',async t=>{
 const f=await setup(t),reviewed=await f.review({...f.ref,draftId:f.ref.draftId.toUpperCase(),assetId:f.ref.assetId.toUpperCase()});assert.equal(reviewed.reference.draftId,f.ref.draftId);assert.equal(reviewed.reference.assetId,f.ref.assetId);
 let entered,release;const ready=new Promise(resolve=>entered=resolve),wait=new Promise(resolve=>release=resolve);const input={...reviewed.reference};
 const repo=createTemplateSourceAssetRepository({pool,privateStorageAdapter:{...f.storage,async read(query){const bytes=await f.storage.read(query);entered();await wait;return bytes;}}});
 const reading=repo.loadForRendering(f.actor,input);await ready;input.assetId=randomUUID();input.sourceVersion=99;release();const loaded=await reading;assert.deepEqual(loaded.reference,reviewed.reference);loaded.bytes.fill(0);
});

test('uncertain read transaction never returns bytes and clears its own retained buffer',async t=>{
 const f=await setup(t),reviewed=await f.review();let captured;
 const controlled={async connect(){const db=await pool.connect();return{async query(...args){const result=await db.query(...args);if(args[0]==='COMMIT')throw Error('Synthetic lost read-only commit acknowledgement');return result;},release:flag=>db.release(flag)};}};
 const repo=createTemplateSourceAssetRepository({pool:controlled,privateStorageAdapter:{...f.storage,async read(input){captured=await f.storage.read(input);return captured;}}});
 await assert.rejects(repo.loadForRendering(f.actor,reviewed.reference),e=>e.code==='SOURCE_ASSET_COMMIT_UNCERTAIN');assert(captured.every(v=>v===0));assert.deepEqual((await f.load(reviewed.reference)).reference,reviewed.reference);
});
