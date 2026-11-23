import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {fixture,pool,admin} from './staff-shared-view-api-fixture.js';
const hash=v=>createHash('sha256').update(v).digest('hex');
const err=code=>e=>e.code===code;
async function waitForLock(pid){const deadline=Date.now()+3000;while(Date.now()<deadline){if((await admin.query("SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1",[pid])).rows[0]?.wait_event_type==='Lock')return;await new Promise(resolve=>setTimeout(resolve,10));}assert.fail('Expected actual PostgreSQL lock wait was not observed.');}
async function setup(t){const h=await fixture(t,{seedViews:false});return{h,actor:h.actors['admin-a']};}
async function begin(actor,isolation='READ COMMITTED'){const db=await pool.connect();await db.query('BEGIN ISOLATION LEVEL '+isolation);await db.query("SET LOCAL statement_timeout='5s'");await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[actor.agencyId,actor.id]);return db;}
async function tx(actor,fn){const db=await begin(actor);try{const out=await fn(db);await db.query('COMMIT');return out;}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}}
function input(actor,{id=randomUUID(),version=1,settings=1,key=hash(randomUUID()),request=hash('synthetic-canonical-request'),agency=actor.agencyId,createdBy=actor.id,member=actor.membershipId,role=actor.role,...extra}={}){const sha=hash('synthetic-canonical-png');return{agency,id,version,settings,sha,bytes:128,width:2,height:2,media:'image/png',profile:'ocs-agency-logo-static-png-v1',storage:`${agency}/branding/logos/${id}/${sha}.quarantine`,createdBy,member,role,key,request,...extra};}
async function insert(db,r){return db.query(`INSERT INTO agency_logo_assets(agency_id,id,asset_version,expected_settings_version,content_sha256,byte_size,width,height,media_type,image_profile,storage_key,created_by,created_by_membership,created_by_role,creation_key_hash,creation_request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id,status,scan_status`,[r.agency,r.id,r.version,r.settings,r.sha,r.bytes,r.width,r.height,r.media,r.profile,r.storage,r.createdBy,r.member,r.role,r.key,r.request]);}
const outcome=(db,actor,r,cancel=false)=>db.query('SELECT app_agency_logo_creation_outcome($1,$2,$3,$4,$5,$6) state',[actor.membershipId,actor.role,r.key,r.request,r.settings,cancel]).then(v=>v.rows[0].state);
const audits=async actor=>(await admin.query("SELECT event_type,changes FROM audit_events WHERE agency_id=$1 AND event_type LIKE 'agency.logo.%' ORDER BY occurred_at,id",[actor.agencyId])).rows;
test('real app-role intake remains private pending/quarantined with one minimal atomic audit and no ClaimDocument',async t=>{
 const{actor}=await setup(t),r=input(actor);assert.equal(await tx(actor,db=>outcome(db,actor,r)),'unknown');const inserted=await tx(actor,db=>insert(db,r));assert.deepEqual(inserted.rows,[{id:r.id,status:'quarantined',scan_status:'pending'}]);assert.equal(await tx(actor,db=>outcome(db,actor,r)),'committed');assert.deepEqual(await audits(actor),[{event_type:'agency.logo.quarantined',changes:{}}]);assert.equal((await admin.query('SELECT count(*)::int n FROM documents WHERE agency_id=$1',[actor.agencyId])).rows[0].n,0);assert.equal((await admin.query('SELECT count(*)::int n FROM document_template_source_assets WHERE agency_id=$1',[actor.agencyId])).rows[0].n,0);
});
test('nonce and payload/version identity survive settings changes; new stale insert is rejected',async t=>{
 const{actor}=await setup(t),r=input(actor);await tx(actor,db=>insert(db,r));await admin.query('UPDATE agencies SET settings_version=2 WHERE id=$1',[actor.agencyId]);assert.equal(await tx(actor,db=>outcome(db,actor,r,true)),'committed');assert.equal(await tx(actor,db=>outcome(db,actor,{...r,request:hash('changed')})),'conflict');assert.equal(await tx(actor,db=>outcome(db,actor,{...r,settings:2})),'conflict');await assert.rejects(tx(actor,db=>insert(db,input(actor,{version:2}))),err('23514'));await tx(actor,db=>insert(db,input(actor,{version:2,settings:2})));assert.equal((await audits(actor)).length,2);await assert.rejects(tx(actor,db=>insert(db,{...r,id:randomUUID(),version:3,settings:2})),err('23514'));
});
test('future fence is actor-owned, idempotent and survives settings change without mutating committed intake',async t=>{
 const{actor}=await setup(t),r=input(actor);assert.equal(await tx(actor,db=>outcome(db,actor,r,true)),'cancelled');assert.equal(await tx(actor,db=>outcome(db,actor,r,true)),'cancelled');await admin.query('UPDATE agencies SET settings_version=2 WHERE id=$1',[actor.agencyId]);assert.equal(await tx(actor,db=>outcome(db,actor,r)),'cancelled');assert.equal(await tx(actor,db=>outcome(db,actor,{...r,request:hash('changed')})),'conflict');await assert.rejects(tx(actor,db=>insert(db,r)),err('23514'));assert.deepEqual(await audits(actor),[{event_type:'agency.logo.creation_cancelled',changes:{}}]);
});
test('current authority rejects non-Admin and stale roles/membership/principal/agency; access.manage is not delegatable',async t=>{
 for(const condition of ['adjuster','role','membership','principal','agency']){
  const{actor,h}=await setup(t);let who=actor;if(condition==='adjuster'){who=h.actors['adjuster-a'];await assert.rejects(admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['agency.access.manage'],version=version+1 WHERE agency_id=$1 AND role='adjuster'",[actor.agencyId]),err('23514'));}
  if(condition==='role')await admin.query("UPDATE memberships SET role='adjuster' WHERE id=$1",[actor.membershipId]);
  if(condition==='membership')await admin.query("UPDATE memberships SET status='suspended' WHERE id=$1",[actor.membershipId]);
  if(condition==='principal')await admin.query("UPDATE auth_principals SET status='suspended' WHERE id=$1",[actor.id]);
  if(condition==='agency')await admin.query("UPDATE agencies SET status='suspended' WHERE id=$1",[actor.agencyId]);
  const r=input(who);assert.equal(await tx(who,db=>outcome(db,who,r,true)),'denied',condition);await assert.rejects(tx(who,db=>insert(db,r)),err('42501'));assert.equal((await audits(actor)).length,0);
 }
});
test('FORCE RLS isolates agencies and non-Admin reads, and forged actor/member cannot intake',async t=>{
 const a=await setup(t),b=await setup(t),r=input(a.actor);await tx(a.actor,db=>insert(db,r));assert.equal((await tx(b.actor,db=>db.query('SELECT id FROM agency_logo_assets'))).rows.length,0);assert.equal((await tx(a.h.actors['adjuster-a'],db=>db.query('SELECT id FROM agency_logo_assets'))).rows.length,0);await assert.rejects(tx(b.actor,db=>insert(db,input(b.actor,{agency:a.actor.agencyId}))),err('42501'));await assert.rejects(tx(a.actor,db=>insert(db,input(a.actor,{version:2,createdBy:b.actor.id}))),err('42501'));await assert.rejects(tx(a.actor,db=>insert(db,input(a.actor,{version:2,member:b.actor.membershipId}))),err('42501'));const forced=await admin.query("SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class WHERE relname IN ('agency_logo_assets','agency_logo_creation_fences')");assert.equal(forced.rows.length,2);assert.ok(forced.rows.every(r=>r.relrowsecurity&&r.relforcerowsecurity));
});
test('app cannot update/delete/truncate assets/fences or assume the sealed transition role; owner changes hit immutable triggers',async t=>{
 const{actor}=await setup(t),r=input(actor);await tx(actor,db=>insert(db,r));for(const sql of ["UPDATE agency_logo_assets SET scan_status='clean'",'DELETE FROM agency_logo_assets','TRUNCATE agency_logo_assets','SELECT * FROM agency_logo_creation_fences','SET LOCAL ROLE ocs_agency_logo_intent_transition'])await assert.rejects(tx(actor,db=>db.query(sql)),err('42501'));await assert.rejects(admin.query('UPDATE agency_logo_assets SET width=3 WHERE agency_id=$1',[actor.agencyId]),err('23514'));await assert.rejects(admin.query('DELETE FROM agency_logo_assets WHERE agency_id=$1',[actor.agencyId]),err('23514'));const role=(await admin.query("SELECT rolcanlogin,rolsuper,rolbypassrls FROM pg_roles WHERE rolname='ocs_agency_logo_intent_transition'")).rows[0];assert.deepEqual(role,{rolcanlogin:false,rolsuper:false,rolbypassrls:false});
});
test('constraints forbid paths/formats/profile/dimensions/size substitutions and rollback leaves no receipt or audit',async t=>{
 const{actor}=await setup(t);for(const bad of [{storage:'https://example.invalid/logo.png'},{profile:'caller-clean'},{media:'image/svg+xml'},{width:0},{height:1025},{bytes:262145},{sha:'x'.repeat(64)}])await assert.rejects(tx(actor,db=>insert(db,input(actor,bad))),err('23514'));assert.equal((await audits(actor)).length,0);const r=input(actor);await assert.rejects(tx(actor,async db=>{await insert(db,r);throw Error('synthetic rollback');}),/synthetic rollback/);assert.equal(await tx(actor,db=>outcome(db,actor,r)),'unknown');assert.equal((await audits(actor)).length,0);
});
test('concurrent insert holds agency lock so cancellation after commit sees committed once',async t=>{
 const{actor}=await setup(t),r=input(actor),db=await begin(actor);let done=false,pending,entered;const ready=new Promise(resolve=>entered=resolve);
 try{await insert(db,r);pending=tx(actor,async second=>{entered(second.processID);const v=await outcome(second,actor,r,true);done=true;return v;});await waitForLock(await ready);assert.equal(done,false);await db.query('COMMIT');assert.equal(await pending,'committed');assert.equal((await audits(actor)).length,1);}finally{await db.query('ROLLBACK');db.release();if(pending)await pending.catch(()=>{});}
});
test('concurrent cancellation holds agency lock and prevents later insert even after fence ACK loss',async t=>{
 const{actor}=await setup(t),r=input(actor),db=await begin(actor);let pending,entered;const ready=new Promise(resolve=>entered=resolve);
 try{assert.equal(await outcome(db,actor,r,true),'cancelled');pending=tx(actor,second=>{entered(second.processID);return insert(second,r);});const observed=pending.then(()=>null,e=>e);await waitForLock(await ready);await db.query('COMMIT');assert.equal((await observed).code,'23514');assert.equal(await tx(actor,second=>outcome(second,actor,r)),'cancelled');assert.equal((await audits(actor)).length,1);}finally{await db.query('ROLLBACK');db.release();if(pending)await pending.catch(()=>{});}
});
test('fence and intake budgets are enforced in PostgreSQL and refused rows never audit',async t=>{
 const{actor}=await setup(t);for(let i=0;i<128;i++)assert.equal(await tx(actor,db=>outcome(db,actor,input(actor),true)),'cancelled');assert.equal(await tx(actor,db=>outcome(db,actor,input(actor),true)),'quota_actor');for(let i=1;i<=64;i++)await tx(actor,db=>insert(db,input(actor,{version:i})));await assert.rejects(tx(actor,db=>insert(db,input(actor,{version:65}))),err('23514'));assert.equal((await audits(actor)).length,192);
});
test('non-read-committed isolation cannot claim authority or record an intake',async t=>{
 const{actor}=await setup(t),r=input(actor),db=await begin(actor,'REPEATABLE READ');try{assert.equal(await outcome(db,actor,r,true),'denied');await db.query('COMMIT');}finally{await db.query('ROLLBACK');db.release();}assert.equal((await audits(actor)).length,0);
});

test('membership revocation waits for an authorized intake and then denies even exact committed lookup',async t=>{
 const{actor}=await setup(t),r=input(actor),db=await begin(actor),revoker=await admin.connect();let pending;
 try{await insert(db,r);pending=revoker.query("UPDATE memberships SET status='suspended' WHERE id=$1",[actor.membershipId]);const observed=pending.then(()=>null,e=>e);await waitForLock(revoker.processID);await db.query('COMMIT');assert.equal(await observed,null);assert.equal(await tx(actor,second=>outcome(second,actor,r)),'denied');assert.equal((await audits(actor)).length,1);}finally{await db.query('ROLLBACK');db.release();if(pending)await pending.catch(()=>{});revoker.release();}
});
test('malformed creation references cannot consume nonce or audit',async t=>{
 const{actor}=await setup(t),r=input(actor);for(const bad of [{key:'bad'},{request:'bad'},{settings:0},{settings:null}])await assert.rejects(tx(actor,db=>outcome(db,actor,{...r,...bad},true)),err('22023'));assert.equal(await tx(actor,db=>outcome(db,actor,r)),'unknown');assert.equal((await audits(actor)).length,0);
});
