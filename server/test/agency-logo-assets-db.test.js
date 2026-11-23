import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,rm,readdir,readFile,appendFile,utimes} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {fixture,pool,admin} from './staff-shared-view-api-fixture.js';
import {createAgencyLogoAssetRepository} from '../branding/logo-assets.js';
import {prepareAgencyLogoPng} from '../branding/logo-image.js';
import {createLocalPrivateStorageAdapter} from '../documents/private-storage.js';
import {reconcilePrivateStorage} from '../documents/storage-reconcile.js';
import {syntheticAgencyLogoPng} from './agency-logo-fixture.js';
const hash=v=>createHash('sha256').update(v).digest('hex'),code=value=>e=>e.code===value;
async function setup(t){
 const h=await fixture(t,{seedViews:false}),actor=h.actors['admin-a'],root=await mkdtemp(path.join(os.tmpdir(),'ocs-agency-logo-assets-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const storage=createLocalPrivateStorageAdapter({root}),calls={writes:0,reads:0,removes:0,connects:0,discarded:0};let fault=null,removeFails=false,writeFault=null;
 const observed={...storage,async write(input){calls.writes++;await storage.write(input);if(writeFault==='partial')throw Error('synthetic partial write');if(writeFault==='corrupt')await appendFile(path.join(root,input.storageKey),Buffer.from('synthetic corrupt'));},async read(input){calls.reads++;return storage.read(input);},async remove(input){calls.removes++;if(removeFails)throw Error('synthetic remove unavailable');return storage.remove(input);}};
 const controlledPool={async connect(){calls.connects++;const db=await pool.connect();return{async query(...args){const sql=args[0];if(fault==='rollback'&&sql==='ROLLBACK'){fault=null;const e=Error('synthetic rollback failure');e.rollbackConfirmed=true;e.commitAttempted=false;throw e;}const result=await db.query(...args);if(fault==='insert'&&sql.startsWith('INSERT INTO agency_logo_assets')){fault=null;throw Error('synthetic insert ACK lost');}if(fault==='insert+rollback'&&sql.startsWith('INSERT INTO agency_logo_assets')){fault='rollback';throw Error('synthetic insert ACK lost before failed rollback');}if(fault==='commit'&&sql==='COMMIT'){fault=null;throw Error('synthetic COMMIT ACK lost');}return result;},release(discard){if(discard)calls.discarded++;db.release(discard);}};}};
 const repository=createAgencyLogoAssetRepository({pool:controlledPool,privateStorageAdapter:observed}),input={key:randomUUID(),settingsVersion:1,bytes:syntheticAgencyLogoPng()},ref={key:input.key,settingsVersion:1,sourceSha256:hash(input.bytes),sourceByteSize:input.bytes.length};
 const rows=async()=>(await admin.query('SELECT * FROM agency_logo_assets WHERE agency_id=$1 ORDER BY asset_version',[actor.agencyId])).rows;
 const audit=async()=>(await admin.query("SELECT event_type,changes FROM audit_events WHERE agency_id=$1 AND event_type LIKE 'agency.logo.%' ORDER BY occurred_at,id",[actor.agencyId])).rows;
 const files=async()=>(await readdir(root,{recursive:true})).filter(n=>n.endsWith('.quarantine'));
 return{h,actor,root,storage,observed,calls,repository,input,ref,rows,audit,files,lookup:()=>repository.lookupCreation(actor,ref),setFault:v=>fault=v,setWriteFault:v=>writeFault=v,setRemoveFails:v=>removeFails=v};
}
test('private repository persists only canonical PNG bytes with current SQL authority and minimized receipt',async t=>{
 const f=await setup(t),original=Buffer.from(f.input.bytes),asset=await f.repository.register(f.actor,f.input),[row]=await f.rows(),[file]=await f.files(),stored=await readFile(path.join(f.root,file));assert.deepEqual(stored,prepareAgencyLogoPng(original).bytes);assert.deepEqual(f.input.bytes,original);assert.equal(stored.includes(Buffer.from('synthetic agency metadata')),false);assert.equal(row.content_sha256,hash(stored));assert.equal(row.status,'quarantined');assert.equal(row.scan_status,'pending');assert.equal(f.calls.writes,1);assert.deepEqual(Object.keys(asset).sort(),['id','version','settingsVersion','sha256','byteSize','width','height','mediaType','profile','status','scanStatus','createdAt'].sort());assert.ok(Object.isFrozen(asset));assert.equal(JSON.stringify(asset).includes('storage'),false);assert.deepEqual(await f.audit(),[{event_type:'agency.logo.quarantined',changes:{}}]);assert.deepEqual((await f.lookup()).asset,asset);
});
test('eight concurrent exact replays spend one nonce, canonical object and audit; changed source metadata conflicts',async t=>{
 const f=await setup(t),results=await Promise.allSettled(Array.from({length:8},()=>f.repository.register(f.actor,f.input)));assert.equal(results.filter(r=>r.status==='rejected').length,0);assert.equal(new Set(results.map(r=>r.value.id)).size,1);assert.equal(f.calls.writes,1);assert.equal((await f.files()).length,1);assert.equal((await f.rows()).length,1);assert.equal((await f.audit()).length,1);await assert.rejects(f.repository.register(f.actor,{...f.input,bytes:syntheticAgencyLogoPng('different synthetic metadata')}),code('LOGO_ASSET_CONFLICT'));assert.equal(f.calls.writes,1);assert.equal((await f.repository.register(f.actor,{...f.input,key:f.input.key.toUpperCase()})).id,results[0].value.id);
});
test('unknown recovery uses no bytes, future fence blocks creation, and cancel after commit never deletes',async t=>{
 const f=await setup(t);assert.deepEqual(await f.lookup(),{state:'unknown',asset:null});assert.deepEqual(await f.repository.cancelCreation(f.actor,f.ref),{state:'cancelled',asset:null});assert.deepEqual(await f.repository.cancelCreation(f.actor,f.ref),{state:'cancelled',asset:null});await assert.rejects(f.repository.register(f.actor,f.input),code('LOGO_ASSET_CANCELLED'));assert.equal(f.calls.writes,0);assert.equal(f.calls.reads,0);assert.equal((await f.audit()).length,1);
 const g=await setup(t),asset=await g.repository.register(g.actor,g.input);assert.equal((await g.repository.cancelCreation(g.actor,g.ref)).asset.id,asset.id);assert.equal((await g.audit()).length,1);assert.equal(g.calls.removes,0);
});
test('lost COMMIT ACK preserves object and receipt; lookup then replay recovers without another write',async t=>{
 const f=await setup(t);f.setFault('commit');await assert.rejects(f.repository.register(f.actor,f.input),code('LOGO_ASSET_OUTCOME_UNCERTAIN'));assert.equal((await f.rows()).length,1);assert.equal((await f.files()).length,1);assert.equal((await f.audit()).length,1);assert.equal(f.calls.removes,0);const recovered=await f.lookup();assert.equal(recovered.state,'committed');assert.equal((await f.repository.register(f.actor,f.input)).id,recovered.asset.id);assert.equal(f.calls.writes,1);
});
test('known precommit rollback removes only its new object and spent nonce/audit are not committed',async t=>{
 const f=await setup(t);f.setFault('insert');await assert.rejects(f.repository.register(f.actor,f.input),code('LOGO_ASSET_FAILED'));assert.equal((await f.rows()).length,0);assert.equal((await f.audit()).length,0);assert.equal((await f.files()).length,0);assert.equal(f.calls.removes,1);assert.equal((await f.lookup()).state,'unknown');
});
test('failed rollback cannot be forged into deletion authority; connection is discarded and object retained',async t=>{
 const f=await setup(t);f.setFault('insert+rollback');await assert.rejects(f.repository.register(f.actor,f.input),code('LOGO_ASSET_OUTCOME_UNCERTAIN'));assert.equal(f.calls.removes,0);assert.equal(f.calls.discarded,1);assert.equal((await f.files()).length,1);assert.equal((await f.lookup()).state,'unknown');
});
test('partial writes/integrity failures roll back and cleanup failure is explicit with retained private orphan',async t=>{
 for(const mode of ['partial','corrupt']){const f=await setup(t);f.setWriteFault(mode);await assert.rejects(f.repository.register(f.actor,f.input),code(mode==='partial'?'LOGO_ASSET_FAILED':'LOGO_ASSET_UNAVAILABLE'));assert.equal(f.calls.removes,1);assert.equal((await f.rows()).length,0);assert.equal((await f.files()).length,0);assert.equal((await f.audit()).length,0);}
 const f=await setup(t);f.setFault('insert');f.setRemoveFails(true);await assert.rejects(f.repository.register(f.actor,f.input),code('LOGO_ASSET_CLEANUP_PENDING'));assert.equal((await f.rows()).length,0);assert.equal((await f.files()).length,1);assert.equal((await f.audit()).length,0);assert.equal(f.calls.removes,1);
});
test('missing/corrupt committed object remains spent and unavailable; no recreation or implicit deletion',async t=>{
 for(const missing of [true,false]){const f=await setup(t);await f.repository.register(f.actor,f.input);const[file]=await f.files();if(missing)await rm(path.join(f.root,file));else await appendFile(path.join(f.root,file),Buffer.from('synthetic corruption'));assert.deepEqual(await f.lookup(),{state:'committed_unavailable',asset:null});assert.deepEqual(await f.repository.cancelCreation(f.actor,f.ref),{state:'committed_unavailable',asset:null});await assert.rejects(f.repository.register(f.actor,f.input),code('LOGO_ASSET_UNAVAILABLE'));assert.equal(f.calls.writes,1);assert.equal(f.calls.removes,0);assert.equal((await f.rows()).length,1);assert.equal((await f.audit()).length,1);}
});
test('current Admin is required for all operations and revocation prevents storage reads even on own replay',async t=>{
 const f=await setup(t);await f.repository.register(f.actor,f.input);await admin.query("UPDATE memberships SET status='suspended' WHERE id=$1",[f.actor.membershipId]);const before={...f.calls};for(const action of [()=>f.lookup(),()=>f.repository.cancelCreation({...f.actor,capabilities:['agency.access.manage']},f.ref),()=>f.repository.register(f.actor,f.input)])await assert.rejects(action(),code('LOGO_ASSET_DENIED'));assert.equal(f.calls.reads,before.reads);assert.equal(f.calls.writes,1);assert.equal(f.calls.removes,0);
 const g=await setup(t);await assert.rejects(g.repository.register(g.h.actors['adjuster-a'],g.input),code('LOGO_ASSET_DENIED'));assert.equal(g.calls.connects,0);assert.equal(g.calls.writes,0);
});
test('source/actor/reference snapshots survive caller mutation across first await',async t=>{
 const f=await setup(t),actor={...f.actor},input={...f.input,bytes:Buffer.from(f.input.bytes)},before=Buffer.from(input.bytes),pending=f.repository.register(actor,input);actor.agencyId=randomUUID();actor.id=randomUUID();input.key=randomUUID();input.settingsVersion=999;input.bytes.fill(1);const asset=await pending;assert.equal((await f.lookup()).asset.id,asset.id);const[file]=await f.files();assert.deepEqual(await readFile(path.join(f.root,file)),prepareAgencyLogoPng(before).bytes);
});
test('stale settings reject before raster parsing/storage while historical recovery survives settings change',async t=>{
 const f=await setup(t);await admin.query('UPDATE agencies SET settings_version=2 WHERE id=$1',[f.actor.agencyId]);await assert.rejects(f.repository.register(f.actor,{...f.input,bytes:Buffer.from('unsupported synthetic raster')}),code('LOGO_ASSET_STALE'));assert.equal(f.calls.writes,0);
 const g=await setup(t),asset=await g.repository.register(g.actor,g.input);await admin.query('UPDATE agencies SET settings_version=2 WHERE id=$1',[g.actor.agencyId]);assert.equal((await g.lookup()).asset.id,asset.id);assert.equal((await g.repository.register(g.actor,g.input)).id,asset.id);assert.equal(g.calls.writes,1);
});
test('body/source DTOs are closed, reject accessors without executing them and never trust caller tenant/clean/URL',async t=>{
 const f=await setup(t);let called=0;for(const extra of [{agencyId:randomUUID()},{scanStatus:'clean'},{storageKey:'https://example.invalid/logo'},{profile:'caller-profile'}])await assert.rejects(f.repository.register(f.actor,{...f.input,...extra}),code('LOGO_ASSET_INPUT'));const getter={key:f.input.key,settingsVersion:1,get bytes(){called++;return f.input.bytes;}};await assert.rejects(f.repository.register(f.actor,getter),code('LOGO_ASSET_INPUT'));assert.equal(called,0);for(const extra of [{bytes:f.input.bytes},{sourceSha256:'bad'},{sourceByteSize:0}])await assert.rejects(f.repository.lookupCreation(f.actor,{...f.ref,...extra}),code('LOGO_ASSET_INPUT'));assert.equal(f.calls.connects,0);
});
test('unsupported raster cannot reach storage or SQL intake; stable errors do not reflect source',async t=>{
 const f=await setup(t);await assert.rejects(f.repository.register(f.actor,{...f.input,bytes:Buffer.from('<svg>synthetic-private-name</svg>')}),e=>e.code==='LOGO_ASSET_IMAGE_INVALID'&&!e.message.includes('synthetic-private'));assert.equal(f.calls.writes,0);assert.equal((await f.rows()).length,0);assert.equal((await f.audit()).length,0);
});
test('actor-owned nonce lookup and foreign agency cannot borrow another intake',async t=>{
 const f=await setup(t),asset=await f.repository.register(f.actor,f.input),other={...f.h.actors['assistant-a'],role:'agency_admin'};await admin.query("UPDATE memberships SET role='agency_admin' WHERE id=$1",[other.membershipId]);assert.equal((await f.repository.lookupCreation(other,f.ref)).state,'unknown');assert.equal((await f.repository.cancelCreation(other,f.ref)).state,'cancelled');assert.equal((await f.lookup()).asset.id,asset.id);const g=await setup(t);assert.equal((await g.repository.lookupCreation(g.actor,f.ref)).state,'unknown');assert.equal(f.calls.writes,1);
});
test('branding logo namespace stays excluded from generic orphan reconciliation even after grace expiry',async t=>{
 const f=await setup(t);await f.repository.register(f.actor,f.input);const[file]=await f.files(),old=new Date(Date.now()-3*86400000);await utimes(path.join(f.root,file),old,old);const plan=await reconcilePrivateStorage({root:f.root,referencedKeys:[],now:Date.now(),apply:false});assert.equal(plan.candidates.length,0);assert.equal((await f.lookup()).state,'committed');assert.equal((await f.files()).length,1);
});
test('lost cancellation COMMIT ACK preserves durable future fence and never creates an object',async t=>{
 const f=await setup(t);f.setFault('commit');await assert.rejects(f.repository.cancelCreation(f.actor,f.ref),code('LOGO_ASSET_OUTCOME_UNCERTAIN'));assert.deepEqual(await f.lookup(),{state:'cancelled',asset:null});await assert.rejects(f.repository.register(f.actor,f.input),code('LOGO_ASSET_CANCELLED'));assert.equal(f.calls.writes,0);assert.equal(f.calls.reads,0);assert.equal(f.calls.removes,0);assert.equal((await f.audit()).length,1);assert.equal((await f.files()).length,0);
});
test('intake quota is checked before raster processing or storage and does not consume another audit',async t=>{
 const f=await setup(t);for(let i=0;i<64;i++)await f.repository.register(f.actor,{...f.input,key:randomUUID()});assert.equal(f.calls.writes,64);await assert.rejects(f.repository.register(f.actor,{...f.input,key:randomUUID(),bytes:Buffer.from('unsupported synthetic raster')}),code('LOGO_ASSET_QUOTA_ASSETS'));assert.equal(f.calls.writes,64);assert.equal((await f.files()).length,64);assert.equal((await f.rows()).length,64);assert.equal((await f.audit()).length,64);
});
