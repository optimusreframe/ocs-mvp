import { DomainError } from './errors.js';
import { dryRunAutomationRule, normalizeAutomationEvent, validateAutomationRule } from './automation-rules.js';

export const AUTOMATION_SCHEDULE_MAX_DELAY_MINUTES = 10_080;
export const AUTOMATION_SCHEDULE_MAX_ATTEMPTS = 5;

const fail=(message)=>{throw new DomainError('VALIDATION_ERROR',message,400)};
const isObject=(value)=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const isId=(value)=>typeof value==='string'&&value.length>0&&value.length<=120;
const iso=(value,name)=>{
  const date=value instanceof Date?value:new Date(value);
  if(!Number.isFinite(date.getTime()))fail(`${name} is invalid.`);
  return date;
};

/** Create immutable scheduling metadata for an internal human-review proposal. */
export function createAutomationScheduleIntent({rule:inputRule,event,actionIndex,delayMinutes,sourceVersion,createdBy,id,now=new Date()}={}){
  const rule=validateAutomationRule(inputRule);
  const evaluation=dryRunAutomationRule(rule,event);
  const normalizedEvent=normalizeAutomationEvent(event);
  if(!evaluation.matched)fail('Only a matching active automation can be scheduled.');
  if(!Number.isInteger(actionIndex)||actionIndex<0||actionIndex>=evaluation.proposals.length)fail('Automation schedule action index is invalid.');
  if(!Number.isInteger(delayMinutes)||delayMinutes<1||delayMinutes>AUTOMATION_SCHEDULE_MAX_DELAY_MINUTES)fail('Automation delay must be between 1 minute and 7 days.');
  if(!Number.isInteger(sourceVersion)||sourceVersion<1)fail('Automation schedule source version is invalid.');
  if(!isId(id)||!isId(createdBy))fail('Automation schedule identity is invalid.');
  const action=evaluation.proposals[actionIndex].action;
  if(normalizedEvent.type.startsWith('task.')&&normalizedEvent.data.parentType!=='claim'&&action.type!=='create_task_draft')fail('Task parent scheduling supports internal task drafts only.');
  const createdAt=iso(now,'Automation schedule creation time');
  const availableAt=new Date(createdAt.getTime()+delayMinutes*60_000);
  const expiresAt=new Date(availableAt.getTime()+30*24*60*60_000);
  return Object.freeze({
    id,agencyId:rule.agencyId,ruleId:rule.id,ruleVersion:rule.version,eventId:event.id,eventType:event.type,
    eventData:Object.freeze({...event.data}),sourceVersion,actionIndex,action,createdBy,
    deduplicationKey:evaluation.proposals[actionIndex].deduplicationKey,
    status:'queued',delayMinutes,createdAt:createdAt.toISOString(),availableAt:availableAt.toISOString(),
    expiresAt:expiresAt.toISOString(),attempts:0,leaseToken:null,leaseExpiresAt:null,approvalId:null,
  });
}

/** Lease only due, unexpired work. A worker must re-evaluate the live event before completion. */
export function leaseAutomationScheduleIntent(input,{leaseToken,now=new Date(),leaseSeconds=300}={}){
  if(!isObject(input)||input.status!=='queued')fail('Only queued automation schedules can be leased.');
  if(!isId(leaseToken)||!Number.isInteger(leaseSeconds)||leaseSeconds<30||leaseSeconds>900)fail('Automation schedule lease is invalid.');
  const current=iso(now,'Automation schedule lease time');
  if(current.getTime()>=iso(input.expiresAt,'Automation schedule expiry').getTime())return Object.freeze({...input,status:'expired'});
  if(current.getTime()<iso(input.availableAt,'Automation schedule due time').getTime())return Object.freeze({...input});
  if(input.attempts>=AUTOMATION_SCHEDULE_MAX_ATTEMPTS)return Object.freeze({...input,status:'failed'});
  const leaseExpiresAt=new Date(current.getTime()+leaseSeconds*1000);
  return Object.freeze({...input,status:'leased',attempts:input.attempts+1,leaseToken,leaseExpiresAt:leaseExpiresAt.toISOString()});
}

/** Complete a lease into an approval draft reference; this function cannot execute an action. */
export function completeAutomationScheduleIntent(input,{leaseToken,approvalId,now=new Date()}={}){
  if(!isObject(input)||input.status!=='leased'||!isId(leaseToken)||leaseToken!==input.leaseToken||!isId(approvalId))fail('Automation schedule lease is stale or invalid.');
  const current=iso(now,'Automation schedule completion time');
  if(current.getTime()>=iso(input.leaseExpiresAt,'Automation schedule lease expiry').getTime()
    ||current.getTime()>=iso(input.expiresAt,'Automation schedule expiry').getTime())fail('Automation schedule lease has expired.');
  return Object.freeze({...input,status:'created',approvalId,leaseToken:null,leaseExpiresAt:null});
}

/** Requeue an uncompleted lease with bounded backoff; exhaustions become terminal. */
export function retryAutomationScheduleIntent(input,{leaseToken,now=new Date(),retryAfterSeconds=30}={}){
  if(!isObject(input)||input.status!=='leased'||!isId(leaseToken)||leaseToken!==input.leaseToken
    ||!Number.isInteger(retryAfterSeconds)||retryAfterSeconds<1||retryAfterSeconds>3600)fail('Automation schedule retry is invalid.');
  if(input.attempts>=AUTOMATION_SCHEDULE_MAX_ATTEMPTS)return Object.freeze({...input,status:'failed',leaseToken:null,leaseExpiresAt:null});
  const retryAt=new Date(iso(now,'Automation schedule retry time').getTime()+retryAfterSeconds*1000);
  if(retryAt.getTime()>=iso(input.expiresAt,'Automation schedule expiry').getTime())return Object.freeze({...input,status:'expired',leaseToken:null,leaseExpiresAt:null});
  return Object.freeze({...input,status:'queued',availableAt:retryAt.toISOString(),leaseToken:null,leaseExpiresAt:null});
}

/** A queued item may be cancelled by its owning actor; leased work is fenced from cancellation. */
export function cancelAutomationScheduleIntent(input,{actorId}={}){
  if(!isObject(input)||input.status!=='queued'||!isId(actorId)||input.createdBy!==actorId)fail('Automation schedule is not cancellable by this actor.');
  return Object.freeze({...input,status:'cancelled'});
}
