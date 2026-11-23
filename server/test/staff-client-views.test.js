import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import pg from 'pg';
import { buildApp } from '../app.js';
import { assertOcsTestDatabaseUrl, localAdminDatabaseUrl, localAppDatabaseUrl } from '../db/local-config.js';
import { validateStaffClientViewConfiguration } from '../../packages/ocs-domain/src/staff-client-views.js';
const pool=new pg.Pool({connectionString:assertOcsTestDatabaseUrl(localAppDatabaseUrl(),'ocs_app').href,max:3});
const admin=new pg.Pool({connectionString:assertOcsTestDatabaseUrl(localAdminDatabaseUrl(),'ocs_admin').href,max:1});
const agency='11111111-1111-4111-8111-111111111111',foreign='11111111-1111-4111-8111-222222222222';
let owner,other,foreignOwner;
const config=()=>validateStaffClientViewConfiguration({schemaVersion:1,q:'Synthetic',status:'all',sort:'name_asc',columns:['displayName','status']});
const hash=s=>createHash('sha256').update(s).digest('hex');
async function scoped(member,fn,agencyId=member.agency_id){const db=await pool.connect();try{await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agencyId,member.user_id]);const value=await fn(db);await db.query('COMMIT');return value;}catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}}
async function insert(member,{id=randomUUID(),nonce=randomUUID(),configuration=config(),name='Synthetic view',ownerId=member.id,ownerActor=member.user_id}={}){return scoped(member,db=>db.query(`INSERT INTO staff_client_views(agency_id,id,owner_membership_id,owner_actor_id,name,configuration,creation_key_hash,creation_request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,[member.agency_id,id,ownerId,ownerActor,name,configuration,hash(nonce),hash('synthetic request')]).then(r=>r.rows[0]));}
before(async()=>{const rows=(await admin.query("SELECT agency_id,id,user_id,role FROM memberships WHERE status='active' AND agency_id=ANY($1::uuid[]) ORDER BY id",[[agency,foreign]])).rows;owner=rows.find(r=>r.agency_id===agency&&r.role==='agency_admin');other=rows.find(r=>r.agency_id===agency&&r.role==='adjuster');foreignOwner=rows.find(r=>r.agency_id===foreign);assert.ok(owner&&other&&foreignOwner);const identity=(await pool.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];assert.deepEqual(identity,{rolsuper:false,rolbypassrls:false});});
after(async()=>{await pool.end();await admin.end();});
test('personal client view schema isolates another member, tenant and forged ownership under forced RLS',async()=>{
 const row=await insert(owner);assert.equal(row.version,1);
 for(const member of [other,foreignOwner])assert.equal((await scoped(member,db=>db.query('SELECT * FROM staff_client_views WHERE id=$1',[row.id]))).rowCount,0);
 assert.equal((await scoped(owner,db=>db.query('SELECT * FROM staff_client_views WHERE id=$1',[row.id]),foreign)).rowCount,0);
 await assert.rejects(insert(owner,{ownerId:other.id,ownerActor:other.user_id}),e=>e.code==='42501');
 await assert.rejects(insert(owner,{ownerId:other.id}),e=>e.code==='42501');
 const flags=(await admin.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='staff_client_views'::regclass")).rows[0];assert.deepEqual(flags,{relrowsecurity:true,relforcerowsecurity:true});
});
test('personal client view SQL validation rejects malformed or unsupported configuration and unbounded names',async()=>{
 const invalid=[null,[],{...config(),columns:['mortgage']},{...config(),columns:['status','status']},{...config(),cursor:'private'},{...config(),status:7},{...config(),q:'Synthetic\n'},{...config(),q:'x'.repeat(101)},{...config(),ownerMembershipId:'forged'},{...config(),schemaVersion:3},{...config(),columns:[null]}];
 for(const configuration of invalid)await assert.rejects(insert(owner,{configuration}),e=>e.code==='23514');
 for(const name of ['', ' ', 'Synthetic\n','x'.repeat(81)])await assert.rejects(insert(owner,{name}),e=>e.code==='23514');
});
test('personal client view version and tombstone preserve spent nonce while erasing private configuration',async()=>{
 const nonce=randomUUID(),row=await insert(owner,{nonce});
 await assert.rejects(scoped(owner,db=>db.query("UPDATE staff_client_views SET name='Changed' WHERE id=$1",[row.id])),e=>e.code==='23514');
 await assert.rejects(scoped(owner,db=>db.query('UPDATE staff_client_views SET owner_membership_id=$2,version=version+1 WHERE id=$1',[row.id,other.id])),e=>e.code==='23514'||e.code==='42501');
 const update=await scoped(owner,db=>db.query("UPDATE staff_client_views SET name='Changed',version=version+1 WHERE id=$1 AND version=1 RETURNING version",[row.id]));assert.equal(update.rows[0].version,2);
 assert.equal((await scoped(owner,db=>db.query("UPDATE staff_client_views SET name='Stale',version=version+1 WHERE id=$1 AND version=1",[row.id]))).rowCount,0);
 await scoped(owner,db=>db.query("UPDATE staff_client_views SET name=NULL,configuration=NULL,status='deleted',version=version+1 WHERE id=$1 AND version=2",[row.id]));
 const tombstone=(await scoped(owner,db=>db.query('SELECT name,configuration,status,version FROM staff_client_views WHERE id=$1',[row.id]))).rows[0];assert.deepEqual(tombstone,{name:null,configuration:null,status:'deleted',version:3});
 await assert.rejects(insert(owner,{nonce}),e=>e.code==='23505');
 await assert.rejects(scoped(owner,db=>db.query("UPDATE staff_client_views SET status='active',name='Resurrected',configuration=$2,version=version+1 WHERE id=$1",[row.id,config()])),e=>e.code==='23514');
 await assert.rejects(scoped(owner,db=>db.query('DELETE FROM staff_client_views WHERE id=$1',[row.id])),e=>e.code==='42501');
});
test('personal client view access follows current membership and clients.read revocation without granting access',async()=>{
 const row=await insert(other);const prior=(await admin.query('SELECT capabilities FROM agency_role_capabilities WHERE agency_id=$1 AND role=$2',[agency,other.role])).rows[0];assert.ok(prior.capabilities.includes('clients.read'));
 try{await admin.query("UPDATE agency_role_capabilities SET capabilities=array_remove(capabilities,'clients.read'),version=version+1 WHERE agency_id=$1 AND role=$2",[agency,other.role]);assert.equal((await scoped(other,db=>db.query('SELECT * FROM staff_client_views WHERE id=$1',[row.id]))).rowCount,0);await assert.rejects(insert(other),e=>e.code==='42501');}
 finally{await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[agency,other.role,prior.capabilities]);}
 try{await admin.query("UPDATE memberships SET status='suspended' WHERE agency_id=$1 AND id=$2",[agency,other.id]);assert.equal((await scoped(other,db=>db.query('SELECT * FROM staff_client_views WHERE id=$1',[row.id]))).rowCount,0);}
 finally{await admin.query("UPDATE memberships SET status='active' WHERE agency_id=$1 AND id=$2",[agency,other.id]);}
});
test('personal client view active class hold blocks update and data erasure',async()=>{
 const row=await insert(owner),hold=randomUUID();
 await admin.query("INSERT INTO agency_retention_holds(id,agency_id,data_class,reference,created_by) VALUES($1,$2,'staff_client_view','Synthetic local test',$3)",[hold,agency,owner.user_id]);
 try{await assert.rejects(scoped(owner,db=>db.query("UPDATE staff_client_views SET name=NULL,configuration=NULL,status='deleted',version=version+1 WHERE id=$1",[row.id])),e=>e.code==='23514');assert.equal((await scoped(owner,db=>db.query('SELECT configuration FROM staff_client_views WHERE id=$1',[row.id]))).rows[0].configuration.q,'Synthetic');}
 finally{await admin.query("UPDATE agency_retention_holds SET status='released',version=version+1,released_at=clock_timestamp(),released_by=$3 WHERE agency_id=$1 AND id=$2",[agency,hold,owner.user_id]);}
 await scoped(owner,db=>db.query("UPDATE staff_client_views SET name=NULL,configuration=NULL,status='deleted',version=version+1 WHERE id=$1",[row.id]));
});
test('personal client view erasure waits for an uncommitted class hold and then preserves configuration',async()=>{
 const row=await insert(owner),hold=randomUUID(),holder=await admin.connect(),writer=await pool.connect();let pending;
 try{
  await holder.query('BEGIN');await holder.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[agency+':staff_client_view']);
  await holder.query("INSERT INTO agency_retention_holds(id,agency_id,data_class,reference,created_by) VALUES($1,$2,'staff_client_view','Synthetic concurrent hold',$3)",[hold,agency,owner.user_id]);
  await writer.query('BEGIN');await writer.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agency,owner.user_id]);const pid=(await writer.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  pending=writer.query("UPDATE staff_client_views SET name=NULL,configuration=NULL,status='deleted',version=version+1 WHERE id=$1",[row.id]).then(()=>({ok:true}),error=>({ok:false,code:error.code}));
  let waiting=false;
  for(let i=0;i<100&&!waiting;i++){waiting=(await holder.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND wait_event_type='Lock' AND wait_event='advisory') AS waiting",[pid])).rows[0].waiting;if(!waiting)await new Promise(r=>setTimeout(r,10));}
  assert.equal(waiting,true,'the live mutation must be observed waiting on the hold lock');
  await holder.query('COMMIT');assert.deepEqual(await pending,{ok:false,code:'23514'});await writer.query('ROLLBACK');
  assert.equal((await scoped(owner,db=>db.query('SELECT configuration FROM staff_client_views WHERE id=$1',[row.id]))).rows[0].configuration.q,'Synthetic');
 }finally{await holder.query('ROLLBACK');await writer.query('ROLLBACK');if(pending)await pending;holder.release();writer.release();await admin.query("UPDATE agency_retention_holds SET status='released',version=version+1,released_at=clock_timestamp(),released_by=$3 WHERE agency_id=$1 AND id=$2 AND status='active'",[agency,hold,owner.user_id]);}
});
test('personal client view quota serializes concurrent inserts at the last available slot',async()=>{
 const current=Number((await scoped(owner,db=>db.query("SELECT count(*) FROM staff_client_views WHERE status='active'"))).rows[0].count);
 for(let i=current;i<99;i++)await insert(owner);
 const results=await Promise.allSettled([insert(owner),insert(owner)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(results.filter(r=>r.status==='rejected'&&r.reason.code==='23514').length,1);
 assert.equal(Number((await scoped(owner,db=>db.query("SELECT count(*) FROM staff_client_views WHERE status='active'"))).rows[0].count),100);
 const row=(await scoped(owner,db=>db.query("SELECT id FROM staff_client_views WHERE status='active' LIMIT 1"))).rows[0];
 await scoped(owner,db=>db.query("UPDATE staff_client_views SET name=NULL,configuration=NULL,status='deleted',version=version+1 WHERE id=$1",[row.id]));await insert(owner);
});

test('Admin HTTP hold lifecycle recognizes the new personal view class and protects its SQL erasure',async()=>{
 const app=await buildApp({pool,documentRoot:process.env.OCS_LOCAL_DOCUMENT_ROOT,globalRateLimitMax:10000}),row=await insert(other);let holdId;
 const headers={'x-ocs-demo-actor':'admin-a'},keyed=()=>({...headers,'idempotency-key':randomUUID()});
 try{
  const response=await app.inject({method:'POST',url:'/v1/agency/retention-holds',headers:keyed(),payload:{dataClass:'staff_client_view',reference:'Synthetic view hold'}});
  assert.equal(response.statusCode,201,response.body);holdId=response.json().id;assert.equal(response.json().dataClass,'staff_client_view');
  const listed=await app.inject({method:'GET',url:'/v1/agency/retention-holds?status=active',headers});assert.equal(listed.statusCode,200,listed.body);assert.ok(listed.json().items.some(item=>item.id===holdId));
  await assert.rejects(scoped(other,db=>db.query("UPDATE staff_client_views SET name=NULL,configuration=NULL,status='deleted',version=version+1 WHERE id=$1",[row.id])),e=>e.code==='23514');
  const released=await app.inject({method:'PATCH',url:`/v1/agency/retention-holds/${holdId}/release`,headers:{...keyed(),'if-match':'"1"'},payload:{}});assert.equal(released.statusCode,200,released.body);assert.equal(released.json().version,2);
  await scoped(other,db=>db.query("UPDATE staff_client_views SET name=NULL,configuration=NULL,status='deleted',version=version+1 WHERE id=$1",[row.id]));
 }finally{if(holdId)await admin.query("UPDATE agency_retention_holds SET status='released',version=version+1,released_at=clock_timestamp(),released_by=$3 WHERE agency_id=$1 AND id=$2 AND status='active'",[agency,holdId,owner.user_id]);await app.close();}
});

async function fence(member,key=randomUUID(),{ownerId=member.id,actor=member.user_id}={}){return scoped(member,db=>db.query('INSERT INTO staff_client_view_creation_cancellations(id,agency_id,owner_membership_id,owner_actor_id,key_hash) VALUES($1,$2,$3,$4,$5) RETURNING *',[randomUUID(),member.agency_id,ownerId,actor,hash(key)]).then(r=>r.rows[0]));}
test('personal Client preference needs clients.read only, and direct RLS rejects a revoked principal',async()=>{
 const prior=(await admin.query('SELECT capabilities FROM agency_role_capabilities WHERE agency_id=$1 AND role=$2',[agency,other.role])).rows[0];
 try{await admin.query("UPDATE agency_role_capabilities SET capabilities=array_remove(array_remove(capabilities,'claims.read'),'clients.write'),version=version+1 WHERE agency_id=$1 AND role=$2",[agency,other.role]);const row=await insert(other);assert.equal((await scoped(other,db=>db.query('SELECT id FROM staff_client_views WHERE id=$1',[row.id]))).rowCount,1);
  await admin.query("UPDATE auth_principals SET status='revoked' WHERE id=$1",[other.user_id]);assert.equal((await scoped(other,db=>db.query('SELECT id FROM staff_client_views WHERE id=$1',[row.id]))).rowCount,0);await assert.rejects(insert(other),e=>e.code==='42501');
 }finally{await admin.query("UPDATE auth_principals SET status='active' WHERE id=$1",[other.user_id]);await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[agency,other.role,prior.capabilities]);}
});
test('personal Client cancellation fence is minimal, forced own-member RLS and app append-only',async()=>{
 const key=randomUUID(),row=await fence(other,key);assert.deepEqual(Object.keys(row).sort(),['agency_id','created_at','id','key_hash','owner_actor_id','owner_membership_id']);assert.equal(row.key_hash,hash(key));
 for(const actor of [owner,foreignOwner])assert.equal((await scoped(actor,db=>db.query('SELECT * FROM staff_client_view_creation_cancellations WHERE id=$1',[row.id]))).rowCount,0);
 await assert.rejects(fence(other,randomUUID(),{ownerId:owner.id,actor:owner.user_id}),e=>e.code==='42501');
 for(const command of ['UPDATE staff_client_view_creation_cancellations SET created_at=clock_timestamp() WHERE id=$1','DELETE FROM staff_client_view_creation_cancellations WHERE id=$1'])await assert.rejects(scoped(other,db=>db.query(command,[row.id])),e=>e.code==='42501');
 await assert.rejects(insert(other,{nonce:key}),e=>e.code==='23514');const createdKey=randomUUID();await insert(other,{nonce:createdKey});await assert.rejects(fence(other,createdKey),e=>e.code==='23514');
});
test('personal Client create and fence exclude each other in both observed SQL nonce-lock orders',async()=>{
 for(const order of ['create-first','fence-first']){
  const key=randomUUID(),first=await pool.connect(),second=await pool.connect();let pending;
  const create=db=>db.query('INSERT INTO staff_client_views(agency_id,id,owner_membership_id,owner_actor_id,name,configuration,creation_key_hash,creation_request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[agency,randomUUID(),other.id,other.user_id,'Synthetic nonce race',config(),hash(key),hash('synthetic request')]);
  const cancel=db=>db.query('INSERT INTO staff_client_view_creation_cancellations(id,agency_id,owner_membership_id,owner_actor_id,key_hash) VALUES($1,$2,$3,$4,$5)',[randomUUID(),agency,other.id,other.user_id,hash(key)]);
  try{for(const db of [first,second]){await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agency,other.user_id]);}
   await (order==='create-first'?create(first):cancel(first));const pid=(await second.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;pending=(order==='create-first'?cancel(second):create(second)).then(()=>({ok:true}),e=>({ok:false,code:e.code}));let waiting=false;
   for(let n=0;n<150&&!waiting;n++){await admin.query('SELECT pg_stat_clear_snapshot()');waiting=(await admin.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND wait_event_type='Lock' AND wait_event='advisory') waiting",[pid])).rows[0].waiting;if(!waiting)await new Promise(r=>setTimeout(r,10));}
   assert.equal(waiting,true,order+' must wait on the shared SQL nonce lock');await first.query('COMMIT');assert.deepEqual(await pending,{ok:false,code:'23514'});await second.query('ROLLBACK');
  }finally{await first.query('ROLLBACK');await second.query('ROLLBACK');if(pending)await pending;first.release();second.release();}
 }
});
test('personal Client audit event review admits only empty changes and shares the existing own-Staff membership lock semantics',async()=>{
 for(const event of ['created','updated','deleted','creation_intent_cancelled']){
  const type='staff_client_view.'+event;const row=(await admin.query('SELECT public.ocs_audit_event_type_is_reviewed($1) reviewed,public.ocs_audit_event_shape_is_safe($1,$2::jsonb) safe,public.ocs_audit_changes_are_safe($1,$3::jsonb) private_safe',[type,{}, {name:'PRIVATE SYNTHETIC',q:'private query'}])).rows[0];assert.deepEqual(row,{reviewed:true,safe:true,private_safe:false});
 }
 assert.equal((await scoped(other,db=>db.query('SELECT public.app_lock_personal_claim_view_member($1,$2) allowed',[other.id,other.role]))).rows[0].allowed,true);assert.equal((await scoped(other,db=>db.query('SELECT public.app_lock_personal_claim_view_member($1,$2) allowed',[owner.id,owner.role]))).rows[0].allowed,false);
});
