import{policyholderScope}from'./staff-client-policyholder-sdk.js';
import{clientAssetId,clientAssetScope,closedAssetObject}from'./staff-client-asset-sdk.js';
const same=(a,b)=>Boolean(a&&b&&JSON.stringify(a)===JSON.stringify(b)),roles=['agency_admin','adjuster','assistant','accounting'];
export async function clientAssetDigest(entity,kind,clientId,targetId,version,body,propertyId=null){const bytes=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({entity,kind,clientId,targetId,version,body,...(propertyId?{propertyId}:{})})));return[...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('')}
function membershipPrefix(agencyId,membershipId){return `ocs.staff-client-asset.v1:${agencyId}:${membershipId}:`;}
export function hasPendingStaffClaim({agencyId,membershipId,role},current,storage=()=>globalThis.sessionStorage){
 try{
   if(!current()||![agencyId,membershipId].every(clientAssetId))return false;
   const store=storage(),prefix=membershipPrefix(agencyId,membershipId);
   for(let i=0;i<store.length;i++){
     const key=store.key(i);
     if(!key?.startsWith(prefix))continue;
     const clientId=key.slice(prefix.length);
     if(clientAssetId(clientId)&&createClientAssetJournal({agencyId,membershipId,role,clientId,current,storage}).read().marker?.entity==='claim')return true;
   }
 }catch{}
 return false;
}
export function createClientAssetJournal({agencyId,membershipId,clientId,role,current,storage=()=>globalThis.sessionStorage,now=Date.now}){
 const key=membershipPrefix(agencyId,membershipId)+clientId;
 function validate(marker){const entity=Object.getOwnPropertyDescriptor(marker??{},'entity')?.value,mortgage=entity==='mortgage',upload=entity==='policy_upload',draftWrite=entity==='policy_draft_write',draft=entity==='policy_draft'||draftWrite,task=['task','claim','policy_upload','policy_draft'].includes(entity),holder=entity==='policyholder';if(!closedAssetObject(marker,['v','clientId','entity','kind','targetId','expectedVersion','key','digest','role','createdAt',...(mortgage?['propertyId']:[]),...(upload?['policyId']:[]),...(draft?['documentId']:[])])||marker.v!==1||marker.clientId!==clientId||marker.role!==role||!clientAssetId(marker.key)||!/^[a-f0-9]{64}$/.test(marker.digest||'')||!Number.isSafeInteger(marker.createdAt)||marker.createdAt<1||marker.createdAt>now()+300000)throw Error('storage');if(draft&&!clientAssetId(marker.documentId))throw Error('storage');if(upload&&!(marker.policyId===null||clientAssetId(marker.policyId)))throw Error('storage');if(mortgage&&!clientAssetId(marker.propertyId))throw Error('storage');if(task&&(marker.kind!=='create'||marker.targetId!==null||marker.expectedVersion!==null))throw Error('storage');if(draftWrite){if(!['update','submit','review','apply'].includes(marker.kind)||!clientAssetId(marker.targetId)||!Number.isInteger(marker.expectedVersion)||marker.expectedVersion<1||marker.expectedVersion>2147483647)throw Error('storage');return Object.freeze(marker)}if(holder)policyholderScope(clientId,marker.kind,marker.targetId,marker.expectedVersion,marker.key);else clientAssetScope(clientId,mortgage||task?'property':marker.entity,marker.kind,marker.targetId,marker.expectedVersion,marker.key);return Object.freeze(marker)}
 function inspect(){if(!current())return{marker:null,error:null};try{if(![agencyId,membershipId,clientId].every(clientAssetId)||!roles.includes(role))throw Error();const store=storage();if(!store||!['getItem','setItem','removeItem'].every(k=>typeof store[k]==='function'))throw Error();const raw=store.getItem(key);if(raw!==null&&(typeof raw!=='string'||raw.length>1200))throw Error();const marker=raw===null?null:validate(JSON.parse(raw));if(!current()||storage()!==store)throw Error();return{marker,error:null,store}}catch{return{marker:null,error:'storage'}}}
 const verify=s=>{if(s.error||!s.store||!current()||storage()!==s.store)throw Error('storage')};
 return Object.freeze({read(){const{marker,error}=inspect();return{marker,error}},matches(marker){const s=inspect();return!s.error&&same(s.marker,marker)},retain(input){const s=inspect();verify(s);if(s.marker)throw Error('storage');const marker=validate({v:1,clientId,...input,role,createdAt:now()});s.store.setItem(key,JSON.stringify(marker));verify(s);if(!same(inspect().marker,marker))throw Error('storage');return marker},retire(marker){const s=inspect();verify(s);if(!same(s.marker,marker))throw Error('storage');s.store.removeItem(key);verify(s);if(s.store.getItem(key)!==null)throw Error('storage')}});
}
