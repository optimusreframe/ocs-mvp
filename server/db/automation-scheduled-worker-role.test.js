import assert from 'node:assert/strict';
import test from 'node:test';
import {LOCAL_AUTOMATION_SCHEDULE_WORKER_ACTOR_ID,provisionLocalAutomationScheduleWorkerRole,revokeDirectAutomationScheduleWorkerPrivileges} from './automation-scheduled-worker-role.js';

const agencyId='11111111-1111-4111-8111-111111111111';
const password='synthetic-local-automation-worker-password-32';
function fakeAdmin({login=null,mapping=null,memberships=[]}={}){
  const writes=[];
  return {writes,async query(sql,parameters=[]){
    if(sql.includes("WHERE rolname='ocs_automation_scheduled_worker'"))return {rows:[{rolcanlogin:false,rolsuper:false,rolcreatedb:false,rolcreaterole:false,rolbypassrls:false}]};
    if(sql.includes('AS owns_objects'))return {rows:[{owns_objects:false}]};
    if(sql.includes('WHERE rolname=$1'))return {rows:login?[login]:[]};
    if(sql.includes('FROM pg_auth_members'))return {rows:memberships.map(rolname=>({rolname}))};
    if(sql.includes('FROM agency_automation_scheduled_worker_identities'))return {rows:mapping?[mapping]:[]};
    if(sql.includes('quote_literal'))return {rows:[{value:"'synthetic-quoted-secret'"}]};
    writes.push({sql,parameters});return {rows:[]};
  }};
}

test('automation worker provisioning creates one bounded login and fixed tenant-bound worker actor',async()=>{
  const adminClient=fakeAdmin();
  const configured=await provisionLocalAutomationScheduleWorkerRole({adminClient,password,agencyId});
  assert.deepEqual(configured,{role:'ocs_automation_scheduled_worker_local',agencyId,workerActorId:LOCAL_AUTOMATION_SCHEDULE_WORKER_ACTOR_ID});
  assert.ok(adminClient.writes.some(({sql})=>sql.startsWith('CREATE ROLE ocs_automation_scheduled_worker_local LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT')));
  assert.ok(adminClient.writes.some(({sql})=>sql==='GRANT ocs_automation_scheduled_worker TO ocs_automation_scheduled_worker_local'));
  assert.ok(adminClient.writes.some(({sql,parameters})=>sql.includes('INSERT INTO agency_automation_scheduled_worker_identities')&&parameters[0]===agencyId&&parameters[1]==='ocs_automation_scheduled_worker'&&parameters[2]===LOCAL_AUTOMATION_SCHEDULE_WORKER_ACTOR_ID));
  assert.ok(adminClient.writes.every(({sql})=>!sql.includes(password)),'generated worker secret never appears in SQL text');
});

test('automation worker provisioning rejects unsafe logins, actor remaps, and short secrets before granting access',async()=>{
  await assert.rejects(provisionLocalAutomationScheduleWorkerRole({adminClient:fakeAdmin(),password:'short',agencyId}),/at least 32/);
  const conflicting=fakeAdmin({mapping:{worker_actor_id:'22222222-2222-4222-8222-222222222222'}});
  await assert.rejects(provisionLocalAutomationScheduleWorkerRole({adminClient:conflicting,password,agencyId}),/different automation worker identity/);
  assert.equal(conflicting.writes.some(({sql})=>sql.startsWith('CREATE ROLE')),false);
});

test('direct ACL removal accepts only the configured local login or safe test logins',async()=>{
  const adminClient=fakeAdmin();
  await revokeDirectAutomationScheduleWorkerPrivileges({adminClient,role:'ocs_automation_test_123_abcd'});
  assert.equal(adminClient.writes.filter(({sql})=>sql.startsWith('REVOKE ALL PRIVILEGES')).length,4);
  await assert.rejects(revokeDirectAutomationScheduleWorkerPrivileges({adminClient,role:'ocs_admin'}),/local worker login/);
});
