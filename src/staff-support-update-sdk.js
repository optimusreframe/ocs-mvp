import{closedAssetObject,clientAssetId}from'./staff-client-asset-sdk.js';
import{createStaffSupportSdk,projectStaffSupportTicket}from'./staff-support-sdk.js';
import{supportUpdateWriteIdentity}from'../packages/ocs-domain/src/support-update-write-identity.js';
const invalid=()=>{throw Object.assign(Error('The Support update request or response could not be verified.'),{code:'STAFF_SUPPORT_UPDATE_INVALID'})};
const exact=(v,required,optional=[])=>{if(!closedAssetObject(v,required,optional)||Reflect.ownKeys(v).some(k=>!Object.getOwnPropertyDescriptor(v,k).enumerable))invalid();return v};
const id=v=>{if(!clientAssetId(v))invalid();return v.toLowerCase()},nonce=v=>{if(!clientAssetId(v))invalid();return v};
function reference(ticketId,input){try{return supportUpdateWriteIdentity(ticketId,input)}catch{invalid()}}
export function prepareStaffSupportUpdate(ticketId,version,fields){
 exact(fields,[],['claimId','subject','description','status','priority','ownerMembershipId']);if(!Object.keys(fields).length)invalid();const out={};
 for(const [key,value]of Object.entries(fields)){
  if(['claimId','ownerMembershipId'].includes(key))out[key]=value===null?null:id(value);
  else if(key==='subject'){if(typeof value!=='string'||!value.trim()||value.length>160)invalid();out[key]=value.trim()}
  else if(key==='description'){if(typeof value!=='string'||value.length>4000)invalid();out[key]=value}
  else if(key==='status'){if(!['open','waiting_agency','waiting_customer','resolved','closed'].includes(value))invalid();out[key]=value}
  else if(key==='priority'){if(!['low','normal','high','urgent'].includes(value))invalid();out[key]=value}
 }
 return Object.freeze({ref:reference(ticketId,{version,assign:Object.hasOwn(out,'ownerMembershipId')}),fields:Object.freeze(out)});
}
function outcome(raw,ref){exact(raw,['ticketId','version','assign','state','recordId']);if(id(raw.ticketId)!==ref.ticketId||raw.version!==ref.version||raw.assign!==ref.assign||!['unknown','committed','cancelled'].includes(raw.state)||raw.state==='committed'&&id(raw.recordId)!==ref.ticketId||raw.state!=='committed'&&raw.recordId!==null)invalid();return Object.freeze({...ref,state:raw.state,recordId:raw.state==='committed'?ref.ticketId:null})}
export function createStaffSupportUpdateSdk({agencyId,current,fetchImpl=globalThis.fetch}={}){
 agencyId=id(agencyId);if(typeof current!=='function'||typeof fetchImpl!=='function')throw TypeError('A verified Support update context and transport are required.');
 const check=()=>{if(current()!==true)throw Object.assign(Error('The Support update workspace changed.'),{status:409,code:'STAFF_SUPPORT_UPDATE_CONTEXT_CHANGED'})};
 const failure=status=>Object.assign(Error('The Support update request could not be confirmed.'),Number.isInteger(status)&&status>=400&&status<=599?{status}:{code:'STAFF_SUPPORT_UPDATE_UNCONFIRMED'});
 async function request(path,{method='GET',key,body,version}={}){
  check();const headers={accept:'application/json','x-ocs-agency-id':agencyId};if(key!==undefined)headers['idempotency-key']=nonce(key);if(version!==undefined)headers['if-match']='"'+version+'"';const options={method,credentials:'same-origin',cache:'no-store',redirect:'error',headers};if(body!==undefined){headers['content-type']='application/json';options.body=JSON.stringify(body)}let r;try{r=await fetchImpl(path,options)}catch{check();throw failure()}check();if(r.status!==200){if(!Number.isInteger(r.status)||r.status<400||r.status>599)invalid();throw failure(r.status)}let raw;try{raw=await r.json()}catch{check();invalid()}check();return{raw,etag:r.headers.get('etag')};
 }
 const reader=createStaffSupportSdk({agencyId,current,fetchImpl});
 return Object.freeze({
  async update(ticketId,version,fields,key){const prepared=prepareStaffSupportUpdate(ticketId,version,fields),{raw,etag}=await request('/v1/support-tickets/'+prepared.ref.ticketId,{method:'PATCH',body:prepared.fields,version,key:nonce(key)}),record=projectStaffSupportTicket(raw,prepared.ref.ticketId);if(etag!=='"'+record.version+'"'||record.version<=version)invalid();return record},
  async currentRecord(ticketId){check();try{const value=await reader.read(id(ticketId));check();return value}catch(e){check();if(e?.code==='STAFF_SUPPORT_RESPONSE_INVALID')invalid();throw failure(e?.status)}},
  async readIntent(ticketId,input,key){const ref=reference(ticketId,input),{raw}=await request('/v1/support-tickets/'+ref.ticketId+'/update-write-intent?'+new URLSearchParams({version:String(ref.version),assign:String(ref.assign)}),{key:nonce(key)});return outcome(raw,ref)},
  async cancelIntent(ticketId,input,key){const ref=reference(ticketId,input),{raw}=await request('/v1/support-tickets/'+ref.ticketId+'/update-write-intent/cancel',{method:'POST',key:nonce(key),body:{version:ref.version,assign:ref.assign}});return outcome(raw,ref)},
  async owners(ticketId,version,input={}){const ref=reference(ticketId,{version,assign:false});exact(input,[],['cursor','limit']);const{cursor=null,limit=25}=input;if(!Number.isSafeInteger(limit)||limit<1||limit>100||cursor!==null&&(typeof cursor!=='string'||!cursor||cursor.length>500))invalid();const q=new URLSearchParams({limit:String(limit)});if(cursor!==null)q.set('cursor',cursor);const{raw}=await request('/v1/support-tickets/'+ref.ticketId+'/owners?'+q);exact(raw,['ticketId','version','items','nextCursor']);if(id(raw.ticketId)!==ref.ticketId||raw.version!==ref.version||!Array.isArray(raw.items)||raw.items.length>limit||Reflect.ownKeys(raw.items).length!==raw.items.length+1||raw.nextCursor!==null&&(typeof raw.nextCursor!=='string'||!raw.nextCursor||raw.nextCursor.length>500||raw.nextCursor===cursor))invalid();const seen=new Set(),items=[];for(let i=0;i<raw.items.length;i++){const d=Object.getOwnPropertyDescriptor(raw.items,String(i));if(!d||!Object.hasOwn(d,'value')||!d.enumerable)invalid();const v=exact(d.value,['membershipId','displayLabel']),membershipId=id(v.membershipId);if(seen.has(membershipId)||v.displayLabel!==null&&(typeof v.displayLabel!=='string'||!v.displayLabel.trim()||v.displayLabel.length>120))invalid();seen.add(membershipId);items.push(Object.freeze({membershipId,displayLabel:v.displayLabel}))}return Object.freeze({ticketId:ref.ticketId,version:ref.version,items:Object.freeze(items),nextCursor:raw.nextCursor})}
 });
}
