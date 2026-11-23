import {clientAssetId,closedAssetObject as closed} from './staff-client-asset-sdk.js';
const cursor=value=>value===null||typeof value==='string'&&value.length>0&&value.length<=500;
const stamp=value=>typeof value==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,19)===value.slice(0,19);
function project(row,id=null){
 if(!closed(row,['id','displayName','status','version','updatedAt'])||!clientAssetId(row.id)||id!==null&&row.id!==id||typeof row.displayName!=='string'||!row.displayName.trim()||row.displayName.length>120||!['active','suspended','archived'].includes(row.status)||!Number.isSafeInteger(row.version)||row.version<1||row.version>2147483647||!stamp(row.updatedAt))throw Error('Invalid Mitigation partner record.');
 return Object.freeze({...row});
}
export function createStaffMitigationPartnerSdk({read,write}={}){
 if(typeof read!=='function')throw TypeError('A Mitigation partner reader is required.');
 return Object.freeze({async list(input={}){
  if(!closed(input,[],['q','status','cursor','limit']))throw TypeError('Invalid Mitigation partner query.');
  const {q='',status='all',cursor:after=null,limit=25}=input;
  if(typeof q!=='string'||q.length>100||!['all','active','suspended','archived'].includes(status)||!cursor(after)||!Number.isSafeInteger(limit)||limit<1||limit>100)throw TypeError('Invalid Mitigation partner query.');
  const query=new URLSearchParams({q:q.trim(),limit:String(limit),...(status==='all'?{}:{status}),...(after===null?{}:{cursor:after})});
  const page=await read('/v1/agency/mitigation-partners?'+query);
  if(!closed(page,['items','nextCursor'])||!Array.isArray(page.items)||page.items.length>limit||!cursor(page.nextCursor))throw Error('Invalid Mitigation partner page.');
  const items=page.items.map(row=>project(row));
  if(new Set(items.map(item=>item.id.toLowerCase())).size!==items.length)throw Error('Repeated Mitigation partner identity.');
  return Object.freeze({items:Object.freeze(items),nextCursor:page.nextCursor});
 },
 async read(id){if(!clientAssetId(id))throw TypeError('Invalid Partner identity.');return project(await read('/v1/agency/mitigation-partners/'+encodeURIComponent(id)),id);},
 async send(input){const c=prepareMitigationPartnerCommand(input);if(typeof write!=='function')throw TypeError('Partner writer is unavailable.');const row=await write('/v1/agency/mitigation-partners'+(c.kind==='update'?'/'+encodeURIComponent(c.targetId):''),{method:c.kind==='create'?'POST':'PATCH',headers:{'idempotency-key':c.key,...(c.kind==='update'?{'if-match':'"'+c.version+'"'}:{})},body:c.fields,entity:'mitigation-partner'});return project(row,c.targetId);},
 async intent(input,mode='read'){const c=mitigationPartnerWriteReference(input);if(!['read','fence'].includes(mode))throw TypeError('Invalid Partner recovery mode.');const body={kind:c.kind,...(c.kind==='update'?{targetId:c.targetId,version:c.version}:{})},headers={'idempotency-key':c.key};if(mode==='fence'&&typeof write!=='function')throw TypeError('Partner writer is unavailable.');const row=mode==='read'?await read('/v1/agency/mitigation-partners/write-intent?'+new URLSearchParams(body),headers):await write('/v1/agency/mitigation-partners/write-intent/cancel',{method:'POST',headers,body,entity:'mitigation-partner'});if(!closed(row,['kind','targetId','version','state','recordId'])||row.kind!==c.kind||row.targetId!==c.targetId||row.version!==c.version||!['unknown','legacy','committed','cancelled'].includes(row.state)||!(row.state==='committed'?clientAssetId(row.recordId)&&(c.kind==='create'||row.recordId===c.targetId):row.recordId===null))throw Error('Invalid Partner outcome.');return Object.freeze({...row});}
 });
}
export function mitigationPartnerWriteReference(input){if(!closed(input,['kind','targetId','version','key'])||!['create','update'].includes(input.kind)||!clientAssetId(input.key)||!(input.kind==='create'?input.targetId===null&&input.version===null:clientAssetId(input.targetId)&&Number.isSafeInteger(input.version)&&input.version>=1&&input.version<=2147483647))throw TypeError('Invalid Partner reference.');return Object.freeze({...input});}
export function mitigationPartnerFields(input,kind){if(!['create','update'].includes(kind)||!closed(input,['displayName',...(kind==='update'?['status']:[])])||typeof input.displayName!=='string'||!input.displayName.trim()||input.displayName.length>120||kind==='update'&&!['active','suspended','archived'].includes(input.status))throw TypeError('Invalid Partner fields.');return Object.freeze({displayName:input.displayName.trim(),...(kind==='update'?{status:input.status}:{})});}
export function prepareMitigationPartnerCommand(input){if(!closed(input,['kind','targetId','version','key','fields']))throw TypeError('Invalid Partner command.');return Object.freeze({...mitigationPartnerWriteReference({kind:input.kind,targetId:input.targetId,version:input.version,key:input.key}),fields:mitigationPartnerFields(input.fields,input.kind)});}
