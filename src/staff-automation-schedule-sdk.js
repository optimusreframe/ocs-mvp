import {closedAssetObject,clientAssetId as id} from './staff-client-asset-sdk.js';

const statuses=['queued','leased','created','cancelled','expired','failed'];
const reasons=['rule_changed','source_changed','actor_inactive','capability_revoked','claim_scope_changed','policy_disabled','expired','attempts_exhausted','creator_cancelled'];
const commands=new WeakSet(),root='/v1/agency/automation-scheduled-actions';
const bad=()=>{throw TypeError('Scheduled automation data could not be verified.');};
const closed=(v,keys,optional=[])=>closedAssetObject(v,keys,optional)&&Reflect.ownKeys(v).every(k=>Object.getOwnPropertyDescriptor(v,k).enumerable);
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
function instant(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?Z$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)!==v.slice(0,10))bad();return v;}
function reason(v){return v===null||reasons.includes(v);}
export function projectAutomationSchedule(row){
 if(!closed(row,['id','ruleId','ruleName','ruleVersion','actionIndex','delayMinutes','status','attempts','terminalReason','approvalId','canCancel','availableAt','expiresAt','createdAt','updatedAt'])||!id(row.id)||!id(row.ruleId)||!text(row.ruleName,120)||!integer(row.ruleVersion,1,2147483647)||!integer(row.actionIndex,0,4)||!integer(row.delayMinutes,1,10080)||!statuses.includes(row.status)||!integer(row.attempts,0,5)||!reason(row.terminalReason)||typeof row.canCancel!=='boolean'||(row.status==='created'?!id(row.approvalId):row.approvalId!==null))bad();
 for(const k of ['availableAt','expiresAt','createdAt','updatedAt'])instant(row[k]);
 if(Date.parse(row.expiresAt)<=Date.parse(row.availableAt))bad();
 // canCancel describes ownership, including on terminal rows. It is not eligibility.
 return Object.freeze({...row});
}
export function projectAutomationScheduleEvent(row){
 if(!closed(row,['id','eventType','priorStatus','nextStatus','attempt','terminalReason','occurredAt'])||!id(row.id)||!integer(row.attempt,0,5)||!reason(row.terminalReason))bad();
 const {eventType:e,priorStatus:p,nextStatus:n,attempt:a,terminalReason:r}=row;
 const valid=e==='leased'&&p==='queued'&&n==='leased'&&a>=1&&r===null
  ||e==='lease_reclaimed'&&p==='leased'&&n==='queued'&&a>=1&&a<=4&&r===null
  ||e==='approval_created'&&p==='leased'&&n==='created'&&a>=1&&r===null
  ||e==='cancelled'&&p==='leased'&&n==='cancelled'&&a>=1&&reasons.slice(0,6).includes(r)
  ||e==='creator_cancelled'&&p==='queued'&&n==='cancelled'&&r==='creator_cancelled'
  ||e==='expired'&&['queued','leased'].includes(p)&&n==='expired'&&r==='expired'
  ||e==='failed'&&p==='leased'&&n==='failed'&&['attempts_exhausted','expired'].includes(r);
 if(!valid)bad();instant(row.occurredAt);return Object.freeze({...row});
}
export function projectAutomationScheduleMetrics(row){
 const counts=['queued','due','expiredWaiting','leased','staleLeases','created','cancelled','expired','failed'];
 if(!closed(row,[...counts,'oldestDueAt','observedAt','externalServices'])||counts.some(k=>!integer(row[k],0,Number.MAX_SAFE_INTEGER))||row.externalServices!==false||row.due+row.expiredWaiting>row.queued||row.staleLeases>row.leased||(row.due===0?row.oldestDueAt!==null:row.oldestDueAt===null))bad();
 instant(row.observedAt);if(row.oldestDueAt!==null)instant(row.oldestDueAt);return Object.freeze({...row});
}
function options(v,filtered){
 if(!closed(v,[],['cursor','limit',...(filtered?['status']:[])]))bad();
 const cursor=v.cursor??null,limit=v.limit??25,status=v.status??null;
 if(cursor!==null&&!text(cursor,500)||!integer(limit,1,100)||status!==null&&!statuses.includes(status))bad();return{cursor,limit,status};
}
function page(raw,opts,project){
 if(!closed(raw,['items','nextCursor'])||!Array.isArray(raw.items)||Object.getPrototypeOf(raw.items)!==Array.prototype||raw.items.length>opts.limit||Reflect.ownKeys(raw.items).length!==raw.items.length+1||raw.nextCursor!==null&&(!text(raw.nextCursor,500)||raw.nextCursor===opts.cursor||!raw.items.length))bad();
 const items=Array.from({length:raw.items.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(raw.items,String(i));if(!d||!Object.hasOwn(d,'value')||!d.enumerable)bad();return project(d.value);});
 if(new Set(items.map(v=>v.id)).size!==items.length)bad();return Object.freeze({items:Object.freeze(items),nextCursor:raw.nextCursor});
}
export function prepareAutomationScheduleCancellation(agencyId,input){
 if(!id(agencyId)||!closed(input,['actionId','key'])||!id(input.actionId)||!text(input.key,128)||input.key.length<16||/[\u0000-\u001f\u007f]/.test(input.key))bad();
 const command=Object.freeze({agencyId,actionId:input.actionId,key:input.key});commands.add(command);return command;
}
export function createStaffAutomationScheduleSdk({agencyId,read,write}={}){
 if(!id(agencyId)||typeof read!=='function')bad();
 const query=o=>{const q=new URLSearchParams({limit:String(o.limit)});if(o.cursor!==null)q.set('cursor',o.cursor);if(o.status!==null)q.set('status',o.status);return q;};
 return Object.freeze({
  async list(input={}){const o=options(input,true);return page(await read(root+'?'+query(o)),o,row=>{const out=projectAutomationSchedule(row);if(o.status!==null&&out.status!==o.status)bad();return out;});},
  async events(actionId,input={}){if(!id(actionId))bad();const o=options(input,false);return page(await read(root+'/'+encodeURIComponent(actionId)+'/events?'+query(o)),o,projectAutomationScheduleEvent);},
  async metrics(){return projectAutomationScheduleMetrics(await read('/v1/agency/automation-scheduler/metrics'));},
  async cancel(command){if(!commands.has(command)||command.agencyId!==agencyId||typeof write!=='function')bad();const row=await write(root+'/'+encodeURIComponent(command.actionId)+'/cancel',{method:'POST',headers:{'idempotency-key':command.key},body:{},entity:'automation-schedule'});if(!closed(row,['id','status','terminalReason'])||row.id!==command.actionId||row.status!=='cancelled'||row.terminalReason!=='creator_cancelled')bad();return Object.freeze({...row});},
 });
}
