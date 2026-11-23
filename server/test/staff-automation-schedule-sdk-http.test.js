import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setup,admin} from './staff-automation-preview-http-fixture.js';
import {createStaffClaimsWorkspace} from '../../src/staff-claims-workspace.js';
import {prepareAutomationScheduleCancellation} from '../../src/staff-automation-schedule-sdk.js';

async function fixture(t){
 const h=await setup(t),wire=[];let loseAck=false;
 const client=createStaffClaimsWorkspace({agencyId:h.agency,fetchImpl:async(path,options)=>{wire.push({path,method:options.method??'GET',headers:options.headers,body:options.body});const r=await fetch(new URL(path,h.origin),options);if(loseAck&&path.endsWith('/cancel')){loseAck=false;assert.equal(r.status,200,await r.clone().text());await r.arrayBuffer();throw Error('Synthetic cancellation ACK lost after commit');}return r;}});
 const request=async(method,path,body,version)=>{const r=await fetch(new URL(path,h.origin),{method,headers:{'content-type':'application/json','idempotency-key':randomUUID(),...(version?{'if-match':'"'+version+'"'}:{})},body:JSON.stringify(method==='PATCH'&&/\/agency\/automation-rules\/[^/]+$/.test(path)&&version?{...body,configurationReview:{version,acknowledged:true}}:body)});assert.ok(r.ok,await r.clone().text());return r.json();};
 const rule=await h.createRule('task.created',{actions:[{type:'create_task_draft',title:'T2264 Synthetic delayed review',priority:'normal',delayMinutes:5}]});await request('PATCH','/v1/agency/automation-rules/'+rule.id,{status:'active'},1);
 const seed=async(parent='agency')=>{const task=await request('POST','/v1/tasks',{title:'T2264 Synthetic '+parent,priority:'normal',assigneeMembershipId:h.actor.membershipId,...(parent==='claim'?{claimId:h.claimId}:parent==='client'?{clientId:h.clientId}:{})});const rows=await admin.query("SELECT id FROM agency_automation_scheduled_actions WHERE agency_id=$1 AND (source_task_id=$2::uuid OR event_data->>'taskId'=$2::text)",[h.agency,task.id]);assert.equal(rows.rowCount,1);return{task,actionId:rows.rows[0].id};};
 return{...h,client,wire,seed,request,rule,set loseAck(v){loseAck=v;}};
}
test('Actual Staff schedule SDK paginates three Task parents and reads metrics and events without changing business state',async t=>{
 const h=await fixture(t);for(const parent of ['claim','client','agency','agency','client','claim','agency'])await h.seed(parent);
 const sdk=h.client.automationSchedules(),before=await h.facts(),all=[];let cursor=null;
 do{const page=await sdk.list({status:'queued',limit:2,cursor});all.push(...page.items);cursor=page.nextCursor;}while(cursor);
 assert.equal(all.length,7);assert.equal(new Set(all.map(v=>v.id)).size,7);assert.ok(all.every(v=>v.canCancel&&v.approvalId===null));assert.ok(all.every(v=>!('sourceTaskId'in v)&&!('eventData'in v)));
 const metrics=await sdk.metrics();assert.equal(metrics.queued,7);assert.equal(metrics.due,0);assert.equal(metrics.oldestDueAt,null);assert.equal(metrics.externalServices,false);
 const first=await sdk.list({status:'queued',limit:1});await assert.rejects(sdk.list({status:'cancelled',cursor:first.nextCursor,limit:1}),e=>e.status===400);
 assert.deepEqual(await sdk.events(all[0].id),{items:[],nextCursor:null});assert.deepEqual(await sdk.events(randomUUID()),{items:[],nextCursor:null});assert.deepEqual(await h.facts(),before);assert.ok(h.wire.every(v=>v.method==='GET'));
 const cancel=prepareAutomationScheduleCancellation(h.agency,{actionId:all[0].id,key:randomUUID()});await sdk.cancel(cancel);const events=await sdk.events(all[0].id,{limit:1});assert.equal(events.items[0].eventType,'creator_cancelled');assert.equal(events.items[0].nextStatus,'cancelled');assert.equal((await sdk.metrics()).cancelled,1);assert.equal((await sdk.list({status:'cancelled'})).items[0].canCancel,true);
});
test('Actual SDK cancellation retries exact nonce after lost ACK, respects creator and tenant, and reads terminal state after replay expiry',async t=>{
 const h=await fixture(t),{actionId}=await h.seed('client'),sdk=h.client.automationSchedules(),command=prepareAutomationScheduleCancellation(h.agency,{actionId,key:randomUUID()});
 const other={...h.actor,id:randomUUID(),membershipId:randomUUID()};await admin.query('INSERT INTO auth_principals(id)VALUES($1)',[other.id]);await admin.query("INSERT INTO memberships(id,agency_id,user_id,role,status)VALUES($1,$2,$3,'agency_admin','active')",[other.membershipId,h.agency,other.id]);
 h.setActor(other);assert.equal((await sdk.list()).items[0].canCancel,false);await assert.rejects(sdk.cancel(command),e=>e.status===404);h.setActor(h.actor);
 h.loseAck=true;await assert.rejects(sdk.cancel(command),/ACK lost/);const result=await sdk.cancel(command);assert.equal(result.id,actionId);const writes=h.wire.filter(v=>v.path.endsWith('/cancel'));assert.deepEqual(writes.at(-1),writes.at(-2));
 assert.equal((await admin.query("SELECT count(*)::int n FROM agency_automation_scheduled_action_events WHERE agency_id=$1 AND scheduled_action_id=$2 AND event_type='creator_cancelled'",[h.agency,actionId])).rows[0].n,1);
 const otherTenant=await fixture(t);assert.deepEqual(await otherTenant.client.automationSchedules().events(actionId),{items:[],nextCursor:null});await assert.rejects(otherTenant.client.automationSchedules().cancel(prepareAutomationScheduleCancellation(otherTenant.agency,{actionId,key:randomUUID()})),e=>e.status===404);
 await admin.query("DELETE FROM idempotency_records WHERE agency_id=$1 AND operation='agency.automation-schedule.cancel'",[h.agency]);await assert.rejects(sdk.cancel(command),e=>e.status===404);assert.equal((await sdk.list({status:'cancelled'})).items[0].id,actionId);assert.equal((await sdk.events(actionId)).items.length,1);
 const facts=await h.facts();assert.equal(facts.approval_requests.length,0);assert.equal(facts.tasks.length,4);
});
test('Actual SDK reads and cancellation fail closed on current capability and source access changes',async t=>{
 const h=await fixture(t),{actionId}=await h.seed('client'),sdk=h.client.automationSchedules(),command=prepareAutomationScheduleCancellation(h.agency,{actionId,key:randomUUID()});
 await admin.query("UPDATE memberships SET role='assistant' WHERE id=$1",[h.actor.membershipId]);h.actor.role='assistant';h.setActor(h.actor);
 for(const call of [()=>sdk.list(),()=>sdk.events(actionId),()=>sdk.metrics(),()=>sdk.cancel(command)])await assert.rejects(call(),e=>e.status===403);
 await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['automations.manage','tasks.read','tasks.write','clients.read'],version=version+1 WHERE agency_id=$1 AND role='assistant'",[h.agency]);
 assert.equal((await sdk.list()).items.length,1);await admin.query("UPDATE agency_role_capabilities SET capabilities=ARRAY['automations.manage'],version=version+1 WHERE agency_id=$1 AND role='assistant'",[h.agency]);
 assert.deepEqual(await sdk.list(),{items:[],nextCursor:null});assert.equal((await sdk.metrics()).queued,0);assert.deepEqual(await sdk.events(actionId),{items:[],nextCursor:null});await assert.rejects(sdk.cancel(command),e=>e.status===404);
 assert.equal((await admin.query('SELECT status FROM agency_automation_scheduled_actions WHERE agency_id=$1 AND id=$2',[h.agency,actionId])).rows[0].status,'queued');
});
