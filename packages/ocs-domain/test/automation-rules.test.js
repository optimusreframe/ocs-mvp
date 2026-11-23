import assert from 'node:assert/strict';
import test from 'node:test';
import { dryRunAutomationRule, DomainError, validateAutomationRule } from '../src/index.js';

const rule={id:'rule-demo-1',agencyId:'agency-demo',version:2,name:'Water intake follow-up',status:'active',trigger:'claim.created',conditions:[{field:'lossType',operator:'eq',value:'water'},{field:'region',operator:'in',value:['FL','GA']}],actions:[{type:'create_task_draft',title:'Review water-loss intake',priority:'high',dueInDays:2},{type:'request_human_approval',actionType:'email_draft',summary:'Prepare the welcome message for human review.'}]};
const event={id:'event-demo-1',agencyId:'agency-demo',type:'claim.created',data:{claimId:'claim-demo-1',stage:'intake',lossType:'water',region:'FL'}};
const domainError=(run,code,status)=>assert.throws(run,(error)=>error instanceof DomainError&&error.code===code&&error.status===status);

test('automation dry-run matches allowlisted event conditions and returns proposals only',()=>{
  const result=dryRunAutomationRule(rule,event);
  assert.equal(result.matched,true);assert.equal(result.reason,'conditions_met');assert.equal(result.proposals.length,2);
  assert.equal(result.proposals[0].status,'pending_human_review');assert.equal(result.proposals[0].externalEffect,'none');
  assert.deepEqual(result.proposals[0].action,{type:'create_task_draft',title:'Review water-loss intake',priority:'high',dueInDays:2});
  assert.equal(result.proposals[1].action.actionType,'email_draft');
});

test('automation actions may request a bounded delay before creating an internal review proposal',()=>{
  const delayed=validateAutomationRule({...rule,actions:[{type:'create_task_draft',title:'Review water-loss intake',priority:'high',delayMinutes:1440}]});
  assert.equal(delayed.actions[0].delayMinutes,1440);
  const proposal=dryRunAutomationRule(delayed,event).proposals[0];
  assert.equal(proposal.action.delayMinutes,1440);assert.equal(proposal.externalEffect,'none');
  for(const delayMinutes of [0,-1,10_081,1.2])domainError(()=>validateAutomationRule({...rule,actions:[{type:'create_task_draft',title:'Review water-loss intake',priority:'high',delayMinutes}]}),'VALIDATION_ERROR',400);
});

test('automation proposals have deterministic deduplication keys for the same event and rule version',()=>{
  const first=dryRunAutomationRule(rule,event);const replay=dryRunAutomationRule(rule,event);
  assert.deepEqual(first.proposals.map(item=>item.deduplicationKey),replay.proposals.map(item=>item.deduplicationKey));
  const nextVersion=dryRunAutomationRule({...rule,version:3},event);
  assert.notEqual(first.proposals[0].deduplicationKey,nextVersion.proposals[0].deduplicationKey);
  const nextEvent=dryRunAutomationRule(rule,{...event,id:'event-demo-2'});
  assert.notEqual(first.proposals[0].deduplicationKey,nextEvent.proposals[0].deduplicationKey);
});

test('automation dry-run safely reports inactive, mismatched, and nonmatching rules without proposals',()=>{
  assert.deepEqual(dryRunAutomationRule({...rule,status:'draft'},event),{matched:false,reason:'rule_not_active',proposals:[]});
  const draftPreview=dryRunAutomationRule({...rule,status:'draft'},event,{previewDraft:true});assert.equal(draftPreview.matched,true);assert.ok(draftPreview.proposals.every(item=>item.status==='preview_only'));
  assert.deepEqual(dryRunAutomationRule(rule,{...event,type:'claim.stage_changed',data:{claimId:'claim-demo-1',fromStage:'intake',toStage:'review'}}),{matched:false,reason:'trigger_mismatch',proposals:[]});
  assert.deepEqual(dryRunAutomationRule(rule,{...event,data:{...event.data,region:'TX'}}),{matched:false,reason:'conditions_not_met',proposals:[]});
});

test('automation multi-value not_in excludes configured claim phases in the event',()=>{
  const excludedRule={...rule,trigger:'claim.stage_changed',conditions:[{field:'toStage',operator:'not_in',value:['closed','litigation']}]};
  const reviewEvent={id:'phase-event-review',agencyId:'agency-demo',type:'claim.stage_changed',data:{claimId:'claim-demo-1',fromStage:'intake',toStage:'review'}};
  const closedEvent={...reviewEvent,id:'phase-event-closed',data:{...reviewEvent.data,toStage:'closed'}};
  assert.equal(dryRunAutomationRule(excludedRule,reviewEvent).matched,true);
  assert.equal(dryRunAutomationRule(excludedRule,closedEvent).reason,'conditions_not_met');
  domainError(()=>validateAutomationRule({...excludedRule,conditions:[{field:'toStage',operator:'not_in',value:[]}]}),'VALIDATION_ERROR',400);
});

test('automation rules fail closed for cross-tenant events',()=>{
  domainError(()=>dryRunAutomationRule(rule,{...event,agencyId:'agency-other'}),'NOT_FOUND',404);
});

test('automation contract rejects executable or unallowlisted rules, conditions, and actions',()=>{
  const invalidRules=[
    {...rule,trigger:'process.exec'},
    {...rule,conditions:[{field:'rawSQL',operator:'eq',value:'select 1'}]},
    {...rule,conditions:[{field:'region',operator:'regex',value:'.*'}]},
    {...rule,actions:[{type:'send_email',to:'demo@example.invalid'}]},
    {...rule,actions:[{type:'create_task_draft',title:'x',priority:'urgent',run:'arbitrary code'}]},
  ];
  for(const invalid of invalidRules)domainError(()=>validateAutomationRule(invalid),'VALIDATION_ERROR',400);
});

test('automation events reject unsupported data fields and malformed proposal payloads',()=>{
  domainError(()=>dryRunAutomationRule(rule,{...event,data:{...event.data,clientEmail:'owner@example.invalid'}}),'VALIDATION_ERROR',400);
  domainError(()=>dryRunAutomationRule(rule,{...event,data:{claimId:'claim-demo-1'}}),'VALIDATION_ERROR',400);
  domainError(()=>validateAutomationRule({...rule,actions:[{type:'request_human_approval',actionType:'send_payment',summary:'Make an unreviewed payment.'}]}),'VALIDATION_ERROR',400);
  domainError(()=>validateAutomationRule({...rule,actions:[{type:'request_human_approval',actionType:'ai_proposal',summary:'Prepare an AI suggestion for review.'}]}),'VALIDATION_ERROR',400);
  const scopedAi=validateAutomationRule({...rule,actions:[{type:'request_human_approval',actionType:'ai_proposal',actionScope:'emailDraft',summary:'Prepare an AI suggestion for review.'}]});
  assert.equal(scopedAi.actions[0].actionScope,'emailDraft');
  const workflowAi=validateAutomationRule({...rule,actions:[{type:'request_human_approval',actionType:'ai_proposal',actionScope:'workflowChange',summary:'Prepare a workflow proposal for human review.'}]});
  assert.equal(workflowAi.actions[0].actionScope,'workflowChange');
});

test('Task automation preview explicitly separates agency client and legacy claim parents',async()=>{
 const {normalizeAutomationEvent}=await import('../src/index.js');
 for(const type of ['task.created','task.status_changed']){
  const fields=type==='task.created'?{status:'open'}:{fromStatus:'open',toStatus:'done'};
  for(const [parentType,parent]of [['agency',{}],['client',{clientId:'synthetic-client'}],['claim',{claimId:'synthetic-claim'}]]){
   const taskEvent={id:'synthetic-parent-event',agencyId:rule.agencyId,type,data:{taskId:'synthetic-task',priority:'high',...fields,...parent,...(parentType==='claim'?{}:{parentType})}};
   const typedRule={...rule,trigger:type,conditions:[{field:'parentType',operator:'eq',value:parentType}],actions:[{type:'create_task_draft',title:'Synthetic follow-up',priority:'normal'}]};
   const before=JSON.stringify(taskEvent),normalized=normalizeAutomationEvent(taskEvent);assert.equal(normalized.data.parentType,parentType);assert.equal(JSON.stringify(taskEvent),before);assert.ok(Object.isFrozen(normalized)&&Object.isFrozen(normalized.data));assert.equal(dryRunAutomationRule(typedRule,taskEvent).matched,true);assert.equal(dryRunAutomationRule({...typedRule,status:'draft'},taskEvent,{previewDraft:true}).proposals[0].status,'preview_only');
   assert.equal(dryRunAutomationRule({...typedRule,conditions:[{field:'parentType',operator:'eq',value:parentType==='agency'?'client':'agency'}]},taskEvent).matched,false);
  }
 }
});

test('Task automation parent protocol rejects missing mixed forged and inherited parents',()=>{
 const taskRule={...rule,trigger:'task.created',conditions:[]},data={taskId:'synthetic-task',priority:'normal',status:'open'};
 for(const parent of [{},{parentType:'client'},{clientId:'synthetic-client'},{parentType:'claim'},{parentType:'agency',claimId:'synthetic-claim'},{parentType:'client',clientId:'synthetic-client',claimId:'synthetic-claim'},{parentType:'other'},{parentType:'agency',claimId:''},{parentType:'agency',clientId:null},{parentType:'agency',customerName:'Synthetic name'}])domainError(()=>dryRunAutomationRule(taskRule,{id:'event',agencyId:rule.agencyId,type:'task.created',data:{...data,...parent}}),'VALIDATION_ERROR',400);
 domainError(()=>dryRunAutomationRule(taskRule,{id:'event',agencyId:rule.agencyId,type:'task.created',data:Object.assign(Object.create(data),{parentType:'agency'})}),'VALIDATION_ERROR',400);
 domainError(()=>dryRunAutomationRule(taskRule,{id:'event',agencyId:'other-agency',type:'task.created',data:{forbidden:'value'}}),'NOT_FOUND',404);
});

test('new Task preview deduplication binds the source and parent without changing legacy keys',()=>{
 const taskRule={...rule,trigger:'task.created',conditions:[]},base={id:'same-event',agencyId:rule.agencyId,type:'task.created',data:{taskId:'task-a',claimId:'claim-a',priority:'normal',status:'open'}};
 const legacy=dryRunAutomationRule(taskRule,base).proposals[0].deduplicationKey;assert.equal(legacy,['automation-v1',rule.agencyId,rule.id,rule.version,base.id,0].join(':'));
 const key=data=>dryRunAutomationRule(taskRule,{...base,data:{taskId:'task-a',priority:'normal',status:'open',...data}}).proposals[0].deduplicationKey;
 const agency=key({parentType:'agency'}),clientA=key({parentType:'client',clientId:'client-a'}),clientB=key({parentType:'client',clientId:'client-b'}),otherTask=key({parentType:'agency',taskId:'task-b'});assert.equal(new Set([agency,clientA,clientB,otherTask,legacy]).size,5);assert.equal(clientA,key({parentType:'client',clientId:'client-a'}));assert.match(agency,/^automation-task-v2:/);
});

test('parent-aware preview keys remain inside the existing API identity bound',()=>{
 const taskRule={...rule,trigger:'task.created',conditions:[]};domainError(()=>dryRunAutomationRule(taskRule,{id:'"'.repeat(120),agencyId:rule.agencyId,type:'task.created',data:{taskId:'x'.repeat(255),clientId:'y'.repeat(255),parentType:'client',priority:'normal',status:'open'}}),'VALIDATION_ERROR',400);
});

test('assignment events use explicit distinct membership transitions for all Task parents and never execute actions',()=>{
 const from='71111111-1111-4111-8111-aaaaaaaaaaaa',to='71111111-1111-4111-8111-111111111111';
 for(const parent of [{claimId:'claim-1'},{parentType:'agency'},{parentType:'client',clientId:'client-1'}]){
  const r={...rule,trigger:'task.assigned',conditions:[{field:'toAssigneeMembershipId',operator:'eq',value:to}]},e={id:'task-assigned:task-1:v2',agencyId:rule.agencyId,type:'task.assigned',data:{taskId:'task-1',...parent,fromAssigneeMembershipId:from,toAssigneeMembershipId:to,priority:'normal',status:'open'}};
  const result=dryRunAutomationRule(r,e);assert.equal(result.matched,true);assert.equal(result.proposals.length,2);assert.ok(result.proposals.every(x=>x.externalEffect==='none'));
  for(const patch of [{toAssigneeMembershipId:from},{fromAssigneeMembershipId:'invented'},{toAssigneeMembershipId:''},{status:'invented'},{priority:'invented'}])domainError(()=>dryRunAutomationRule(r,{...e,data:{...e.data,...patch}}),'VALIDATION_ERROR',400);
 }
});

test('due-date events require distinct canonical UTC microsecond values or explicit none for every Task parent',()=>{
 for(const parent of [{claimId:'claim-1'},{parentType:'agency'},{parentType:'client',clientId:'client-1'}])for(const [fromDueAt,toDueAt]of [['none','2026-12-01T10:00:00.123456Z'],['2026-12-01T10:00:00.123456Z','2026-12-01T10:00:00.123457Z'],['2026-12-01T10:00:00.123457Z','none']]){
  const r={...rule,trigger:'task.due_date_changed',conditions:[{field:'toDueAt',operator:'eq',value:toDueAt}]},e={id:'task-due:task-1:v2',agencyId:rule.agencyId,type:'task.due_date_changed',data:{taskId:'task-1',...parent,fromDueAt,toDueAt,priority:'normal',status:'open'}};
  const result=dryRunAutomationRule(r,e);assert.equal(result.matched,true);assert.ok(result.proposals.every(x=>x.externalEffect==='none'));
  for(const value of [fromDueAt,'','2026-02-30T10:00:00.000000Z','2026-12-01T10:00:00.123456-05:00',null])domainError(()=>dryRunAutomationRule(r,{...e,data:{...e.data,toDueAt:value}}),'VALIDATION_ERROR',400);
 }
});
