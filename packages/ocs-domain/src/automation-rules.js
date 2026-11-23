import { DomainError } from './errors.js';

const eventFields=Object.freeze({
  'claim.created':['claimId','stage','lossType','region'],
  'claim.stage_changed':['claimId','fromStage','toStage'],
  'task.created':['taskId','claimId','clientId','parentType','priority','status'],
  'task.status_changed':['taskId','claimId','clientId','parentType','fromStatus','toStatus','priority'],
  'task.assigned':['taskId','claimId','clientId','parentType','fromAssigneeMembershipId','toAssigneeMembershipId','priority','status'],
  'task.due_date_changed':['taskId','claimId','clientId','parentType','fromDueAt','toDueAt','priority','status'],
});
const priorities=new Set(['low','normal','high','urgent']);
const actionTypes=new Set(['email_draft','sms_draft','call_note','document_generation','portal_update','payment_proposal','signature_packet','workflow_change']);
const aiActionScopes=new Set(['search','internalTask','emailDraft','smsDraft','callNote','documentGeneration','portalPublish','signaturePacket','workflowChange','financialChange']);
const ruleStatuses=new Set(['draft','active','paused','archived']);
const fail=(message)=>{throw new DomainError('VALIDATION_ERROR',message,400)};
const isObject=(value)=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const hasExactKeys=(value,expected)=>Object.keys(value).sort().join(',')===[...expected].sort().join(',');
const validText=(value,max)=>typeof value==='string'&&value.trim().length>0&&value.length<=max;

function validateAction(action){
  if(!isObject(action)||typeof action.type!=='string')fail('Automation action is invalid.');
  const delayMinutes=Object.hasOwn(action,'delayMinutes')?action.delayMinutes:undefined;
  if(delayMinutes!==undefined&&(!Number.isInteger(delayMinutes)||delayMinutes<1||delayMinutes>10_080))fail('Automation delay must be between 1 minute and 7 days.');
  const delayFields=delayMinutes===undefined?[]:['delayMinutes'];
  if(action.type==='create_task_draft'){
    if(!hasExactKeys(action,['type','title','priority',...(Object.hasOwn(action,'dueInDays')?['dueInDays']:[]),...delayFields])||!validText(action.title,120)||!priorities.has(action.priority)||(Object.hasOwn(action,'dueInDays')&&(!Number.isInteger(action.dueInDays)||action.dueInDays<0||action.dueInDays>365)))fail('Automation task draft is invalid.');
    return Object.freeze({type:action.type,title:action.title.trim(),priority:action.priority,...(Object.hasOwn(action,'dueInDays')?{dueInDays:action.dueInDays}:{}),...(delayMinutes===undefined?{}:{delayMinutes})});
  }
  if(action.type==='request_human_approval'){
    const isAiProposal=action.actionType==='ai_proposal';
    if(!hasExactKeys(action,['type','actionType','summary',...(isAiProposal?['actionScope']:[]),...delayFields])||(!actionTypes.has(action.actionType)&&!isAiProposal)||!validText(action.summary,240)||action.summary.trim().length<10||(isAiProposal&&!aiActionScopes.has(action.actionScope)))fail('Automation approval draft is invalid.');
    return Object.freeze({type:action.type,actionType:action.actionType,summary:action.summary.trim(),...(isAiProposal?{actionScope:action.actionScope}:{}),...(delayMinutes===undefined?{}:{delayMinutes})});
  }
  fail('Automation action type is not allowed.');
}

export function validateAutomationRule(rule){
  if(!isObject(rule)||!hasExactKeys(rule,['id','agencyId','version','name','status','trigger','conditions','actions']))fail('Automation rule shape is invalid.');
  if(!validText(rule.id,100)||!validText(rule.agencyId,100)||!Number.isInteger(rule.version)||rule.version<1||!validText(rule.name,120)||!ruleStatuses.has(rule.status))fail('Automation rule metadata is invalid.');
  const fields=eventFields[rule.trigger];if(!fields)fail('Automation trigger is not allowed.');
  if(!Array.isArray(rule.conditions)||rule.conditions.length>10||!Array.isArray(rule.actions)||rule.actions.length<1||rule.actions.length>5)fail('Automation conditions or actions are invalid.');
  const conditions=rule.conditions.map((condition)=>{
    if(!isObject(condition)||!hasExactKeys(condition,['field','operator','value'])||!fields.includes(condition.field)||!['eq','neq','in','not_in'].includes(condition.operator))fail('Automation condition is not allowed for this trigger.');
    if(condition.operator==='in'||condition.operator==='not_in'){
      if(!Array.isArray(condition.value)||condition.value.length<1||condition.value.length>10||condition.value.some((value)=>!validText(value,120)))fail('Automation condition values are invalid.');
      return Object.freeze({field:condition.field,operator:condition.operator,value:Object.freeze(condition.value.map((value)=>value.trim()))});
    }
    if(!validText(condition.value,120))fail('Automation condition value is invalid.');
    return Object.freeze({field:condition.field,operator:condition.operator,value:condition.value.trim()});
  });
  return Object.freeze({id:rule.id,agencyId:rule.agencyId,version:rule.version,name:rule.name.trim(),status:rule.status,trigger:rule.trigger,conditions:Object.freeze(conditions),actions:Object.freeze(rule.actions.map(validateAction))});
}

function validateEventEnvelope(event){
  if(!isObject(event)||!validText(event.id,120)||!validText(event.agencyId,100)||!validText(event.type,80)||!isObject(event.data))fail('Automation event is invalid.');
}

/** Validate caller-provided/domain event data without reading or authorizing its IDs. */
export function normalizeAutomationEvent(event){
  validateEventEnvelope(event);
  const fields=eventFields[event.type];if(!fields)fail('Automation event type is not allowed.');
  if(Object.keys(event.data).some(key=>!fields.includes(key)||typeof event.data[key]!=='string'||event.data[key].length>255))fail('Automation event contains unsupported fields.');
  const taskEvent=event.type.startsWith('task.');
  const required=taskEvent?fields.filter(key=>!['claimId','clientId','parentType'].includes(key)):fields;
  if(required.some(key=>!Object.hasOwn(event.data,key)||!validText(event.data[key],255)))fail('Automation event is missing required fields.');
  const data={...event.data};
  if(taskEvent){
    for(const key of ['claimId','clientId'])if(Object.hasOwn(data,key)&&!validText(data[key],255))fail('Automation task parent is invalid.');
    if(data.claimId&&data.clientId)fail('Automation task parents are mutually exclusive.');
    // Legacy claim events keep working. New variants must explicitly identify their parent kind.
    const derived=data.claimId?'claim':data.clientId?'client':'agency';
    if(Object.hasOwn(data,'parentType')?data.parentType!==derived:derived!=='claim')fail('Automation task parent type is missing or inconsistent.');
    data.parentType=derived;
    if(event.type==='task.due_date_changed'){
      const canonical=value=>value==='none'||(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(value)&&Number.isFinite(new Date(value).getTime())&&new Date(value).toISOString().slice(0,23)===value.slice(0,23));
      if(!canonical(data.fromDueAt)||!canonical(data.toDueAt)||data.fromDueAt===data.toDueAt||!priorities.has(data.priority)||!['open','in_progress','blocked','done','cancelled'].includes(data.status))fail('Automation due-date transition is invalid.');
    }
    if(event.type==='task.assigned'){
      const membership=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if(!membership.test(data.fromAssigneeMembershipId)||!membership.test(data.toAssigneeMembershipId)||data.fromAssigneeMembershipId===data.toAssigneeMembershipId||!priorities.has(data.priority)||!['open','in_progress','blocked','done','cancelled'].includes(data.status))fail('Automation assignment transition is invalid.');
    }
  }
  return Object.freeze({id:event.id,agencyId:event.agencyId,type:event.type,data:Object.freeze(data)});
}

function eventMatchesCondition(event,condition){
  const actual=event.data[condition.field];
  if(typeof actual!=='string')return false;
  if(condition.operator==='eq')return actual===condition.value;
  if(condition.operator==='neq')return actual!==condition.value;
  if(condition.operator==='in')return condition.value.includes(actual);
  return !condition.value.includes(actual);
}

function proposalKey(rule,event,index){
  if(event.type.startsWith('task.')&&event.data.parentType!=='claim'){
    const key=`automation-task-v2:${JSON.stringify([rule.agencyId,rule.id,rule.version,event.id,event.data.taskId,event.data.parentType,event.data.clientId??null,index])}`;
    if(key.length>500)fail('Automation parent-aware proposal identity exceeds the allowed length.');
    return key;
  }
  return ['automation-v1',rule.agencyId,rule.id,rule.version,event.id,index].join(':');
}

/** Evaluate a tenant-scoped synthetic/domain event without executing any side effect. */
export function dryRunAutomationRule(inputRule,event,{previewDraft=false}={}){
  const rule=validateAutomationRule(inputRule);
  validateEventEnvelope(event);
  if(event.agencyId!==rule.agencyId)throw new DomainError('NOT_FOUND','Automation rule not found.',404);
  event=normalizeAutomationEvent(event);
  const draftPreview=rule.status==='draft'&&previewDraft;
  if(rule.status!=='active'&&!draftPreview)return Object.freeze({matched:false,reason:'rule_not_active',proposals:Object.freeze([])});
  if(event.type!==rule.trigger)return Object.freeze({matched:false,reason:'trigger_mismatch',proposals:Object.freeze([])});
  if(!rule.conditions.every((condition)=>eventMatchesCondition(event,condition)))return Object.freeze({matched:false,reason:'conditions_not_met',proposals:Object.freeze([])});
  const proposals=rule.actions.map((action,index)=>Object.freeze({
    deduplicationKey:proposalKey(rule,event,index),
    ruleId:rule.id,
    ruleVersion:rule.version,
    eventId:event.id,
    status:draftPreview?'preview_only':'pending_human_review',
    action,
    externalEffect:'none',
  }));
  return Object.freeze({matched:true,reason:'conditions_met',proposals:Object.freeze(proposals)});
}
