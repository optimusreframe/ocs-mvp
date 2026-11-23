import {closedAssetObject,clientAssetId as id} from './staff-client-asset-sdk.js';
import {validateAutomationRule} from '../packages/ocs-domain/src/automation-rules.js';

const statuses=['draft','active','paused','archived'],triggers=['claim.created','claim.stage_changed','task.created','task.status_changed','task.assigned','task.due_date_changed'];
const bad=()=>{throw TypeError('Automation catalog data could not be verified.');};
const closed=(v,keys,optional=[])=>closedAssetObject(v,keys,optional)&&Reflect.ownKeys(v).every(k=>Object.getOwnPropertyDescriptor(v,k).enumerable);
const version=v=>Number.isSafeInteger(v)&&v>=1&&v<=2147483647;
const text=(v,n)=>typeof v==='string'&&v.trim().length>0&&v.length<=n;
const commands=new WeakSet();
function dense(v,max){if(!Array.isArray(v)||Object.getPrototypeOf(v)!==Array.prototype||v.length>max||Reflect.ownKeys(v).length!==v.length+1)bad();return Array.from({length:v.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(v,String(i));if(!d||!Object.hasOwn(d,'value')||!d.enumerable)bad();return d.value;});}
function snapshot(v,depth=0,budget={n:0}){
  if(depth>7||++budget.n>250)bad();if(v===null||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v))return v;if(typeof v==='string'&&v.length<=2000)return v;
  if(Array.isArray(v))return Object.freeze(dense(v,50).map(x=>snapshot(x,depth+1,budget)));
  if(!v||typeof v!=='object'||!closed(v,[],Reflect.ownKeys(v)))bad();
  return Object.freeze(Object.fromEntries(Object.keys(v).map(k=>[k,snapshot(v[k],depth+1,budget)])));
}
function instant(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?Z$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)!==v.slice(0,10))bad();return v;}
export function projectAutomationRule(row,agencyId,{ruleId=null,history=false}={}){
  const keys=history?['ruleId','version','name','trigger','conditions','actions','status','createdBy','createdAt']:['id','name','trigger','conditions','actions','status','version','createdBy','updatedBy','createdAt','updatedAt'];
  if(!id(agencyId)||!closed(row,keys)||!id(history?row.ruleId:row.id)||ruleId!==null&&(history?row.ruleId:row.id)!==ruleId||!version(row.version)||!id(row.createdBy)||!history&&!id(row.updatedBy))bad();
  const conditions=snapshot(row.conditions),actions=snapshot(row.actions);
  const normalized=validateAutomationRule({id:history?row.ruleId:row.id,agencyId,version:row.version,name:row.name,status:row.status,trigger:row.trigger,conditions,actions});
  instant(row.createdAt);if(!history)instant(row.updatedAt);
  return Object.freeze({...row,name:normalized.name,conditions:normalized.conditions,actions:normalized.actions});
}
export function projectAutomationPreview(row,ruleId=null){
  if(!closed(row,['id','ruleId','ruleName','ruleVersion','eventType','matched','reason','proposalCount','createdAt'])||!id(row.id)||!id(row.ruleId)||ruleId!==null&&row.ruleId!==ruleId||!text(row.ruleName,120)||!version(row.ruleVersion)||!triggers.includes(row.eventType)||typeof row.matched!=='boolean'||!['conditions_met','conditions_not_met','trigger_mismatch','rule_not_active'].includes(row.reason)||row.matched!==(row.reason==='conditions_met')||!Number.isInteger(row.proposalCount)||row.proposalCount<0||row.proposalCount>5||!row.matched&&row.proposalCount!==0)bad();
  instant(row.createdAt);return Object.freeze({...row});
}
function options(input,filter,allowed){
  if(!closed(input,[],['cursor','limit',filter]))bad();const cursor=input.cursor??null,limit=input.limit??25,value=input[filter]??null;
  if(cursor!==null&&!text(cursor,500)||!Number.isInteger(limit)||limit<1||limit>100||value!==null&&!allowed(value))bad();return{cursor,limit,value};
}
function page(raw,opts,project,identity){
  if(!closed(raw,['items','nextCursor'])||raw.nextCursor!==null&&(!text(raw.nextCursor,500)||raw.nextCursor===opts.cursor))bad();
  const items=dense(raw.items,opts.limit).map(project);if(raw.nextCursor!==null&&!items.length||new Set(items.map(identity)).size!==items.length)bad();return Object.freeze({items:Object.freeze(items),nextCursor:raw.nextCursor});
}
export function automationWriteReference(v){
 if(!closed(v,['kind','targetId','version','key'])||!['create','update','rollback'].includes(v.kind)||typeof v.key!=='string'||v.key.length<16||v.key.length>128||/[\u0000-\u001f\u007f]/.test(v.key)||(v.kind==='create'?v.targetId!==null||v.version!==null:!id(v.targetId)||!version(v.version)))bad();return Object.freeze({...v});
}
export function prepareAutomationCommand(agencyId,input,previous=null){
 if(!id(agencyId)||!closed(input,['kind','targetId','version','key','sourceVersion','fields'],['configurationReview']))bad();
 const ref=automationWriteReference({kind:input.kind,targetId:input.targetId,version:input.version,key:input.key}),allowed=['name','trigger','conditions','actions','status'];let fields;
 if(ref.kind==='create'){
  if(input.sourceVersion!==null||!closed(input.fields,['name','trigger','conditions','actions']))bad();
  const f=snapshot(input.fields),normalized=validateAutomationRule({id:agencyId,agencyId,version:1,status:'draft',...f});fields=Object.freeze(Object.fromEntries(['name','trigger','conditions','actions'].map(k=>[k,normalized[k]])));
 }else{
  const prior=projectAutomationRule(previous,agencyId,{ruleId:ref.targetId});if(prior.version!==ref.version)bad();
  if(ref.kind==='rollback'){if(!version(input.sourceVersion)||input.sourceVersion>ref.version||!closed(input.fields,[]))bad();fields=Object.freeze({});}
  else{if(input.sourceVersion!==null||!closed(input.fields,[],allowed)||!Object.keys(input.fields).length)bad();const f=snapshot(input.fields),normalized=validateAutomationRule({id:prior.id,agencyId,version:prior.version,name:prior.name,status:prior.status,trigger:prior.trigger,conditions:prior.conditions,actions:prior.actions,...f});fields=Object.freeze(Object.fromEntries(Object.keys(f).sort().map(k=>[k,normalized[k]])));}
 }
 let configurationReview;if(Object.hasOwn(input,'configurationReview')){const r=input.configurationReview;if(ref.kind!=='update'||!closed(r,['version','acknowledged'])||r.version!==ref.version||r.acknowledged!==true)bad();configurationReview=Object.freeze({version:r.version,acknowledged:true});}
 const command=Object.freeze({agencyId,...ref,sourceVersion:input.sourceVersion,fields,...(configurationReview?{configurationReview}:{})});commands.add(command);return command;
}
export async function automationCommandDigest(command,{current=()=>false}={}){if(!commands.has(command)||typeof current!=='function')bad();const check=()=>{if(current()!==true)throw Error('Automation write context changed.');};check();const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({domain:'ocs.automation-rule-write.v1',...command})));check();return[...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,'0')).join('');}
export function projectAutomationIntent(row,input,{fence=false}={}){const ref=automationWriteReference(input);if(!closed(row,['kind','targetId','version','state','recordId'])||['kind','targetId','version'].some(k=>row[k]!==ref[k])||!['unknown','legacy','committed','cancelled'].includes(row.state)||fence&&!['committed','cancelled'].includes(row.state)||(row.state==='committed'?!id(row.recordId)||ref.kind!=='create'&&row.recordId!==ref.targetId:row.recordId!==null))bad();return Object.freeze({...row});}
export function createStaffAutomationSdk({agencyId,read,write}={}){
  if(!id(agencyId)||typeof read!=='function')bad();const root='/v1/agency/automation-rules';
  const query=opts=>{const q=new URLSearchParams({limit:String(opts.limit)});if(opts.cursor)q.set('cursor',opts.cursor);return q;};
  return Object.freeze({
    async list(input={}){const opts=options(input,'status',v=>statuses.includes(v)),q=query(opts);if(opts.value!==null)q.set('status',opts.value);return page(await read(root+'?'+q),opts,row=>{const result=projectAutomationRule(row,agencyId);if(opts.value!==null&&result.status!==opts.value)bad();return result;},row=>row.id);},
    async get(ruleId){if(!id(ruleId))bad();return projectAutomationRule(await read(root+'/'+encodeURIComponent(ruleId)),agencyId,{ruleId});},
    async versions(ruleId,input={}){if(!id(ruleId)||!closed(input,[],['cursor','limit']))bad();const opts=options(input,'unused',()=>false),result=page(await read(root+'/'+encodeURIComponent(ruleId)+'/versions?'+query(opts)),opts,row=>projectAutomationRule(row,agencyId,{ruleId,history:true}),row=>row.version);if(result.items.some((row,i)=>i>0&&row.version>=result.items[i-1].version))bad();return result;},
    async previews(input={}){const opts=options(input,'ruleId',id),q=query(opts);if(opts.value!==null)q.set('ruleId',opts.value);return page(await read('/v1/agency/automation-preview-runs?'+q),opts,row=>projectAutomationPreview(row,opts.value),row=>row.id);},
    async execute(command){if(!commands.has(command)||command.agencyId!==agencyId||typeof write!=='function')bad();const path=command.kind==='create'?root:root+'/'+encodeURIComponent(command.targetId)+(command.kind==='rollback'?'/versions/'+command.sourceVersion+'/rollback':'');const row=projectAutomationRule(await write(path,{method:command.kind==='update'?'PATCH':'POST',headers:{'idempotency-key':command.key,...(command.kind==='create'?{}:{'if-match':'"'+command.version+'"'})},body:command.configurationReview?{...command.fields,configurationReview:command.configurationReview}:command.fields,entity:'automation-rule'}),agencyId,{ruleId:command.targetId});if(command.version!==null&&row.version<command.version)bad();return row;},
    async intent(input,mode='read'){const ref=automationWriteReference(input);if(!['read','fence'].includes(mode)||mode==='fence'&&typeof write!=='function')bad();const path='/v1/agency/automation-rule-write-intent',headers={'idempotency-key':ref.key},q=new URLSearchParams({kind:ref.kind});if(ref.kind!=='create'){q.set('targetId',ref.targetId);q.set('version',String(ref.version));}const row=mode==='read'?await read(path+'?'+q,headers):await write(path+'/cancel',{method:'POST',headers,body:{kind:ref.kind,targetId:ref.targetId,version:ref.version},entity:'automation-rule'});return projectAutomationIntent(row,ref,{fence:mode==='fence'});},
  });
}

export {snapshot as snapshotAutomationValue};
