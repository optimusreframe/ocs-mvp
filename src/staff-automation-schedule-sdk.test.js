import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createStaffAutomationScheduleSdk,prepareAutomationScheduleCancellation,projectAutomationSchedule,projectAutomationScheduleEvent,projectAutomationScheduleMetrics} from './staff-automation-schedule-sdk.js';
const agencyId=randomUUID(),actionId=randomUUID(),at='2026-11-18T12:00:00.000000Z';
const row=()=>({id:actionId,ruleId:randomUUID(),ruleName:'Synthetic <b>literal</b>',ruleVersion:1,actionIndex:0,delayMinutes:1,status:'queued',attempts:0,terminalReason:null,approvalId:null,canCancel:true,availableAt:at,expiresAt:'2026-12-18T12:00:00Z',createdAt:at,updatedAt:at});
const event=()=>({id:randomUUID(),eventType:'creator_cancelled',priorStatus:'queued',nextStatus:'cancelled',attempt:0,terminalReason:'creator_cancelled',occurredAt:at});
const metrics=()=>({queued:3,due:1,expiredWaiting:1,leased:2,staleLeases:1,created:0,cancelled:0,expired:0,failed:0,oldestDueAt:at,observedAt:at,externalServices:false});
test('Schedule projections retain literal metadata and distinguish ownership from cancellable state',()=>{
 const value=projectAutomationSchedule(row());assert.ok(Object.isFrozen(value));assert.equal(value.ruleName,'Synthetic <b>literal</b>');
 assert.equal(projectAutomationSchedule({...row(),status:'cancelled',terminalReason:'creator_cancelled'}).canCancel,true);
 assert.equal(projectAutomationSchedule({...row(),status:'created',approvalId:randomUUID(),canCancel:false}).status,'created');
 for(const mutate of [v=>v.sourceTaskId=randomUUID(),v=>v.eventData={},v=>v.leaseToken=randomUUID(),v=>v.version=1,v=>v.ruleVersion=0,v=>v.actionIndex=5,v=>v.delayMinutes=10081,v=>v.attempts=6,v=>v.canCancel='true',v=>v.approvalId=randomUUID(),v=>v.status='executed',v=>v.terminalReason='sent',v=>v.availableAt='2026-02-30T12:00:00Z',v=>v.expiresAt=v.availableAt]){const v=row();mutate(v);assert.throws(()=>projectAutomationSchedule(v));}
 assert.throws(()=>projectAutomationSchedule({...row(),status:'created'}));
});
test('Schedule DTOs reject getters hidden fields symbols and inherited objects without invoking accessors',()=>{
 let invoked=0;for(const [make,project,key] of [[row,projectAutomationSchedule,'ruleName'],[event,projectAutomationScheduleEvent,'eventType'],[metrics,projectAutomationScheduleMetrics,'due']]){
  const v=make();Object.defineProperty(v,key,{enumerable:true,get(){invoked++;return'bad';}});assert.throws(()=>project(v));
  for(const mutate of [v=>v[Symbol()]=true,v=>Object.defineProperty(v,'hidden',{value:1}),v=>Object.setPrototypeOf(v,{})]){const v=make();mutate(v);assert.throws(()=>project(v));}
 }assert.equal(invoked,0);
});
test('Schedule event projection follows all seven SQL transitions and rejects execution claims',()=>{
 const variants=[['leased','queued','leased',1,null],['lease_reclaimed','leased','queued',4,null],['approval_created','leased','created',1,null],['cancelled','leased','cancelled',1,'source_changed'],['creator_cancelled','queued','cancelled',0,'creator_cancelled'],['expired','queued','expired',0,'expired'],['failed','leased','failed',5,'attempts_exhausted']];
 for(const [eventType,priorStatus,nextStatus,attempt,terminalReason]of variants)assert.ok(Object.isFrozen(projectAutomationScheduleEvent({...event(),eventType,priorStatus,nextStatus,attempt,terminalReason})));
 for(const patch of [{priorStatus:'created'},{nextStatus:'created'},{attempt:6},{terminalReason:null},{eventType:'sent'},{occurredAt:'bad'},{actorId:randomUUID()},{eventType:'lease_reclaimed',priorStatus:'leased',nextStatus:'queued',attempt:5,terminalReason:null}])assert.throws(()=>projectAutomationScheduleEvent({...event(),...patch}));
});
test('Schedule metrics preserve current observedAt and enforce bounded counts without asserting production execution',()=>{
 assert.ok(Object.isFrozen(projectAutomationScheduleMetrics(metrics())));assert.ok(projectAutomationScheduleMetrics({...metrics(),due:0,oldestDueAt:null}));
 for(const patch of [{due:4},{expiredWaiting:3},{staleLeases:3},{queued:-1},{failed:1.5},{externalServices:true},{due:0},{oldestDueAt:null},{observedAt:'bad'},{provider:'connected'}])assert.throws(()=>projectAutomationScheduleMetrics({...metrics(),...patch}));
});
test('Schedule SDK binds filters and independent list and event cursors and refuses malformed pages before publication',async()=>{
 const calls=[];let response={items:[row()],nextCursor:'schedule-cursor'};const sdk=createStaffAutomationScheduleSdk({agencyId,read:async path=>{calls.push(path);return response;}});
 assert.equal((await sdk.list({status:'queued',limit:1})).nextCursor,'schedule-cursor');assert.equal(calls[0],'/v1/agency/automation-scheduled-actions?limit=1&status=queued');response={items:[event()],nextCursor:null};await sdk.events(actionId,{cursor:'event-cursor',limit:2});assert.equal(calls.at(-1),'/v1/agency/automation-scheduled-actions/'+actionId+'/events?limit=2&cursor=event-cursor');response=metrics();await sdk.metrics();assert.equal(calls.at(-1),'/v1/agency/automation-scheduler/metrics');
 const count=calls.length;for(const v of [{status:'all'},{limit:0},{limit:101},{cursor:''},{extra:true}])await assert.rejects(sdk.list(v));await assert.rejects(sdk.events('bad'));await assert.rejects(sdk.events(actionId,{status:'queued'}));assert.equal(calls.length,count);
 for(const v of [{items:[row(),row()],nextCursor:null},{items:[],nextCursor:'next'},{items:[row()],nextCursor:'same'},{items:[{...row(),status:'leased'}],nextCursor:null},{items:new Array(1),nextCursor:null},{items:[row()],nextCursor:null,extra:true}]){response=v;await assert.rejects(sdk.list({status:'queued',cursor:'same'}));}
 let invoked=0;const items=[row()];Object.defineProperty(items,'0',{enumerable:true,get(){invoked++;return row();}});response={items,nextCursor:null};await assert.rejects(sdk.list());assert.equal(invoked,0);
});
test('Schedule cancellation captures a branded scope and original nonce, sends no If-Match or payload, validates exact result',async()=>{
 const calls=[],input={actionId,key:randomUUID()},command=prepareAutomationScheduleCancellation(agencyId,input);input.actionId=randomUUID();input.key=randomUUID();let response={id:actionId,status:'cancelled',terminalReason:'creator_cancelled'};
 const sdk=createStaffAutomationScheduleSdk({agencyId,read:async()=>{},write:async(path,options)=>{calls.push({path,options});return response;}});
 assert.ok(Object.isFrozen(await sdk.cancel(command)));await sdk.cancel(command);assert.deepEqual(calls[0],calls[1]);assert.deepEqual(calls[0],{path:'/v1/agency/automation-scheduled-actions/'+actionId+'/cancel',options:{method:'POST',headers:{'idempotency-key':command.key},body:{},entity:'automation-schedule'}});
 await assert.rejects(sdk.cancel({...command}));await assert.rejects(sdk.cancel(prepareAutomationScheduleCancellation(randomUUID(),{actionId,key:randomUUID()})));assert.equal(calls.length,2);
 for(const patch of [{id:randomUUID()},{status:'created'},{terminalReason:'source_changed'},{approvalId:randomUUID()}]){response={id:actionId,status:'cancelled',terminalReason:'creator_cancelled',...patch};await assert.rejects(sdk.cancel(command));}
 for(const patch of [{actionId:'bad'},{key:'short'},{key:'a'.repeat(129)},{key:'a'.repeat(16)+'\n'},{body:{}}])assert.throws(()=>prepareAutomationScheduleCancellation(agencyId,{actionId,key:randomUUID(),...patch}));
});
