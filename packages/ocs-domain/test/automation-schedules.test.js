import assert from 'node:assert/strict';
import test from 'node:test';
import { cancelAutomationScheduleIntent, completeAutomationScheduleIntent, createAutomationScheduleIntent, DomainError, leaseAutomationScheduleIntent, retryAutomationScheduleIntent } from '../src/index.js';

const rule={id:'rule-1',agencyId:'agency-1',version:4,name:'Follow up',status:'active',trigger:'claim.stage_changed',conditions:[{field:'toStage',operator:'not_in',value:['closed','litigation']}],actions:[{type:'create_task_draft',title:'Review the claim',priority:'high',dueInDays:2}]};
const event={id:'claim-stage:claim-1:v2',agencyId:'agency-1',type:'claim.stage_changed',data:{claimId:'claim-1',fromStage:'intake',toStage:'review'}};
const initial=()=>createAutomationScheduleIntent({rule,event,actionIndex:0,delayMinutes:60,sourceVersion:2,createdBy:'actor-1',id:'schedule-1',now:'2026-11-02T12:00:00.000Z'});
const assertDomainError=(run)=>assert.throws(run,(error)=>error instanceof DomainError&&error.code==='VALIDATION_ERROR');

test('automation schedule intents snapshot tenant, rule, allowlisted event, and internal proposal with bounded due and expiry times',()=>{
  const item=initial();
  assert.equal(item.agencyId,'agency-1');assert.equal(item.ruleVersion,4);assert.equal(item.status,'queued');
  assert.deepEqual(item.eventData,{claimId:'claim-1',fromStage:'intake',toStage:'review'});assert.equal(item.sourceVersion,2);
  assert.equal(item.availableAt,'2026-11-02T13:00:00.000Z');assert.equal(item.expiresAt,'2026-12-02T13:00:00.000Z');
  assert.equal(item.action.type,'create_task_draft');assert.equal(item.approvalId,null);
});

test('schedule creation fails closed for nonmatching rules, external event fields, and delay bounds',()=>{
  assertDomainError(()=>createAutomationScheduleIntent({rule,event:{...event,data:{...event.data,toStage:'closed'}},actionIndex:0,delayMinutes:2,sourceVersion:1,createdBy:'actor-1',id:'schedule-2'}));
  assertDomainError(()=>createAutomationScheduleIntent({rule,event:{...event,data:{...event.data,email:'owner@example.invalid'}},actionIndex:0,delayMinutes:2,sourceVersion:1,createdBy:'actor-1',id:'schedule-3'}));
  for(const delayMinutes of [0,-1,10_081,1.5])assertDomainError(()=>createAutomationScheduleIntent({rule,event,actionIndex:0,delayMinutes,sourceVersion:1,createdBy:'actor-1',id:'schedule-4'}));
  assertDomainError(()=>createAutomationScheduleIntent({rule,event,actionIndex:0,delayMinutes:2,createdBy:'actor-1',id:'schedule-5'}));
});

test('schedule leasing respects due time, expiry, attempt limit, and fenced approval completion',()=>{
  const item=initial();
  const early=leaseAutomationScheduleIntent(item,{leaseToken:'lease-1',now:'2026-11-02T12:59:59.000Z'});assert.equal(early.status,'queued');
  const expired=leaseAutomationScheduleIntent(item,{leaseToken:'lease-1',now:'2027-01-01T00:00:00.000Z'});assert.equal(expired.status,'expired');
  const leased=leaseAutomationScheduleIntent(item,{leaseToken:'lease-1',now:'2026-11-02T13:00:00.000Z'});assert.equal(leased.status,'leased');assert.equal(leased.attempts,1);
  assertDomainError(()=>completeAutomationScheduleIntent(leased,{leaseToken:'stale-token',approvalId:'approval-1',now:'2026-11-02T13:01:00.000Z'}));
  const completed=completeAutomationScheduleIntent(leased,{leaseToken:'lease-1',approvalId:'approval-1',now:'2026-11-02T13:01:00.000Z'});
  assert.equal(completed.status,'created');assert.equal(completed.approvalId,'approval-1');assert.equal(completed.leaseToken,null);
  assertDomainError(()=>completeAutomationScheduleIntent(leased,{leaseToken:'lease-1',approvalId:'approval-1',now:'2026-11-02T13:06:00.000Z'}));
});

test('schedule retry is bounded and cancelled items remain actor-owned',()=>{
  const leased=leaseAutomationScheduleIntent(initial(),{leaseToken:'lease-1',now:'2026-11-02T13:00:00.000Z'});
  const retried=retryAutomationScheduleIntent(leased,{leaseToken:'lease-1',now:'2026-11-02T13:00:01.000Z',retryAfterSeconds:15});
  assert.equal(retried.status,'queued');assert.equal(retried.availableAt,'2026-11-02T13:00:16.000Z');assert.equal(retried.leaseToken,null);
  assert.equal(cancelAutomationScheduleIntent(initial(),{actorId:'actor-1'}).status,'cancelled');
  assertDomainError(()=>cancelAutomationScheduleIntent(initial(),{actorId:'actor-2'}));
  assertDomainError(()=>cancelAutomationScheduleIntent(leased,{actorId:'actor-1'}));
});

test('explicit Task parents enter internal draft scheduling while Claim payloads remain unchanged',()=>{
  const taskRule={id:'rule',agencyId:'agency',version:1,name:'Synthetic Task schedule',status:'active',trigger:'task.created',conditions:[],actions:[{type:'create_task_draft',title:'Synthetic follow-up',priority:'normal',delayMinutes:5}]};
  for(const data of [{parentType:'agency'},{parentType:'client',clientId:'synthetic-client'}]){
    const input={rule:taskRule,event:{id:'event',agencyId:'agency',type:'task.created',data:{taskId:'synthetic-task',priority:'normal',status:'open',...data}},actionIndex:0,delayMinutes:5,sourceVersion:1,createdBy:'actor',id:'schedule'};
    const item=createAutomationScheduleIntent(input);assert.equal(item.eventData.parentType,data.parentType);assert.equal(item.eventData.clientId,data.clientId);assert.match(item.deduplicationKey,/^automation-task-v2:/);
    assert.throws(()=>createAutomationScheduleIntent({...input,rule:{...taskRule,actions:[{type:'request_human_approval',actionType:'email_draft',summary:'Synthetic draft remains Claim-only.',delayMinutes:5}]}}),/internal task drafts only/);
  }
  for(const parent of [{claimId:'synthetic-claim'},{parentType:'agency'}])assert.throws(()=>createAutomationScheduleIntent({rule:taskRule,event:{id:'event',agencyId:'foreign-agency',type:'task.created',data:{taskId:'synthetic-task',priority:'normal',status:'open',...parent,forbidden:'value'}},actionIndex:0,delayMinutes:5,sourceVersion:1,createdBy:'actor',id:'schedule'}),error=>error.code==='NOT_FOUND'&&error.status===404);
  const scheduled=createAutomationScheduleIntent({rule:taskRule,event:{id:'event',agencyId:'agency',type:'task.created',data:{taskId:'synthetic-task',claimId:'synthetic-claim',priority:'normal',status:'open'}},actionIndex:0,delayMinutes:5,sourceVersion:1,createdBy:'actor',id:'schedule'});assert.equal(scheduled.eventData.claimId,'synthetic-claim');assert.equal(Object.hasOwn(scheduled.eventData,'parentType'),false,'legacy stored payload stays unchanged');
});

test('assigned Task schedules snapshot the real membership transition without widening parent action authority',()=>{
 const from='71111111-1111-4111-8111-aaaaaaaaaaaa',to='71111111-1111-4111-8111-111111111111';
 for(const parent of [{claimId:'claim-1'},{parentType:'agency'},{parentType:'client',clientId:'client-1'}]){
  const r={...rule,trigger:'task.assigned',conditions:[]},e={id:'task-assigned:task-1:v2',agencyId:rule.agencyId,type:'task.assigned',data:{taskId:'task-1',...parent,fromAssigneeMembershipId:from,toAssigneeMembershipId:to,status:'open',priority:'normal'}};
  const intent=createAutomationScheduleIntent({rule:r,event:e,actionIndex:0,delayMinutes:1,sourceVersion:2,createdBy:'actor',id:'job'});assert.equal(intent.eventType,'task.assigned');assert.equal(intent.sourceVersion,2);assert.equal(intent.eventData.toAssigneeMembershipId,to);assert.equal(intent.status,'queued');
 }
});

test('due-date schedules preserve canonical microsecond transitions including removal without external effects',()=>{
 for(const parent of [{claimId:'claim-1'},{parentType:'agency'},{parentType:'client',clientId:'client-1'}]){
  const r={...rule,trigger:'task.due_date_changed',conditions:[]},event={id:'task-due:task-1:v3',agencyId:rule.agencyId,type:'task.due_date_changed',data:{taskId:'task-1',...parent,fromDueAt:'2026-12-01T10:00:00.123456Z',toDueAt:'none',priority:'normal',status:'open'}};
  const intent=createAutomationScheduleIntent({rule:r,event,actionIndex:0,delayMinutes:1,sourceVersion:3,createdBy:'actor',id:'due-job'});assert.equal(intent.eventType,event.type);assert.equal(intent.sourceVersion,3);assert.equal(intent.eventData.toDueAt,'none');assert.equal(intent.status,'queued');
 }
});
