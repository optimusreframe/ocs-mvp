import {logoRecord,logoScope} from './agency-logo-contract.js';
import {clientAssetId} from './staff-client-asset-sdk.js';
import {createAgencyLogoTransport} from './agency-logo-transport.js';
const fieldsAllowed=['displayName','legalName','contactEmail','contactPhone','city','website','licensedStates','brandColor'];
const invalid=()=>Object.assign(Error('The profile operation could not be verified.'),{code:'AGENCY_PROFILE_INVALID'});
export function agencyProfileReference(raw,scope){
 if(!logoRecord(raw,['agencyId','actorId','membershipId','key','version'])||!clientAssetId(raw.key)||raw.key!==raw.key.toLowerCase()||!Number.isSafeInteger(raw.version)||raw.version<1||raw.version>2147483647)throw invalid();
 const identity=logoScope({agencyId:raw.agencyId,actorId:raw.actorId,membershipId:raw.membershipId});if(Object.keys(identity).some(k=>raw[k]!==identity[k]))throw invalid();if(scope&&Object.keys(identity).some(k=>identity[k]!==scope[k]))throw invalid();return Object.freeze({...identity,key:raw.key,version:raw.version});
}
export function projectAgencyProfileOutcome(raw,ref){if(!logoRecord(raw,['version','state'])||raw.version!==ref.version||!['unknown','legacy','committed','cancelled'].includes(raw.state))throw invalid();return Object.freeze({version:raw.version,state:raw.state});}
function copyFields(raw){
 const keys=raw&&typeof raw==='object'?Object.keys(raw):[];if(!keys.length||!logoRecord(raw,keys)||keys.some(k=>!fieldsAllowed.includes(k)))throw invalid();const out={};
 for(const key of keys){const value=raw[key];if(value===null||typeof value==='string')out[key]=value;else if(key==='licensedStates'&&Array.isArray(value)&&Object.getPrototypeOf(value)===Array.prototype&&value.length<=25){const descriptors=Object.getOwnPropertyDescriptors(value);if(Reflect.ownKeys(value).length!==value.length+1||Array.from({length:value.length},(_,i)=>descriptors[i]).some(d=>!d||!Object.hasOwn(d,'value')||typeof d.value!=='string'))throw invalid();out[key]=Object.freeze(Array.from({length:value.length},(_,i)=>descriptors[i].value));}else throw invalid();}
 return Object.freeze(out);
}
export function createStaffAgencyProfileSdk({agencyId,actorId,membershipId,current,writable,fetchImpl,projectProfile,validateFields,timeoutMs=5000}={}){
 const identity=logoScope({agencyId,actorId,membershipId});if(typeof projectProfile!=='function'||typeof validateFields!=='function')throw TypeError('Canonical profile validators are required.');
 let prepared=new WeakMap();const transport=createAgencyLogoTransport({agencyId,current,writable,fetchImpl,timeoutMs,onRetired:()=>{prepared=new WeakMap();}});
 function ref(raw){transport.check();return agencyProfileReference(raw,identity);}
 async function resolve(reference,cancel){const r=ref(reference);const raw=await transport.request('/v1/agency/company-profile/write-intent'+(cancel?'/cancel':'?version='+r.version),{method:cancel?'POST':'GET',write:cancel,ref:{key:r.key,settingsVersion:r.version},...(cancel?{body:{version:r.version}}:{})});transport.check(cancel);return projectAgencyProfileOutcome(raw,r);}
 return Object.freeze({
  prepare(version,fields,key=globalThis.crypto.randomUUID()){transport.check(true);const reference=ref({...identity,key,version}),body=copyFields(fields);if(validateFields(body)!==true)throw invalid();const cap=Object.freeze({reference});prepared.set(cap,body);return cap;},
  async send(cap){transport.check(true);const body=prepared.get(cap);if(!body)throw invalid();const r=ref(cap.reference);prepared.delete(cap);const raw=await transport.request('/v1/agency/company-profile',{method:'PATCH',write:true,ref:{key:r.key,settingsVersion:r.version},body});transport.check(true);const profile=projectProfile(raw);if(profile.id!==identity.agencyId||profile.settingsVersion<r.version)throw invalid();transport.check(true);return{profile,outcome:Object.freeze({version:r.version,state:'committed'})};},
  lookup:reference=>resolve(reference,false),cancel:reference=>resolve(reference,true),dispose:()=>transport.dispose()
 });
}
