import {closedAssetObject,clientAssetId} from './staff-client-asset-sdk.js';
import {prepareReportFilters} from './staff-reports-sdk.js';
const invalid=()=>{throw Object.assign(Error('The private export response could not be verified.'),{code:'STAFF_EXPORT_RESPONSE_INVALID'})};
function exact(v,keys,optional=[]){if(!closedAssetObject(v,keys,optional)||Reflect.ownKeys(v).some(k=>!Object.getOwnPropertyDescriptor(v,k).enumerable))invalid();return v}
function id(v){if(!clientAssetId(v))invalid();return v.toLowerCase()}
function time(v){if(typeof v!=='string'||!/^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(v)||!Number.isFinite(Date.parse(v)))invalid();const normalized=v.replace(/(?:\.(\d+))?Z$/,(_,d)=>'.'+(d??'').padEnd(6,'0')+'Z');if(new Date(v).toISOString()!==normalized.slice(0,23)+'Z')invalid();return v}
const integer=(v,max,min=0)=>{if(!Number.isSafeInteger(v)||v<min||v>max)invalid();return v};
const path=id=>'/v1/exports/'+id+'/content';
const sameId=(v,expected)=>{const value=id(v);if(expected!==null&&value!==expected)invalid();return value};
function filters(raw,expected=null){exact(raw,['fromDate','toDate','assigneeMembershipId','lossType','region']);if(Object.values(raw).some(v=>v===undefined))invalid();let value;try{value=prepareReportFilters(raw)}catch{invalid()}if(expected&&Object.keys(value).some(k=>value[k]!==expected[k]))invalid();return value}
function artifact(raw,expected=null,created=false){
 exact(raw,['id','status','rowCount','byteSize','expiresAt','downloadUrl',...(created?['appliedFilters','externalServices']:['createdAt'])]);const valueId=sameId(raw.id,expected);
 if(!(created?raw.status==='ready':['ready','revoked','expired'].includes(raw.status))||raw.downloadUrl!==(raw.status==='ready'?path(valueId):null)||created&&raw.externalServices!==false)invalid();
 const value={id:valueId,status:raw.status,rowCount:integer(raw.rowCount,1000,1),byteSize:integer(raw.byteSize,1048576,1),expiresAt:time(raw.expiresAt),downloadUrl:raw.downloadUrl};
 if(created){value.appliedFilters=filters(raw.appliedFilters);value.externalServices=false}else{value.createdAt=time(raw.createdAt);if(Date.parse(value.expiresAt)<Date.parse(value.createdAt))invalid()}
 return Object.freeze(value);
}
const jobStatuses=['queued','processing','ready','failed','cancelled'];
const failureCodes=['storage_unavailable','worker_interrupted','permission_changed','source_changed','limit_exceeded','no_rows','cancelled'];
function job(raw,expected=null,expectedFilters=null){
 const keys=['id','filters','status','attempts','availableAt','failureCode','exportId','createdAt','updatedAt','externalServices'];exact(raw,keys);
 if(!jobStatuses.includes(raw.status)||raw.externalServices!==false||raw.failureCode!==null&&!failureCodes.includes(raw.failureCode)||raw.exportId!==null&&raw.status!=='ready')invalid();
 const value={id:sameId(raw.id,expected),filters:filters(raw.filters,expectedFilters),status:raw.status,attempts:integer(raw.attempts,10),availableAt:time(raw.availableAt),failureCode:raw.failureCode,exportId:raw.exportId===null?null:id(raw.exportId),createdAt:time(raw.createdAt),updatedAt:time(raw.updatedAt),externalServices:false};if(Date.parse(value.updatedAt)<Date.parse(value.createdAt))invalid();return Object.freeze(value);
}
function page(raw,q,project){
 exact(raw,['items','nextCursor','externalServices']);if(raw.externalServices!==false||raw.nextCursor!==null&&(typeof raw.nextCursor!=='string'||!raw.nextCursor||raw.nextCursor.length>500||raw.nextCursor===q.cursor)||!Array.isArray(raw.items)||raw.items.length>q.limit||Reflect.ownKeys(raw.items).length!==raw.items.length+1)invalid();
 const seen=new Set(),items=[];for(let i=0;i<raw.items.length;i++){const descriptor=Object.getOwnPropertyDescriptor(raw.items,String(i));if(!descriptor||!Object.hasOwn(descriptor,'value')||!descriptor.enumerable)invalid();const value=project(descriptor.value);if(seen.has(value.id))invalid();seen.add(value.id);items.push(value)}return Object.freeze({items:Object.freeze(items),nextCursor:raw.nextCursor,externalServices:false});
}
function query(input,withStatus=false){
 exact(input,[],['cursor','limit',...(withStatus?['status']:[])]);const {cursor=null,limit=50,status=null}=input;
 if(cursor!==null&&(typeof cursor!=='string'||!cursor||cursor.length>500)||!Number.isSafeInteger(limit)||limit<1||limit>100||withStatus&&status!==null&&!jobStatuses.includes(status))invalid();
 const q=new URLSearchParams({limit:String(limit)});if(cursor!==null)q.set('cursor',cursor);if(withStatus&&status!==null)q.set('status',status);return {cursor,limit,status,q};
}
export function createStaffClaimExportsSdk({agencyId,fetchImpl=globalThis.fetch,current}={}){
 if(!clientAssetId(agencyId)||typeof fetchImpl!=='function'||typeof current!=='function')throw TypeError('A verified agency, transport and current-context guard are required.');agencyId=agencyId.toLowerCase();
 const check=()=>{if(!current())throw Object.assign(Error('The private export context changed.'),{status:409,code:'STAFF_EXPORT_CONTEXT_CHANGED'})};
 async function request(url,{method='GET',body,key,status=200,binary=false}={}){
  check();const response=await fetchImpl(url,{method,credentials:'same-origin',cache:'no-store',redirect:'error',headers:{accept:binary?'text/csv':'application/json','x-ocs-agency-id':agencyId,...(body===undefined?{}:{'content-type':'application/json'}),...(key?{'idempotency-key':key}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});check();
  if(response.status!==status){if(!Number.isInteger(response.status)||response.status<400||response.status>599)invalid();throw Object.assign(Error('The private export request failed.'),{status:response.status})}
  if(binary)return response;const raw=await response.json();check();return raw;
 }
 const key=v=>{if(!clientAssetId(v))throw TypeError('An explicit stable command UUID is required.');return v.toLowerCase()};
 const commandBody=input=>Object.freeze(Object.fromEntries(Object.entries(prepareReportFilters(input)).filter(([,v])=>v!==null)));
 return Object.freeze({
  async list(input={}){const q=query(input);return page(await request('/v1/exports?'+q.q),q,v=>artifact(v))},
  async jobs(input={}){const q=query(input,true);return page(await request('/v1/exports/claims/jobs?'+q.q),q,v=>{const value=job(v);if(q.status!==null&&value.status!==q.status)invalid();return value})},
  async job(jobId){const expected=id(jobId);return job(await request('/v1/exports/claims/jobs/'+expected),expected)},
  async create(input,nonce){const expected=prepareReportFilters(input),body=commandBody(expected),raw=await request('/v1/exports/claims',{method:'POST',body,key:key(nonce),status:201}),value=artifact(raw,null,true);filters(raw.appliedFilters,expected);return value},
  async queue(input,nonce){const expected=prepareReportFilters(input),body=commandBody(expected);return job(await request('/v1/exports/claims/jobs',{method:'POST',body,key:key(nonce),status:202}),null,expected)},
  async cancel(jobId,nonce){const expected=id(jobId),value=job(await request('/v1/exports/claims/jobs/'+expected+'/cancel',{method:'POST',body:{},key:key(nonce)}),expected);if(value.status!=='cancelled')invalid();return value},
  async revoke(exportId,nonce){const expected=id(exportId),raw=await request('/v1/exports/'+expected,{method:'DELETE',key:key(nonce)});exact(raw,['id','status','externalServices']);if(!['revoked','expired'].includes(raw.status)||raw.externalServices!==false)invalid();return Object.freeze({id:sameId(raw.id,expected),status:raw.status,externalServices:false})},
  async download(metadata){
   const item=Object.hasOwn(metadata??{},'appliedFilters')?artifact(metadata,null,true):artifact(metadata);if(item.status!=='ready'||Date.parse(item.expiresAt)<=Date.now())invalid();
   const response=await request(path(item.id),{binary:true});if(!/^text\/csv;\s*charset=utf-8$/i.test(response.headers.get('content-type')??'')||response.headers.get('content-disposition')!==`attachment; filename="ocs-claims-${item.id}.csv"`)invalid();
   let bytes;if(response.body?.getReader){const reader=response.body.getReader(),chunks=[];let length=0;try{while(true){check();const part=await reader.read();check();if(part.done)break;if(!(part.value instanceof Uint8Array))invalid();length+=part.value.byteLength;if(length>item.byteSize)invalid();chunks.push(part.value)}bytes=new Uint8Array(length);let at=0;for(const part of chunks){bytes.set(part,at);at+=part.byteLength}}catch(error){await reader.cancel().catch(()=>{});throw error}finally{reader.releaseLock()}}
   else invalid();
   check();if(bytes.byteLength!==item.byteSize)invalid();return Object.freeze({id:item.id,fileName:`ocs-claims-${item.id}.csv`,mediaType:'text/csv;charset=utf-8',bytes});
  },
 });
}
