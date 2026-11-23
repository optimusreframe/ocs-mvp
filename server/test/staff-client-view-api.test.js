import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import pg from 'pg';
import { buildApp } from '../app.js';
import { createOpaqueSessionToken } from '../auth/session-cookie.js';
import { demoActors } from '../actors.js';
import { assertOcsTestDatabaseUrl, localAdminDatabaseUrl, localAppDatabaseUrl } from '../db/local-config.js';
const pool=new pg.Pool({connectionString:assertOcsTestDatabaseUrl(localAppDatabaseUrl(),'ocs_app').href,max:5,application_name:'ocs-personal-view-api'});
const admin=new pg.Pool({connectionString:assertOcsTestDatabaseUrl(localAdminDatabaseUrl(),'ocs_admin').href,max:2});
const app=await buildApp({pool,documentRoot:process.env.OCS_LOCAL_DOCUMENT_ROOT,globalRateLimitMax:10000});
const actor=demoActors['adjuster-a'],agency=actor.agencyId,base='/v1/client-views';
const headers=(who='adjuster-a',key=null,version=null)=>({'x-ocs-demo-actor':who,...(key?{'idempotency-key':key}:{}),...(version===null?{}:{'if-match':`"${version}"`})});
const body=(name='Synthetic private view')=>({name,configuration:{schemaVersion:1,q:'Synthetic search',status:'active',sort:'name_asc',columns:['displayName','status']}});
const create=(payload=body(),who='adjuster-a',key=randomUUID())=>app.inject({method:'POST',url:base,headers:headers(who,key),payload});
const sha=s=>createHash('sha256').update(s).digest('hex');
before(async()=>{await app.ready();});after(async()=>{await app.close();await pool.end();await admin.end();});
async function expire(key,operation='staff-client-view.create'){await admin.query('DELETE FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation=$3 AND idempotency_key=$4',[agency,actor.id,operation,sha(key)]);}

test('personal Client view API provides versioned CRUD with durable create replay and minimized audit/snapshots',async()=>{
 const key=randomUUID(),payload=body(),first=await create(payload,'adjuster-a',key);assert.equal(first.statusCode,201,first.body);const v=first.json();assert.equal(first.headers.etag,'"1"');assert.deepEqual(Object.keys(v).sort(),['configuration','createdAt','id','name','updatedAt','version']);
 const replay=await create(payload,'adjuster-a',key);assert.equal(replay.statusCode,201,replay.body);assert.equal(replay.json().id,v.id);
 const mismatch=await create(body('Other synthetic'),'adjuster-a',key);assert.equal(mismatch.statusCode,409,mismatch.body);
 await expire(key);const durable=await create(payload,'adjuster-a',key);assert.equal(durable.statusCode,201,durable.body);assert.equal(durable.json().id,v.id);
 const read=await app.inject({method:'GET',url:`${base}/${v.id}`,headers:headers()});assert.equal(read.statusCode,200,read.body);assert.equal(read.headers.etag,'"1"');
 const updateKey=randomUUID(),update=await app.inject({method:'PATCH',url:`${base}/${v.id}`,headers:headers('adjuster-a',updateKey,1),payload:body('Synthetic revised')});assert.equal(update.statusCode,200,update.body);assert.equal(update.json().version,2);
 const stale=await app.inject({method:'PATCH',url:`${base}/${v.id}`,headers:headers('adjuster-a',randomUUID(),1),payload:body('Synthetic stale')});assert.equal(stale.statusCode,412,stale.body);
 const latestReplay=await create(payload,'adjuster-a',key);assert.equal(latestReplay.statusCode,201,latestReplay.body);assert.equal(latestReplay.json().name,'Synthetic revised');assert.equal(latestReplay.json().version,2);
 const deleteKey=randomUUID(),removed=await app.inject({method:'DELETE',url:`${base}/${v.id}`,headers:headers('adjuster-a',deleteKey,2)});assert.equal(removed.statusCode,200,removed.body);assert.deepEqual(removed.json(),{id:v.id,status:'deleted',version:3});
 const deleteReplay=await app.inject({method:'DELETE',url:`${base}/${v.id}`,headers:headers('adjuster-a',deleteKey,2)});assert.equal(deleteReplay.statusCode,200,deleteReplay.body);assert.deepEqual(deleteReplay.json(),removed.json());
 assert.equal((await app.inject({method:'GET',url:`${base}/${v.id}`,headers:headers()})).statusCode,404);
 assert.equal((await app.inject({method:'DELETE',url:`${base}/${v.id}`,headers:headers('adjuster-a',randomUUID(),3)})).statusCode,404);
 await expire(key);const spent=await create(payload,'adjuster-a',key);assert.equal(spent.statusCode,404,spent.body);
 const oldUpdateReplay=await app.inject({method:'PATCH',url:`${base}/${v.id}`,headers:headers('adjuster-a',updateKey,1),payload:body('Synthetic revised')});assert.equal(oldUpdateReplay.statusCode,404,oldUpdateReplay.body);
 const listed=await app.inject({method:'GET',url:base,headers:headers()});assert.equal(listed.statusCode,200,listed.body);assert.ok(!listed.json().items.some(r=>r.id===v.id));
 const row=(await admin.query('SELECT name,configuration,status FROM staff_client_views WHERE agency_id=$1 AND id=$2',[agency,v.id])).rows[0];assert.deepEqual(row,{name:null,configuration:null,status:'deleted'});
 const audits=(await admin.query("SELECT event_type,changes FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type LIKE 'staff_client_view.%' ORDER BY occurred_at",[agency,v.id])).rows;assert.deepEqual(audits.map(r=>r.event_type),['staff_client_view.created','staff_client_view.updated','staff_client_view.deleted']);assert.ok(audits.every(r=>JSON.stringify(r.changes)==='{}'));
 const snapshots=(await admin.query("SELECT response_body FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation LIKE 'staff-client-view.%' AND response_body->>'id'=$3",[agency,actor.id,v.id])).rows;assert.ok(snapshots.length>=2);assert.ok(snapshots.every(r=>JSON.stringify(r.response_body)===JSON.stringify({id:v.id})));
});
test('personal Client view API rejects authority payloads and requires clients.read without claims.read or clients.write',async()=>{
 for(const payload of [{...body(),ownerMembershipId:actor.membershipId},{...body(),agencyId:agency},{...body(),configuration:{...body().configuration,cursor:'Synthetic'}},{...body(),configuration:{...body().configuration,columns:['mortgage']}},body('Synthetic\n')]){const r=await create(payload);assert.ok([400,422].includes(r.statusCode),r.body);}
 for(const url of [`${base}?ownerMembershipId=${actor.membershipId}`,`${base}?agencyId=${agency}`])assert.equal((await app.inject({method:'GET',url,headers:headers()})).statusCode,400);
 assert.equal((await app.inject({method:'GET',url:base})).statusCode,401);assert.equal((await app.inject({method:'GET',url:base,headers:headers('accounting-a')})).statusCode,200);
 const prior=(await admin.query('SELECT capabilities FROM agency_role_capabilities WHERE agency_id=$1 AND role=$2',[agency,actor.role])).rows[0];
 try{await admin.query("UPDATE agency_role_capabilities SET capabilities=array_remove(array_remove(capabilities,'clients.write'),'claims.read'),version=version+1 WHERE agency_id=$1 AND role=$2",[agency,actor.role]);const r=await create(body('Synthetic read preference'));assert.equal(r.statusCode,201,r.body);assert.ok(!Object.hasOwn(r.json(),'permissions'));}
 finally{await admin.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[agency,actor.role,prior.capabilities]);}
});
test('personal Client view API blocks held writes and preserves one winner of concurrent stale versions',async()=>{
 const first=await create();assert.equal(first.statusCode,201,first.body);const id=first.json().id;
 const outcomes=await Promise.all([1,2].map(n=>app.inject({method:'PATCH',url:`${base}/${id}`,headers:headers('adjuster-a',randomUUID(),1),payload:body('Synthetic race '+n)})));assert.deepEqual(outcomes.map(r=>r.statusCode).sort(),[200,412]);
 const hold=await app.inject({method:'POST',url:'/v1/agency/retention-holds',headers:headers('admin-a',randomUUID()),payload:{dataClass:'staff_client_view',reference:'Synthetic API hold'}});assert.equal(hold.statusCode,201,hold.body);
 try{for(const method of ['PATCH','DELETE']){const r=await app.inject({method,url:`${base}/${id}`,headers:headers('adjuster-a',randomUUID(),2),...(method==='PATCH'?{payload:body('Synthetic held change')}:{})});assert.equal(r.statusCode,409,r.body);}}
 finally{const r=await app.inject({method:'PATCH',url:`/v1/agency/retention-holds/${hold.json().id}/release`,headers:headers('admin-a',randomUUID(),1),payload:{}});assert.equal(r.statusCode,200,r.body);}
 assert.equal((await app.inject({method:'GET',url:`${base}/${id}`,headers:headers()})).json().version,2);
});
async function waitForLock(observer,fragment){for(let n=0;n<150;n++){await observer.query('SELECT pg_stat_clear_snapshot()');if((await observer.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='ocs-personal-view-api' AND wait_event_type='Lock' AND query LIKE $1) AS waiting",['%'+fragment+'%'])).rows[0].waiting)return;await new Promise(r=>setTimeout(r,10));}assert.fail('API was not observed waiting on '+fragment);}
test('personal Client view API reauthorizes a create replay after a concurrent clients.read revocation',async()=>{
 const key=randomUUID(),payload=body('Synthetic revocation replay'),first=await create(payload,'adjuster-a',key);assert.equal(first.statusCode,201,first.body);
 const owner=await admin.connect();let pending;const prior=(await owner.query('SELECT capabilities FROM agency_role_capabilities WHERE agency_id=$1 AND role=$2',[agency,actor.role])).rows[0];
 try{await owner.query('BEGIN');await owner.query("UPDATE agency_role_capabilities SET capabilities=array_remove(capabilities,'clients.read'),version=version+1 WHERE agency_id=$1 AND role=$2",[agency,actor.role]);pending=create(payload,'adjuster-a',key);await waitForLock(owner,'agency_role_capabilities');await owner.query('COMMIT');const r=await pending;assert.equal(r.statusCode,403,r.body);assert.ok(r.body.includes('Client access changed'));assert.ok(!r.body.includes(payload.name));}
 finally{await owner.query('ROLLBACK');if(pending)await pending;await owner.query('UPDATE agency_role_capabilities SET capabilities=$3,version=version+1 WHERE agency_id=$1 AND role=$2',[agency,actor.role,prior.capabilities]);owner.release();}
 assert.equal((await create(payload,'adjuster-a',key)).json().id,first.json().id);
});
test('personal Client view API waits for principal revocation and denies even an Admin own-view read',async()=>{
 const payload=body('Synthetic Admin identity'),created=await create(payload,'admin-a');assert.equal(created.statusCode,201,created.body);const principal=demoActors['admin-a'].id,owner=await admin.connect();let pending;
 try{await owner.query('BEGIN');await owner.query("UPDATE auth_principals SET status='revoked' WHERE id=$1",[principal]);pending=app.inject({method:'GET',url:`${base}/${created.json().id}`,headers:headers('admin-a')});await waitForLock(owner,'app_lock_personal_claim_view_member');await owner.query('COMMIT');const denied=await pending;assert.equal(denied.statusCode,401,denied.body);assert.ok(!denied.body.includes(payload.name));}
 finally{await owner.query('ROLLBACK');if(pending)await pending;await owner.query("UPDATE auth_principals SET status='active' WHERE id=$1",[principal]);owner.release();}
});
test('personal Client view API audit failure rolls back view and replay snapshot before same-key retry',async()=>{
 const key=randomUUID(),payload=body('Synthetic atomic view');const count=async()=>Number((await admin.query('SELECT count(*) FROM staff_client_views WHERE agency_id=$1 AND owner_actor_id=$2',[agency,actor.id])).rows[0].count),before=await count();
 await admin.query(`CREATE FUNCTION public.ocs_test_fail_personal_view_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.event_type='staff_client_view.created' THEN RAISE EXCEPTION 'synthetic audit rejection' USING ERRCODE='23514'; END IF; RETURN NEW; END $$; CREATE TRIGGER ocs_test_fail_personal_view_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION public.ocs_test_fail_personal_view_audit()`);
 try{const rejected=await create(payload,'adjuster-a',key);assert.equal(rejected.statusCode,422,rejected.body);assert.equal(await count(),before);assert.equal(Number((await admin.query("SELECT count(*) FROM idempotency_records WHERE agency_id=$1 AND actor_id=$2 AND operation='staff-client-view.create' AND idempotency_key=$3",[agency,actor.id,sha(key)])).rows[0].count),0);}
 finally{await admin.query('DROP TRIGGER ocs_test_fail_personal_view_audit ON audit_events; DROP FUNCTION public.ocs_test_fail_personal_view_audit()');}
 const retried=await create(payload,'adjuster-a',key);assert.equal(retried.statusCode,201,retried.body);assert.equal(await count(),before+1);assert.equal(Number((await admin.query("SELECT count(*) FROM audit_events WHERE agency_id=$1 AND object_id=$2 AND event_type='staff_client_view.created'",[agency,retried.json().id])).rows[0].count),1);
});
test('personal Client view API serializes quota conflicts and keeps durable create replay available at the limit',async()=>{
 const who='assistant-a',initial=await app.inject({method:'GET',url:base,headers:headers(who)});assert.equal(initial.statusCode,200,initial.body);
 for(let n=initial.json().items.length;n<99;n++){const r=await create(body('Synthetic bounded view '+n),who);assert.equal(r.statusCode,201,r.body);}
 const keys=[randomUUID(),randomUUID()],results=await Promise.all(keys.map(key=>create(body('Synthetic last slot'),who,key)));assert.deepEqual(results.map(r=>r.statusCode).sort(),[201,409]);
 const winner=results.findIndex(r=>r.statusCode===201),replay=await create(body('Synthetic last slot'),who,keys[winner]);assert.equal(replay.statusCode,201,replay.body);assert.equal(replay.json().id,results[winner].json().id);
 const listed=await app.inject({method:'GET',url:base,headers:headers(who)});assert.equal(listed.json().items.length,100);assert.ok(listed.json().items.every(r=>!Object.hasOwn(r,'ownerActorId')));
});
test('personal Client view audit SQL rejects payload content independently of the JavaScript minimizer',async()=>{
 const db=await admin.connect();try{for(const eventType of ['staff_client_view.created','staff_client_view.updated','staff_client_view.deleted','staff_client_view.creation_intent_cancelled']){
  await db.query('BEGIN');const accepted=(await db.query('SELECT public.ocs_audit_changes_are_safe($1,$2::jsonb) AS safe',[eventType,{}])).rows[0].safe;assert.equal(accepted,true);
  for(const changes of [{name:'Synthetic'},{q:'Synthetic'},{columns:['status']},{configuration:{}},{creationKeyHash:'x'},{clientId:randomUUID()}])assert.equal((await db.query('SELECT public.ocs_audit_changes_are_safe($1,$2::jsonb) AS safe',[eventType,changes])).rows[0].safe,false);
  await db.query(`INSERT INTO audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id) VALUES($1,$2,$3,$4,'staff_client_view',$5,'success','{}','synthetic-direct-audit')`,[randomUUID(),agency,actor.id,eventType,randomUUID()]);
  await db.query('ROLLBACK');await db.query('BEGIN');
  await assert.rejects(db.query(`INSERT INTO audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id) VALUES($1,$2,$3,$4,'staff_client_view',$5,'success',$6,'synthetic-direct-audit')`,[randomUUID(),agency,actor.id,eventType,randomUUID(),{q:'Synthetic private query'}]),e=>e.code==='23514'&&e.constraint==='audit_events_changes_guard');
  await db.query('ROLLBACK');
 }}finally{await db.query('ROLLBACK');db.release();}
});

test('personal Client view API uses a synthetic OIDC session and rejects a concurrent session revocation without IdP calls',async()=>{
 const issuer='https://view-identity.example.invalid',origin='https://view-ocs.example.invalid',subject='synthetic-view-'+randomUUID(),session=createOpaqueSessionToken();let fetches=0,pending;
 await admin.query('INSERT INTO auth_identity_bindings(issuer,subject,principal_id,status,verified_at) VALUES($1,$2,$3,$4,clock_timestamp())',[issuer,subject,actor.id,'active']);
 await admin.query("INSERT INTO auth_sessions(session_hash,issuer,subject,principal_id,purpose,expires_at,authenticated_at,authenticated_acr,authenticated_amr) VALUES($1,$2,$3,$4,'staff',clock_timestamp()+interval '1 hour',clock_timestamp(),'synthetic-mfa',ARRAY['mfa'])",[session.tokenHash,issuer,subject,actor.id]);
 const authApp=await buildApp({pool,documentRoot:process.env.OCS_LOCAL_DOCUMENT_ROOT,globalRateLimitMax:10000,oidcAuth:{issuer,clientId:'synthetic-client-views',authorizationEndpoint:issuer+'/authorize',tokenEndpoint:issuer+'/token',jwksUri:issuer+'/jwks',redirectUri:origin+'/v1/auth/oidc/callback',appOrigin:origin,cookieKey:Buffer.alloc(32,46),requiredAcr:'synthetic-mfa',requiredAmr:['mfa'],fetchImpl:async()=>{fetches++;throw Error('No IdP call is authorized in this test');}}});
 const cookieHeaders={cookie:'__Host-ocs_session='+session.token,'x-ocs-agency-id':agency,origin},key=randomUUID(),payload=body('Synthetic OIDC private view');const owner=await admin.connect();
 try{
  const created=await authApp.inject({method:'POST',url:base,headers:{...cookieHeaders,'idempotency-key':key},payload});assert.equal(created.statusCode,201,created.body);
  await owner.query('BEGIN');await owner.query('UPDATE auth_sessions SET revoked_at=clock_timestamp() WHERE session_hash=$1',[session.tokenHash]);
  pending=authApp.inject({method:'GET',url:`${base}/${created.json().id}`,headers:cookieHeaders});await waitForLock(owner,'app_lock_auth_session');await owner.query('COMMIT');const denied=await pending;assert.equal(denied.statusCode,401,denied.body);assert.ok(!denied.body.includes(payload.name));
  const replay=await authApp.inject({method:'POST',url:base,headers:{...cookieHeaders,'idempotency-key':key},payload});assert.equal(replay.statusCode,401,replay.body);
  assert.equal(Number((await admin.query("SELECT count(*) FROM audit_events WHERE object_id=$1 AND event_type='staff_client_view.created'",[created.json().id])).rows[0].count),1);assert.equal(fetches,0);
 }finally{await owner.query('ROLLBACK');if(pending)await pending;owner.release();await authApp.close();}
});

test('personal Client view API rejects a stale role after a concurrent membership role change',async()=>{
 const created=await create(body('Synthetic stale role'));assert.equal(created.statusCode,201,created.body);const owner=await admin.connect();let pending;
 try{await owner.query('BEGIN');await owner.query("UPDATE memberships SET role='assistant' WHERE agency_id=$1 AND id=$2",[agency,actor.membershipId]);pending=app.inject({method:'GET',url:`${base}/${created.json().id}`,headers:headers()});await waitForLock(owner,'app_lock_personal_claim_view_member');await owner.query('COMMIT');const rejected=await pending;assert.equal(rejected.statusCode,401,rejected.body);}
 finally{await owner.query('ROLLBACK');if(pending)await pending;await owner.query('UPDATE memberships SET role=$3 WHERE agency_id=$1 AND id=$2',[agency,actor.membershipId,actor.role]);owner.release();}
});
test('personal view creation intent reads, cancellation fences and late creates stay minimal and scoped',async()=>{
 const key=randomUUID(),read=(who='adjuster-a')=>app.inject({method:'GET',url:base+'/creation-intent',headers:headers(who,key)}),cancel=(who='adjuster-a')=>app.inject({method:'POST',url:base+'/creation-intent/cancel',headers:headers(who,key),payload:{}});
 const before=Number((await admin.query('SELECT count(*) FROM staff_client_view_creation_cancellations')).rows[0].count);
 assert.deepEqual((await read()).json(),{state:'unknown',viewId:null});assert.equal(Number((await admin.query('SELECT count(*) FROM staff_client_view_creation_cancellations')).rows[0].count),before);
 const first=await cancel();assert.equal(first.statusCode,200,first.body);assert.deepEqual(first.json(),{state:'cancelled',viewId:null});assert.deepEqual((await cancel()).json(),first.json());assert.deepEqual((await read()).json(),first.json());assert.deepEqual((await read('admin-a')).json(),{state:'unknown',viewId:null});
 const late=await create(body('Synthetic fenced late request'),'adjuster-a',key);assert.equal(late.statusCode,409,late.body);
 const rows=(await admin.query('SELECT id,key_hash FROM staff_client_view_creation_cancellations WHERE agency_id=$1 AND owner_actor_id=$2 AND key_hash=$3',[agency,actor.id,sha(key)])).rows;assert.equal(rows.length,1);assert.equal(rows[0].key_hash,sha(key));
 const events=(await admin.query("SELECT changes FROM audit_events WHERE object_id=$1 AND event_type='staff_client_view.creation_intent_cancelled'",[rows[0].id])).rows;assert.deepEqual(events,[{changes:{}}]);
 assert.equal((await app.inject({method:'GET',url:base+'/creation-intent',headers:headers('adjuster-a','short')})).statusCode,400);
 assert.equal((await app.inject({method:'POST',url:base+'/creation-intent/cancel',headers:headers('adjuster-a',randomUUID()),payload:{name:'Synthetic'}})).statusCode,400);
});
test('personal view creation intent never deletes a committed view and keeps its spent deleted state after snapshot purge',async()=>{
 const key=randomUUID(),payload=body('Synthetic already committed'),created=await create(payload,'adjuster-a',key);assert.equal(created.statusCode,201,created.body);await expire(key);
 for(const method of ['GET','POST']){const r=await app.inject({method,url:base+'/creation-intent'+(method==='POST'?'/cancel':''),headers:headers('adjuster-a',key),...(method==='POST'?{payload:{}}:{})});assert.equal(r.statusCode,200,r.body);assert.deepEqual(r.json(),{state:'created',viewId:created.json().id});}
 assert.equal((await app.inject({method:'GET',url:base+'/'+created.json().id,headers:headers()})).json().version,1);
 const removed=await app.inject({method:'DELETE',url:base+'/'+created.json().id,headers:headers('adjuster-a',randomUUID(),1)});assert.equal(removed.statusCode,200,removed.body);
 const after=await app.inject({method:'GET',url:base+'/creation-intent',headers:headers('adjuster-a',key)});assert.deepEqual(after.json(),{state:'deleted',viewId:null});assert.equal((await create(payload,'adjuster-a',key)).statusCode,404);
});
async function intentWaiters(observer,n){for(let i=0;i<150;i++){await observer.query('SELECT pg_stat_clear_snapshot()');const waiting=Number((await observer.query("SELECT count(*) FROM pg_stat_activity WHERE application_name='ocs-personal-view-api' AND wait_event_type='Lock' AND query LIKE '%pg_advisory_xact_lock%'" )).rows[0].count);if(waiting>=n)return;await new Promise(r=>setTimeout(r,10));}assert.fail('expected live nonce lock waiters: '+n);}
test('personal view create and cancellation fence serialize both observed nonce lock orders',async()=>{
 for(const first of ['create','cancel']){const key=randomUUID(),holder=await admin.connect();let a,b;
  try{await holder.query('BEGIN');await holder.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${agency}:${actor.id}:staff-client-view.create:${sha(key)}`]);
   const operations={create:()=>create(body('Synthetic intent race'),'adjuster-a',key),cancel:()=>app.inject({method:'POST',url:base+'/creation-intent/cancel',headers:headers('adjuster-a',key),payload:{}})};
   a=operations[first]();await intentWaiters(holder,1);b=operations[first==='create'?'cancel':'create']();await intentWaiters(holder,2);await holder.query('COMMIT');const one=await a,two=await b;
   if(first==='create'){assert.equal(one.statusCode,201,one.body);assert.equal(two.statusCode,200,two.body);assert.deepEqual(two.json(),{state:'created',viewId:one.json().id});}
   else{assert.equal(one.statusCode,200,one.body);assert.deepEqual(one.json(),{state:'cancelled',viewId:null});assert.equal(two.statusCode,409,two.body);}
  }finally{await holder.query('ROLLBACK');if(a)await a;if(b)await b;holder.release();}
 }
});
test('personal view cancellation nonces use forced personal RLS and deny direct app update or deletion',async()=>{
 const key=randomUUID(),response=await app.inject({method:'POST',url:base+'/creation-intent/cancel',headers:headers('adjuster-a',key),payload:{}});assert.equal(response.statusCode,200,response.body);
 const flags=(await admin.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='staff_client_view_creation_cancellations'::regclass")).rows[0];assert.deepEqual(flags,{relrowsecurity:true,relforcerowsecurity:true});
 const db=await pool.connect(),run=async(actorId,agencyId,fn)=>{try{await db.query('BEGIN');await db.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",[agencyId,actorId]);const value=await fn();await db.query('COMMIT');return value;}catch(error){await db.query('ROLLBACK');throw error;}};
 try{assert.equal((await run(actor.id,agency,()=>db.query('SELECT id FROM staff_client_view_creation_cancellations WHERE key_hash=$1',[sha(key)]))).rowCount,1);
  assert.equal((await run(demoActors['admin-a'].id,agency,()=>db.query('SELECT id FROM staff_client_view_creation_cancellations WHERE key_hash=$1',[sha(key)]))).rowCount,0);
  assert.equal((await run(actor.id,demoActors['adjuster-b'].agencyId,()=>db.query('SELECT id FROM staff_client_view_creation_cancellations WHERE key_hash=$1',[sha(key)]))).rowCount,0);
  for(const sql of ['UPDATE staff_client_view_creation_cancellations SET created_at=clock_timestamp() WHERE key_hash=$1','DELETE FROM staff_client_view_creation_cancellations WHERE key_hash=$1'])await assert.rejects(run(actor.id,agency,()=>db.query(sql,[sha(key)])),e=>e.code==='42501');
  await assert.rejects(run(actor.id,agency,()=>db.query('INSERT INTO staff_client_view_creation_cancellations(id,agency_id,owner_actor_id,owner_membership_id,key_hash) VALUES($1,$2,$3,$4,$5)',[randomUUID(),agency,demoActors['admin-a'].id,demoActors['admin-a'].membershipId,sha(randomUUID())])),e=>e.code==='42501');
 }finally{db.release();}
});
test('personal view cancellation audit failure rolls back the fence and leaves the original nonce usable',async()=>{
 const key=randomUUID();await admin.query(`CREATE FUNCTION public.ocs_test_fail_view_fence_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.event_type='staff_client_view.creation_intent_cancelled' THEN RAISE EXCEPTION 'synthetic fence audit rejection' USING ERRCODE='23514'; END IF; RETURN NEW; END $$; CREATE TRIGGER ocs_test_fail_view_fence_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION public.ocs_test_fail_view_fence_audit()`);
 try{const rejected=await app.inject({method:'POST',url:base+'/creation-intent/cancel',headers:headers('adjuster-a',key),payload:{}});assert.equal(rejected.statusCode,422,rejected.body);assert.equal(Number((await admin.query('SELECT count(*) FROM staff_client_view_creation_cancellations WHERE agency_id=$1 AND key_hash=$2',[agency,sha(key)])).rows[0].count),0);}
 finally{await admin.query('DROP TRIGGER ocs_test_fail_view_fence_audit ON audit_events; DROP FUNCTION public.ocs_test_fail_view_fence_audit()');}
 const untouched=await app.inject({method:'GET',url:base+'/creation-intent',headers:headers('adjuster-a',key)});assert.deepEqual(untouched.json(),{state:'unknown',viewId:null});const created=await create(body('Synthetic rollback fence retry'),'adjuster-a',key);assert.equal(created.statusCode,201,created.body);
});

test('personal Client intent resolution waits for direct SQL creation and fences before resolving current state',async()=>{
 for(const source of ['view','fence']){const key=randomUUID(),holder=await admin.connect();let pending;
  try{await holder.query('BEGIN');
   if(source==='view')await holder.query('INSERT INTO staff_client_views(agency_id,id,owner_membership_id,owner_actor_id,name,configuration,creation_key_hash,creation_request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[agency,randomUUID(),actor.membershipId,actor.id,'Synthetic SQL-first view',body().configuration,sha(key),sha('synthetic direct fixture')]);
   else await holder.query('INSERT INTO staff_client_view_creation_cancellations(id,agency_id,owner_actor_id,owner_membership_id,key_hash) VALUES($1,$2,$3,$4,$5)',[randomUUID(),agency,actor.id,actor.membershipId,sha(key)]);
   pending=app.inject({method:'POST',url:base+'/creation-intent/cancel',headers:headers('adjuster-a',key),payload:{}});await intentWaiters(holder,1);await holder.query('COMMIT');const r=await pending;assert.equal(r.statusCode,200,r.body);assert.equal(r.json().state,source==='view'?'created':'cancelled');assert.equal((await admin.query('SELECT id FROM staff_client_view_creation_cancellations WHERE agency_id=$1 AND key_hash=$2',[agency,sha(key)])).rowCount,source==='view'?0:1);
   assert.equal((await admin.query("SELECT id FROM audit_events WHERE agency_id=$1 AND actor_id=$2 AND event_type='staff_client_view.creation_intent_cancelled' AND occurred_at>clock_timestamp()-interval '1 minute' AND object_id IN (SELECT id FROM staff_client_view_creation_cancellations WHERE agency_id=$1 AND key_hash=$3)",[agency,actor.id,sha(key)])).rowCount,0);
   if(source==='fence'){const late=await create(body('Synthetic after direct fence'),'adjuster-a',key);assert.equal(late.statusCode,409,late.body);}
   if(source==='fence'){const nextKey=randomUUID();await holder.query('BEGIN');await holder.query('INSERT INTO staff_client_view_creation_cancellations(id,agency_id,owner_actor_id,owner_membership_id,key_hash) VALUES($1,$2,$3,$4,$5)',[randomUUID(),agency,actor.id,actor.membershipId,sha(nextKey)]);pending=create(body('Synthetic concurrent direct fence'),'adjuster-a',nextKey);await intentWaiters(holder,1);await holder.query('COMMIT');const blocked=await pending;assert.equal(blocked.statusCode,409,blocked.body);}
  }finally{await holder.query('ROLLBACK');if(pending)await pending;holder.release();}
 }
});

test('personal Client HTTP loopback resolves lost create and fence acknowledgements without another create',async()=>{
 const transport=await buildApp({pool,documentRoot:process.env.OCS_LOCAL_DOCUMENT_ROOT,globalRateLimitMax:10000}),address=await transport.listen({host:'127.0.0.1',port:0});let creates=0;const key=randomUUID(),fenceKey=randomUUID();
 const send=async(method,path,key,payload)=>{const r=await fetch(new URL(path,address),{method,headers:{...headers('adjuster-a',key),...(payload?{'content-type':'application/json'}:{})},...(payload?{body:JSON.stringify(payload)}:{})});return {status:r.status,body:await r.json()};};
 try{
  const lost=async()=>{creates++;const r=await send('POST',base,key,body('Synthetic loopback Client'));assert.equal(r.status,201);throw Error('Synthetic ACK discarded after upstream commit');};await assert.rejects(lost,/ACK discarded/);
  const intent=await send('GET',base+'/creation-intent',key);assert.equal(intent.status,200);assert.equal(intent.body.state,'created');const current=await send('GET',base+'/'+intent.body.viewId);assert.equal(current.status,200);assert.equal(current.body.version,1);assert.equal(creates,1);
  await assert.rejects(async()=>{const r=await send('POST',base+'/creation-intent/cancel',fenceKey,{});assert.equal(r.status,200);throw Error('Synthetic fence ACK discarded');},/fence ACK/);
  assert.deepEqual((await send('GET',base+'/creation-intent',fenceKey)).body,{state:'cancelled',viewId:null});assert.equal((await send('POST',base,fenceKey,body('Synthetic late Client'))).status,409);assert.equal(creates,1);
 }finally{await transport.close();}
});
