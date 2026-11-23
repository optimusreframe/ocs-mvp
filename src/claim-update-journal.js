import {calendarCivilDate} from './calendar-date-range.js';
import {claimUpdateWriteIdentity} from '../packages/ocs-domain/src/claim-update-write-identity.js';
import {closedAssetObject as closed,clientAssetId as uuid} from './staff-client-asset-sdk.js';
import {createClaimWriteLease} from './claim-write-lease.js';

const roles=['agency_admin','adjuster','assistant','accounting'];
const identityKeys=['claimId','clientId','version'];
const inputKeys=['key',...identityKeys,'digest'];
const markerKeys=['v',...inputKeys,'role','createdAt'];
const failure=()=>Object.assign(Error('The pending Claim update could not be verified.'),{code:'CLAIM_UPDATE_STORAGE_UNAVAILABLE',status:409});
const ref=m=>claimUpdateWriteIdentity(m.claimId,{clientId:m.clientId,version:m.version});
function valid(m,now){
 if(!closed(m,markerKeys)||m.v!==1||!uuid(m.key)||!roles.includes(m.role)||typeof m.digest!=='string'||!/^[a-f0-9]{64}$/.test(m.digest)||!Number.isSafeInteger(m.createdAt)||m.createdAt<=0||m.createdAt>now()+300000)return false;
 try{return Object.entries(ref(m)).every(([k,v])=>m[k]===v)}catch{return false}
}

// A separate opaque metadata slot in the same agency/operator context.
// Original fields remain in the frozen review in RAM, never in storage.
export function createClaimUpdateJournal({getContext,getStorage=()=>globalThis.sessionStorage,current=()=>true,now=Date.now}={}){
 if([getContext,getStorage,current,now].some(fn=>typeof fn!=='function'))throw TypeError('A Claim update context is required.');
 function scope(){try{
  const auth=getContext(),a=auth?.selectedAgency,storage=getStorage();
  if(!current()||auth?.mode!=='workspace-unavailable'||!uuid(a?.agencyId)||!uuid(a?.membershipId)||!roles.includes(a.role)||!storage||!['getItem','setItem','removeItem'].every(k=>typeof storage[k]==='function'))throw failure();
  const identity={agencyId:a.agencyId,membershipId:a.membershipId,role:a.role};
  const active=()=>current()&&getContext()===auth&&auth.mode==='workspace-unavailable'&&auth.selectedAgency===a&&Object.entries(identity).every(([k,v])=>a[k]===v)&&getStorage()===storage;
  if(!active())throw failure();
  return{error:null,storage,storageKey:'ocs.claim-update.v1:'+a.agencyId.toLowerCase()+':'+a.membershipId.toLowerCase(),current:active,role:a.role};
 }catch{return{error:'CLAIM_UPDATE_STORAGE_UNAVAILABLE'}}}
 function read(){try{const s=scope();if(s.error)throw failure();const raw=s.storage.getItem(s.storageKey);let marker=null;
  if(raw!==null){if(typeof raw!=='string'||raw.length>1536)throw failure();marker=JSON.parse(raw);if(!valid(marker,now)||marker.role!==s.role)throw failure();marker=Object.freeze(marker)}
  if(!s.current())throw failure();return{...s,marker};
 }catch{return{marker:null,error:'CLAIM_UPDATE_STORAGE_UNAVAILABLE'}}}
 function matches(marker){const s=read();return!s.error&&Boolean(s.marker)&&valid(marker,now)&&markerKeys.every(k=>s.marker[k]===marker[k])}
 function retain(input){if(!closed(input,inputKeys))throw failure();const s=read();if(s.error)throw failure();const marker={v:1,...input,...ref(input),role:s.role,createdAt:now()};
  if(!valid(marker,now))throw failure();if(s.marker){if(inputKeys.every(k=>s.marker[k]===marker[k]))return s.marker;throw failure()}
  try{if(!s.current())throw failure();s.storage.setItem(s.storageKey,JSON.stringify(marker));if(!s.current()||!matches(marker))throw failure();return Object.freeze(marker)}catch{throw failure()}}
 function retire(marker){const s=read();if(s.error||!matches(marker))throw failure();try{if(!s.current())throw failure();s.storage.removeItem(s.storageKey);if(!s.current()||s.storage.getItem(s.storageKey)!==null||!s.current())throw failure()}catch{throw failure()}}
 return Object.freeze({scope,read,matches,retain,retire,pending:()=>{const s=read();return Boolean(s.error||s.marker)}});
}
export const createClaimUpdateLease=createClaimWriteLease;

export function prepareClaimUpdate(input){
 if(!closed(input,[...identityKeys,'fields']))throw TypeError('A fixed Claim metadata review is required.');
 const identity=ref(input),fields=input.fields;
 if(!closed(fields,['lossType','lossDate','region'])||!['water','mold','wind','hurricane','fire','other'].includes(fields.lossType)||typeof fields.region!=='string'||!/^[A-Z]{2}$/.test(fields.region))throw TypeError('A fixed Claim metadata review is required.');
 calendarCivilDate(fields.lossDate);
 return Object.freeze({...identity,fields:Object.freeze({lossType:fields.lossType,lossDate:fields.lossDate,region:fields.region})});
}
export async function claimUpdateDigest(command,current=()=>true){
 const c=prepareClaimUpdate(command),check=()=>{if(!current())throw failure()};check();
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({domain:'ocs.claim-update.v1',...c})));check();
 return[...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('');
}
