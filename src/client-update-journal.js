import {clientUpdateIdentity,closedClientUpdateObject as closed} from './client-update-intent-sdk.js';
// Reuse the existing storage-keyed RAM lease, without adding a second registry.
import {createTaskWriteLease} from './task-write-lease.js';
export function createClientUpdateLease(journal){const lease=createTaskWriteLease(journal);return Object.freeze({...lease,acquire(current){const scope=journal.scope();return !scope.error&&typeof current==='function'&&lease.acquire(()=>scope.current()&&current())}})}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,roles=['agency_admin','adjuster','assistant','accounting'];
const keys=['v','key','clientId','version','digest','role','createdAt'],inputKeys=['key','clientId','version','digest'];
const failure=()=>Object.assign(Error('The pending Client update could not be verified.'),{code:'CLIENT_UPDATE_STORAGE_UNAVAILABLE'});
function valid(marker,now){if(!closed(marker,keys)||marker.v!==1||typeof marker.key!=='string'||!uuid.test(marker.key)||!roles.includes(marker.role)||typeof marker.digest!=='string'||!/^[a-f0-9]{64}$/.test(marker.digest)||!Number.isSafeInteger(marker.createdAt)||marker.createdAt<1||marker.createdAt>now()+300000)return false;try{const ref=clientUpdateIdentity(marker.clientId,{version:marker.version});return marker.clientId===ref.clientId}catch{return false}}
export function createClientUpdateJournal({getContext,getStorage=()=>globalThis.sessionStorage,current=()=>true,now=Date.now}={}){
 if([getContext,getStorage,current,now].some(fn=>typeof fn!=='function'))throw TypeError('A current Client update journal context is required.');
 function scope(){try{const auth=getContext(),a=auth?.selectedAgency,storage=getStorage();if(!current()||auth?.mode!=='workspace-unavailable'||![a?.agencyId,a?.membershipId].every(v=>typeof v==='string'&&uuid.test(v))||!roles.includes(a.role)||!storage||!['getItem','setItem','removeItem'].every(k=>typeof storage[k]==='function'))throw failure();
  const identity={agencyId:a.agencyId,membershipId:a.membershipId,role:a.role},storageKey='ocs.client-update.v1:'+a.agencyId.toLowerCase()+':'+a.membershipId.toLowerCase();
  const active=()=>current()&&getContext()===auth&&auth.mode==='workspace-unavailable'&&auth.selectedAgency===a&&Object.entries(identity).every(([k,v])=>a[k]===v)&&getStorage()===storage;
  if(!active())throw failure();return{error:null,storage,storageKey,role:identity.role,current:active};
 }catch{return{error:'CLIENT_UPDATE_STORAGE_UNAVAILABLE'}}}
 function read(){try{const s=scope();if(s.error)throw failure();const raw=s.storage.getItem(s.storageKey);let marker=null;if(raw!==null){if(typeof raw!=='string'||raw.length>1024)throw failure();marker=JSON.parse(raw);if(!valid(marker,now)||marker.role!==s.role)throw failure();marker=Object.freeze(marker)}if(!s.current())throw failure();return{...s,marker};}catch{return{marker:null,error:'CLIENT_UPDATE_STORAGE_UNAVAILABLE'}}}
 function matches(marker){const s=read();return!s.error&&Boolean(s.marker)&&valid(marker,now)&&keys.every(k=>s.marker[k]===marker[k])}
 function retain(input){if(!closed(input,inputKeys))throw failure();const s=read();if(s.error)throw failure();const ref=clientUpdateIdentity(input.clientId,{version:input.version}),marker={v:1,...input,...ref,role:s.role,createdAt:now()};if(!valid(marker,now))throw failure();if(s.marker){if(inputKeys.every(k=>s.marker[k]===marker[k]))return s.marker;throw failure()}
  try{if(!s.current())throw failure();s.storage.setItem(s.storageKey,JSON.stringify(marker));if(!s.current()||!matches(marker))throw failure();return Object.freeze(marker)}catch{throw failure()}}
 function retire(marker){const s=read();if(s.error||!matches(marker))throw failure();try{if(!s.current())throw failure();s.storage.removeItem(s.storageKey);if(!s.current()||s.storage.getItem(s.storageKey)!==null||!s.current())throw failure()}catch{throw failure()}}
 return Object.freeze({scope,read,matches,retain,retire,pending:()=>{const s=read();return Boolean(s.error||s.marker)}});
}
export async function clientUpdateFieldsDigest(clientId,input,fields,{current=()=>true}={}){
 const identity=clientUpdateIdentity(clientId,input);
 if(!closed(fields,[],{optional:['displayName','email','phone']})||Object.keys(fields).length===0||typeof current!=='function')throw TypeError('Invalid Client update fingerprint fields.');
 for(const [key,value]of Object.entries(fields)){if(!(key==='displayName'?typeof value==='string'&&value.trim().length>0&&value.length<=200:key==='email'?value===null||typeof value==='string'&&value.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value):value===null||typeof value==='string'&&value.length<=40))throw TypeError('Invalid Client update fingerprint fields.')}
 const captured=Object.fromEntries(Object.keys(fields).sort().map(key=>[key,fields[key]])),check=()=>{if(!current())throw Object.assign(Error('Client update context changed.'),{code:'CLIENT_UPDATE_CONTEXT_CHANGED',status:409})};check();
 const bytes=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({domain:'ocs.client-update.v1',...identity,fields:captured})));check();return[...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('');
}
