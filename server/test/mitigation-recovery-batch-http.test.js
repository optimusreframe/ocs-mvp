import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {buildApp} from '../app.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {mitigationRecoveryFixture,admin,pool} from './mitigation-recovery-scope-fixture.js';
const evidence=apiTestEvidenceDirectory(import.meta.url);
const endpoint=f=>'/v1/mitigation/claims/'+f.claimId+'/request-recovery-scopes';
const send=(f,previousScopes,options={})=>f.send(endpoint(f),{method:'POST',body:{previousScopes},...options});
const unknown='m1.'+'x'.repeat(43);
const scope=async(f,cookie)=>(await f.send('/v1/auth/mitigation/session',cookie?{cookie}:{})).scope;
async function snapshot(f){return{...await f.facts(),sessions:(await admin.query('SELECT * FROM mitigation_sessions WHERE agency_id=$1 ORDER BY token_hash',[f.h.agency])).rows,allAudits:(await admin.query('SELECT * FROM audit_events WHERE agency_id=$1 ORDER BY id',[f.h.agency])).rows,idempotency:(await admin.query('SELECT * FROM idempotency_records WHERE agency_id=$1 ORDER BY actor_id,operation,idempotency_key',[f.h.agency])).rows};}
async function waitForLock(pid){for(let i=0;i<200;i++){const r=await admin.query("SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1",[pid]);if(r.rows[0]?.wait_event_type==='Lock')return;await new Promise(r=>setTimeout(r,10));}assert.fail('Expected the concurrent authority update to wait on the transaction lock.');}

test('Partner recovery batch distinguishes unowned references only under one currently authorized Claim transaction',async t=>{
 const f=await mitigationRecoveryFixture(t),previousScopes=[await scope(f,f.original.cookie),unknown],before=await snapshot(f),r=await send(f,previousScopes);
 assert.equal(r.status,200);assert.deepEqual(r.body,{claimId:f.claimId,recoveryOwner:r.owner,items:previousScopes.map((previousScope,i)=>({previousScope,owned:i===0}))});assert.match(r.owner,/^o1\.[A-Za-z0-9_-]{43}$/);assert.match(r.cache,/private, no-store/);assert.equal(r.scope,await scope(f));assert.deepEqual(await snapshot(f),before);
});

test('Batch preserves a maximum page order including active revoked expired and unknown references without reactivating sessions',async t=>{
 const f=await mitigationRecoveryFixture(t),previousScopes=[await scope(f,f.original.cookie)];
 for(const state of['revoked','expired']){const s=await f.issue();previousScopes.push(await scope(f,s.cookie));if(state==='revoked')await admin.query('SELECT app_revoke_mitigation_session($1,$2)',[s.hash,f.h.agency]);else await admin.query("UPDATE mitigation_sessions SET created_at=clock_timestamp()-interval '2 hours',expires_at=clock_timestamp()-interval '1 hour' WHERE token_hash=$1",[s.hash]);assert.equal((await f.send('/v1/auth/mitigation/session',{cookie:s.cookie})).status,401);}
 for(let i=0;i<22;i++)previousScopes.push('m1.'+String(i).padStart(43,'z'));
 const before=await snapshot(f),r=await send(f,previousScopes);assert.equal(r.status,200);assert.equal(r.body.items.length,25);assert.deepEqual(r.body.items,previousScopes.map((previousScope,i)=>({previousScope,owned:i<3})));assert.deepEqual(await snapshot(f),before);
 await writeFile(path.join(evidence,'recovery-batch-readonly-facts.json'),JSON.stringify({actualHttpAndPostgres:true,orderedBoundedPage25:true,activeRevokedExpiredThreeOwnReferences:true,unknownReferencesIndistinguishableFromForeign:true,inactiveCookiesRemain401:true,noRequestIntentAuditSessionOrIdempotencyMutation:true,productionEvidence:false},null,2));
});

test('Batch uses current identity and Partner tuple rather than a shared company identity or an input owner label',async t=>{
 const f=await mitigationRecoveryFixture(t),originalScope=await scope(f,f.original.cookie),otherId=randomUUID();await admin.query('INSERT INTO auth_principals(id)VALUES($1)',[otherId]);await admin.query('INSERT INTO mitigation_partner_identities(agency_id,partner_id,identity_id)VALUES($1,$2,$3)',[f.h.agency,f.partnerId,otherId]);const actor=await f.issue({...f.identity,id:otherId}),actorScope=await scope(f,actor.cookie),partnerId=randomUUID();
 await admin.query("INSERT INTO mitigation_partners(id,agency_id,display_name,status)VALUES($1,$2,'Synthetic batch other Partner','active')",[partnerId,f.h.agency]);await admin.query('INSERT INTO mitigation_partner_identities(agency_id,partner_id,identity_id)VALUES($1,$2,$3)',[f.h.agency,partnerId,f.id]);await admin.query('INSERT INTO claim_mitigation_partners(agency_id,claim_id,partner_id,created_by)VALUES($1,$2,$3,$4)',[f.h.agency,f.claimId,partnerId,f.h.actors['admin-a'].id]);const company=await f.issue({...f.identity,partnerId}),companyScope=await scope(f,company.cookie),previousScopes=[companyScope,originalScope,unknown,actorScope],before=await snapshot(f);
 for(const [cookie,ownIndex]of[[f.renewed.cookie,1],[actor.cookie,3],[company.cookie,0]]){const r=await send(f,previousScopes,{cookie});assert.equal(r.status,200);assert.deepEqual(r.body.items.map(x=>x.owned),previousScopes.map((_,i)=>i===ownIndex));}
 assert.deepEqual(await snapshot(f),before);
});

test('Batch cannot cross agency boundaries even when the historical reference is otherwise valid',async t=>{
 const f=await mitigationRecoveryFixture(t),g=await mitigationRecoveryFixture(t),foreign=await scope(g,g.original.cookie),r=await send(f,[foreign,unknown]);assert.equal(r.status,200);assert.deepEqual(r.body.items.map(x=>x.owned),[false,false]);assert.deepEqual(Object.keys(r.body).sort(),['claimId','items','recoveryOwner']);assert.equal((await f.send('/v1/mitigation/claims/'+g.claimId+'/request-recovery-scopes',{method:'POST',body:{previousScopes:[foreign]}})).status,404);
});

test('Batch rejects unbounded duplicate malformed owner-selector and query inputs before classifying anything',async t=>{
 const f=await mitigationRecoveryFixture(t),m=await scope(f),status=await f.send('/v1/auth/mitigation/session'),before=await snapshot(f);
 const invalid=[{},[],{previousScopes:[]},{previousScopes:Array.from({length:26},(_,i)=>'m1.'+String(i).padStart(43,'q'))},{previousScopes:[m,m]},{previousScopes:[m+'\n']},{previousScopes:[m.replace('.','x')]},{previousScopes:[status.owner]},{previousScopes:[null]},{previousScopes:m},...['actorId','agencyId','partnerId','recoveryOwner'].map(k=>({previousScopes:[m],[k]:k==='recoveryOwner'?status.owner:randomUUID()}))];
 for(const [i,body]of invalid.entries())assert.equal((await f.send(endpoint(f),{method:'POST',body})).status,400,'invalid input case '+i);
 assert.equal((await f.send(endpoint(f)+'?actorId='+f.id,{method:'POST',body:{previousScopes:[m]}})).status,400);assert.deepEqual(await snapshot(f),before);
});

test('Batch requires dedicated current Cookie exact Origin and an unchanged supplied current read scope',async t=>{
 const f=await mitigationRecoveryFixture(t),old=await scope(f,f.original.cookie),current=await scope(f),before=await snapshot(f);
 for(const headers of[{cookie:''},{cookie:'', 'x-ocs-mitigation-recovery-owner':(await f.send('/v1/auth/mitigation/session')).owner},{cookie:'','if-ocs-mitigation-session-scope':old},{cookie:'__Host-ocs_session='+f.renewed.cookie.split('=')[1]},{cookie:f.renewed.cookie+'; '+f.renewed.cookie}])assert.equal((await send(f,[old],{headers})).status,401);
 for(const origin of['','https://foreign.example.invalid'])assert.equal((await send(f,[old],{headers:{origin}})).status,403);
 assert.equal((await send(f,[old],{headers:{'if-ocs-mitigation-session-scope':old}})).status,412);assert.equal((await send(f,[old],{headers:{'if-ocs-mitigation-session-scope':current}})).status,200);assert.deepEqual(await snapshot(f),before);
});

test('Batch authority loss is an overall error and never an apparently valid all-false result',async t=>{
 const f=await mitigationRecoveryFixture(t),previousScopes=[await scope(f,f.original.cookie),unknown],args=[f.h.agency,f.claimId,f.partnerId];
 const rejected=async()=>{const r=await send(f,previousScopes);assert.equal(r.status,404);assert.equal(Object.hasOwn(r.body,'items'),false);assert.equal(Object.hasOwn(r.body,'recoveryOwner'),false);};
 await admin.query("UPDATE claim_mitigation_partners SET status='revoked' WHERE agency_id=$1 AND claim_id=$2 AND partner_id=$3",args);await rejected();await admin.query("UPDATE claim_mitigation_partners SET status='active',created_at=clock_timestamp()-interval '2 hours',expires_at=clock_timestamp()-interval '1 hour' WHERE agency_id=$1 AND claim_id=$2 AND partner_id=$3",args);await rejected();await admin.query('UPDATE claim_mitigation_partners SET expires_at=NULL WHERE agency_id=$1 AND claim_id=$2 AND partner_id=$3',args);
 await admin.query("UPDATE claims SET status='closed' WHERE agency_id=$1 AND id=$2",args.slice(0,2));await rejected();await admin.query("UPDATE claims SET status='open' WHERE agency_id=$1 AND id=$2",args.slice(0,2));await admin.query("UPDATE clients SET status='deleted' WHERE agency_id=$1 AND id=$2",[f.h.agency,f.clientId]);await rejected();await admin.query("UPDATE clients SET status='active' WHERE agency_id=$1 AND id=$2",[f.h.agency,f.clientId]);assert.equal((await send(f,previousScopes)).status,200);await admin.query("UPDATE mitigation_partner_identities SET status='revoked' WHERE agency_id=$1 AND identity_id=$2",[f.h.agency,f.id]);assert.equal((await send(f,previousScopes)).status,401);
});

test('Trusted identity adapter without a dedicated Cookie cannot classify historical Cookie references',async t=>{
 const f=await mitigationRecoveryFixture(t),app=await buildApp({pool,resolveMitigationIdentity:()=>f.identity});t.after(()=>app.close());const r=await app.inject({method:'POST',url:endpoint(f),payload:{previousScopes:[await scope(f)]}});assert.equal(r.statusCode,401);assert.equal(r.headers['x-ocs-mitigation-recovery-owner'],undefined);
});

test('Current Cookie revoked between authentication and batch transaction fails the entire classification',async t=>{
 const f=await mitigationRecoveryFixture(t),m=await scope(f,f.original.cookie),hold=f.h.hold('COMMIT'),pending=send(f,[unknown,m]);try{await hold.ready;await admin.query('SELECT app_revoke_mitigation_session($1,$2)',[f.renewed.hash,f.h.agency]);hold.release();const r=await pending;assert.equal(r.status,401);assert.equal(Object.hasOwn(r.body,'items'),false);}finally{hold.release();await pending;}
});

test('Claim share revoked between authentication and batch transaction cannot be classified as an unowned reference',async t=>{
 const f=await mitigationRecoveryFixture(t),m=await scope(f,f.original.cookie),hold=f.h.hold('COMMIT'),pending=send(f,[unknown,m]);try{await hold.ready;await admin.query("UPDATE claim_mitigation_partners SET status='revoked' WHERE agency_id=$1 AND claim_id=$2 AND partner_id=$3",[f.h.agency,f.claimId,f.partnerId]);hold.release();const r=await pending;assert.equal(r.status,404);assert.equal(Object.hasOwn(r.body,'items'),false);}finally{hold.release();await pending;}
});

test('Batch holds current Claim share through the complete positive-and-negative transaction',async t=>{
 const f=await mitigationRecoveryFixture(t),m=await scope(f,f.original.cookie),hold=f.h.hold('SELECT previous_scope AS'),pending=send(f,[unknown,m]),db=await admin.connect();let writing;
 try{await hold.ready;const pid=(await db.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;writing=db.query("UPDATE claim_mitigation_partners SET status='revoked' WHERE agency_id=$1 AND claim_id=$2 AND partner_id=$3",[f.h.agency,f.claimId,f.partnerId]);await waitForLock(pid);hold.release();assert.equal((await pending).status,200);await writing;const after=await send(f,[unknown,m]);assert.equal(after.status,404);assert.equal(Object.hasOwn(after.body,'items'),false);
 await writeFile(path.join(evidence,'recovery-batch-share-lock-facts.json'),JSON.stringify({actualPostgresLockWaitObserved:true,shareRevocationWaitsForEntireBatchCommit:true,subsequentBatch404WithoutClassification:true,productionEvidence:false},null,2));
 }finally{hold.release();await pending;await Promise.allSettled([writing]);db.release();}
});

test('Batch current session revocation waits until its classification transaction commits',async t=>{
 const f=await mitigationRecoveryFixture(t),m=await scope(f,f.original.cookie),hold=f.h.hold('SELECT previous_scope AS'),pending=send(f,[m,unknown]),db=await admin.connect();let writing;
 try{await hold.ready;const pid=(await db.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;writing=db.query('SELECT app_revoke_mitigation_session($1,$2)',[f.renewed.hash,f.h.agency]);await waitForLock(pid);hold.release();assert.equal((await pending).status,200);await writing;const after=await send(f,[m,unknown]);assert.equal(after.status,401);assert.equal(Object.hasOwn(after.body,'items'),false);
 await writeFile(path.join(evidence,'recovery-batch-session-lock-facts.json'),JSON.stringify({actualPostgresLockWaitObserved:true,currentSessionRevocationWaitsForEntireBatchCommit:true,subsequentBatch401WithoutClassification:true,productionEvidence:false},null,2));
 }finally{hold.release();await pending;await Promise.allSettled([writing]);db.release();}
});
