import{closedAssetObject,clientAssetId}from'./staff-client-asset-sdk.js';
import{projectStaffSupportTicket}from'./staff-support-sdk.js';
const invalid=()=>{throw Object.assign(Error('The support creation request or response could not be verified.'),{code:'STAFF_SUPPORT_CREATE_INVALID'})};
function exact(v,required,optional=[]){if(!closedAssetObject(v,required,optional)||Reflect.ownKeys(v).some(k=>!Object.getOwnPropertyDescriptor(v,k).enumerable))invalid();return v}
const id=v=>{if(!clientAssetId(v))invalid();return v.toLowerCase()},nonce=v=>{if(!clientAssetId(v))invalid();return v};
export function prepareStaffSupportCreation(fields){
 exact(fields,['subject'],['claimId','description','status','priority','ownerMembershipId']);
 if(typeof fields.subject!=='string'||!fields.subject.trim()||fields.subject.length>160||Object.hasOwn(fields,'description')&&(typeof fields.description!=='string'||fields.description.length>4000))invalid();
 const value={claimId:Object.hasOwn(fields,'claimId')&&fields.claimId!==null?id(fields.claimId):null,subject:fields.subject.trim(),description:Object.hasOwn(fields,'description')?fields.description:'',status:Object.hasOwn(fields,'status')?fields.status:'open',priority:Object.hasOwn(fields,'priority')?fields.priority:'normal'};
 if(!['open','waiting_agency','waiting_customer'].includes(value.status)||!['low','normal','high','urgent'].includes(value.priority))invalid();
 // Explicit null has the existing server meaning "current member", and still
 // requires assignment authority. It never means an unassigned creation.
 if(Object.hasOwn(fields,'ownerMembershipId'))value.ownerMembershipId=fields.ownerMembershipId===null?null:id(fields.ownerMembershipId);
 return Object.freeze(value);
}
function outcome(raw,claimId){exact(raw,['claimId','state','ticketId']);const ref=raw.claimId===null?null:id(raw.claimId);if(ref!==claimId||!['unknown','created','cancelled'].includes(raw.state))invalid();const ticketId=raw.state==='created'?id(raw.ticketId):raw.ticketId;if(raw.state!=='created'&&ticketId!==null)invalid();return Object.freeze({claimId:ref,state:raw.state,ticketId})}
export function createStaffSupportCreationSdk({agencyId,current,fetchImpl=globalThis.fetch}={}){
 agencyId=id(agencyId);if(typeof current!=='function'||typeof fetchImpl!=='function')throw TypeError('A verified support creation context and transport are required.');
 const check=()=>{if(!current())throw Object.assign(Error('The support creation workspace changed.'),{status:409,code:'STAFF_SUPPORT_CREATE_CONTEXT_CHANGED'})};
 async function request(path,key,{body,success=200}={}){check();const headers={accept:'application/json','x-ocs-agency-id':agencyId,'idempotency-key':nonce(key)},options={method:body===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers};if(body!==undefined){headers['content-type']='application/json';options.body=JSON.stringify(body)}let response;try{response=await fetchImpl(path,options)}catch{check();throw Object.assign(Error('The support creation request could not be confirmed.'),{code:'STAFF_SUPPORT_CREATE_UNCONFIRMED'})}check();if(response.status!==success){if(!Number.isInteger(response.status)||response.status<400||response.status>599)invalid();throw Object.assign(Error('The support creation request could not be confirmed.'),{status:response.status})}let raw;try{raw=await response.json()}catch{check();invalid()}check();return raw;}
 return Object.freeze({async create(fields,key){const body=prepareStaffSupportCreation(fields),raw=await request('/v1/support-tickets',key,{body,success:201}),value=projectStaffSupportTicket(raw);if(value.claimId!==body.claimId)invalid();return value},async readIntent(claimId,key){const ref=claimId===null?null:id(claimId);return outcome(await request('/v1/support-tickets/creation-intent'+(ref?'?'+new URLSearchParams({claimId:ref}):''),key),ref)},async cancelIntent(claimId,key){const ref=claimId===null?null:id(claimId);return outcome(await request('/v1/support-tickets/creation-intent/cancel',key,{body:{claimId:ref}}),ref)}});
}
