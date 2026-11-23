import {closedAssetObject,clientAssetId as id} from './staff-client-asset-sdk.js';

const kinds=['create','submit','decide','cancel'],statuses=['draft','pending','applied','rejected','cancelled'];
const commands=new WeakSet();
const bad=()=>{throw new TypeError('Invalid custom-field backfill data.');};
const closed=(v,required,optional=[])=>closedAssetObject(v,required,optional)&&Reflect.ownKeys(v).every(k=>Object.getOwnPropertyDescriptor(v,k).enumerable);
const version=v=>Number.isSafeInteger(v)&&v>=1&&v<=2147483647;
const key=v=>typeof v==='string'&&v.length>=16&&v.length<=128&&!/[\u0000-\u001f\u007f]/.test(v);
const primitive=v=>typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1e12||typeof v==='string'&&v.length>0&&v.length<=2000;
function array(v,max){
  if(!Array.isArray(v)||Object.getPrototypeOf(v)!==Array.prototype||v.length>max||Reflect.ownKeys(v).length!==v.length+1)bad();
  return Array.from({length:v.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(v,String(i));if(!d||!Object.hasOwn(d,'value')||!d.enumerable)bad();return d.value;});
}
function instant(v){
  if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(v)||!Number.isFinite(Date.parse(v)))return false;
  return new Date(v.slice(0,10)+'T00:00:00Z').toISOString().slice(0,10)===v.slice(0,10);
}
export function backfillWriteReference(v){
  if(!closed(v,['kind','targetId','version','key'])||!kinds.includes(v.kind)||!key(v.key)||(v.kind==='create'?v.targetId!==null||v.version!==null:!id(v.targetId)||!version(v.version)))bad();
  return Object.freeze({kind:v.kind,targetId:v.targetId,version:v.version,key:v.key});
}
export function prepareBackfillCommand(input){
  if(!closed(input,['kind','targetId','version','key','fieldId','body']))bad();
  const ref=backfillWriteReference({kind:input.kind,targetId:input.targetId,version:input.version,key:input.key});let body;
  if(ref.kind==='create'){
    if(!id(input.fieldId)||!closed(input.body,['fieldVersion','items'],['makeRequired'])||!version(input.body.fieldVersion)||Object.hasOwn(input.body,'makeRequired')&&typeof input.body.makeRequired!=='boolean')bad();
    const items=array(input.body.items,1000).map(item=>{if(!closed(item,['recordId','value'])||!id(item.recordId)||!primitive(item.value))bad();return Object.freeze({recordId:item.recordId,value:item.value});});
    if(!items.length||new Set(items.map(item=>item.recordId.toLowerCase())).size!==items.length)bad();
    body=Object.freeze({fieldVersion:input.body.fieldVersion,makeRequired:input.body.makeRequired??false,items:Object.freeze(items)});
  }else{
    if(input.fieldId!==null||!closed(input.body,ref.kind==='decide'?['decision']:[])||ref.kind==='decide'&&!['approve','reject'].includes(input.body.decision))bad();
    body=Object.freeze(ref.kind==='decide'?{decision:input.body.decision}:{});
  }
  const command=Object.freeze({...ref,fieldId:input.fieldId,body});commands.add(command);return command;
}
export async function backfillCommandDigest(command,{current=()=>false}={}){
  if(!commands.has(command)||typeof current!=='function')bad();
  const check=()=>{if(current()!==true)throw Error('Backfill command context changed.');};check();
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({domain:'ocs.custom-field-backfill-write.v1',...command})));check();
  return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
export function projectBackfill(row,{targetId=null,fieldId=null,minVersion=1,items='detail'}={}){
  const keys=['id','customFieldId','entityType','fieldVersion','setRequired','items','itemCount','status','version','createdBy','decidedBy','createdAt','updatedAt','decidedAt'];
  if(!['detail','summary'].includes(items)||!closed(row,keys)||!id(row.id)||targetId!==null&&row.id!==targetId||!id(row.customFieldId)||fieldId!==null&&row.customFieldId!==fieldId||!['client','claim'].includes(row.entityType)||!version(row.fieldVersion)||typeof row.setRequired!=='boolean'||!version(row.version)||row.version<minVersion||!statuses.includes(row.status)||!id(row.createdBy)||!Number.isInteger(row.itemCount)||row.itemCount<1||row.itemCount>1000||!instant(row.createdAt)||!instant(row.updatedAt))bad();
  const decided=['applied','rejected'].includes(row.status);
  if(decided?(!id(row.decidedBy)||row.decidedBy===row.createdBy||!instant(row.decidedAt)):row.decidedBy!==null||row.decidedAt!==null)bad();
  const staged=array(row.items,1000).map(item=>{
    if(!closed(item,['recordId','expectedVersion','value'])||!id(item.recordId)||!version(item.expectedVersion)||!primitive(item.value))bad();
    return Object.freeze({recordId:item.recordId,expectedVersion:item.expectedVersion,value:item.value});
  });
  if(new Set(staged.map(x=>x.recordId.toLowerCase())).size!==staged.length||(items==='summary'||!['draft','pending'].includes(row.status)?staged.length!==0:staged.length!==row.itemCount))bad();
  return Object.freeze({...row,items:Object.freeze(staged)});
}
export function projectBackfillIntent(row,input,{fence=false}={}){
  const ref=backfillWriteReference(input);
  if(!closed(row,['kind','targetId','version','state','recordId'])||['kind','targetId','version'].some(k=>row[k]!==ref[k])||!['unknown','legacy','committed','cancelled'].includes(row.state)||fence&&!['committed','cancelled'].includes(row.state)||(row.state==='committed'?!id(row.recordId)||ref.kind!=='create'&&row.recordId!==ref.targetId:row.recordId!==null))bad();
  return Object.freeze({...row});
}
export function createStaffCustomFieldBackfillSdk({read,write}){
  if(typeof read!=='function'||typeof write!=='function')bad();
  const root='/v1/agency/custom-field-backfills',intent='/v1/agency/custom-field-backfill-write-intent';
  return Object.freeze({
    async list(options={}){
      if(!closed(options,[],['status','cursor','limit']))bad();
      const {status='all',cursor=null,limit=50}=options;
      if(status!=='all'&&!statuses.includes(status)||cursor!==null&&(typeof cursor!=='string'||!cursor.length||cursor.length>500)||!Number.isInteger(limit)||limit<1||limit>100)bad();
      const query=new URLSearchParams({limit:String(limit)});if(status!=='all')query.set('status',status);if(cursor!==null)query.set('cursor',cursor);
      const page=await read(root+'?'+query);
      if(!closed(page,['items','nextCursor'])||page.nextCursor!==null&&(typeof page.nextCursor!=='string'||!page.nextCursor.length||page.nextCursor.length>500||page.nextCursor===cursor))bad();
      const rows=array(page.items,limit).map(row=>projectBackfill(row,{items:'summary'}));
      if(new Set(rows.map(row=>row.id.toLowerCase())).size!==rows.length||status!=='all'&&rows.some(row=>row.status!==status)||page.nextCursor!==null&&!rows.length)bad();
      return Object.freeze({items:Object.freeze(rows),nextCursor:page.nextCursor});
    },
    async get(targetId){if(!id(targetId))bad();return projectBackfill(await read(root+'/'+encodeURIComponent(targetId)),{targetId});},
    async execute(command){
      if(!commands.has(command))bad();
      const path=command.kind==='create'?'/v1/agency/custom-fields/'+encodeURIComponent(command.fieldId)+'/backfills':root+'/'+encodeURIComponent(command.targetId)+'/'+(command.kind==='decide'?'decision':command.kind);
      const row=await write(path,{method:'POST',headers:{'idempotency-key':command.key,...(command.kind==='create'?{}:{'if-match':'"'+command.version+'"'})},body:command.body,entity:'custom-field-backfill'});
      return projectBackfill(row,{targetId:command.targetId,fieldId:command.fieldId,minVersion:command.version??1,items:command.kind==='create'?'summary':'detail'});
    },
    async intent(input,mode='read'){
      const ref=backfillWriteReference(input);if(!['read','fence'].includes(mode))bad();
      const body={kind:ref.kind,targetId:ref.targetId,version:ref.version},headers={'idempotency-key':ref.key},query=new URLSearchParams({kind:ref.kind});
      if(ref.kind!=='create'){query.set('targetId',ref.targetId);query.set('version',String(ref.version));}
      const row=mode==='read'?await read(intent+'?'+query,headers):await write(intent+'/cancel',{method:'POST',headers,body,entity:'custom-field-backfill'});
      return projectBackfillIntent(row,ref,{fence:mode==='fence'});
    },
  });
}
