import {logoRecord,logoScope} from './agency-logo-contract.js';
import {agencyProfileReference,projectAgencyProfileOutcome} from './staff-agency-profile-sdk.js';
import {createTaskWriteLease} from './task-write-lease.js';
const links=new WeakMap(),failure=()=>Object.assign(Error('The pending profile operation could not be verified.'),{code:'AGENCY_PROFILE_STORAGE_UNAVAILABLE'});
const same=(a,b)=>a.createdAt===b.createdAt&&Object.keys(a.reference).every(k=>a.reference[k]===b.reference[k]);
export function createAgencyProfileJournal({agencyId,actorId,membershipId,current,writable=()=>false,getStorage=()=>globalThis.sessionStorage}={}){
 if([current,writable,getStorage].some(fn=>typeof fn!=='function'))throw TypeError('A current profile recovery context is required.');
 const identity=logoScope({agencyId,actorId,membershipId});let retired=false,storage;try{storage=getStorage();}catch{}const storageKey='ocs.agency-profile.v1:'+identity.agencyId+':'+identity.actorId+':'+identity.membershipId;
 function live(){if(retired)return false;try{if(current()===true&&getStorage()===storage)return true;}catch{}retired=true;return false;}
 function marker(raw){if(!logoRecord(raw,['v','reference','createdAt'])||raw.v!==1||!Number.isSafeInteger(raw.createdAt)||raw.createdAt<1||raw.createdAt>Date.now()+300000)throw failure();return Object.freeze({v:1,reference:agencyProfileReference(raw.reference,identity),createdAt:raw.createdAt});}
 function scope(){try{if(!live()||!storage||!['getItem','setItem','removeItem'].every(k=>typeof storage[k]==='function'))throw failure();return{storage,storageKey,current:live,canWrite:()=>{try{return live()&&writable()===true&&live();}catch{return false;}},error:null};}catch{return{error:'AGENCY_PROFILE_STORAGE_UNAVAILABLE'};}}
 function read(){try{const s=scope();if(s.error)throw failure();const raw=storage.getItem(storageKey);if(!live())throw failure();if(raw!==null&&(typeof raw!=='string'||raw.length>1024))throw failure();const m=raw===null?null:marker(JSON.parse(raw));if(!live())throw failure();return{...s,marker:m};}catch{return{marker:null,error:'AGENCY_PROFILE_STORAGE_UNAVAILABLE'};}}
 function matches(input){try{const m=marker(input),s=read();return!s.error&&s.marker!==null&&same(m,s.marker);}catch{return false;}}
 const owns=barrier=>links.get(barrier)===journal&&barrier.owned();
 const journal=Object.freeze({scope,read,matches,pending:()=>{const s=read();return Boolean(s.error||s.marker);},
  retain(reference,barrier){const ref=agencyProfileReference(reference,identity),s=read();if(s.error||!s.canWrite()||!owns(barrier)||s.marker)throw failure();const m=marker({v:1,reference:ref,createdAt:Date.now()});if(!live())throw failure();storage.setItem(storageKey,JSON.stringify(m));if(!live()||!owns(barrier)||!matches(m))throw failure();return m;},
  retire(input,outcome,barrier){const m=marker(input),s=read();if(s.error||!owns(barrier)||!matches(m)||!['committed','cancelled'].includes(projectAgencyProfileOutcome(outcome,m.reference).state)||!live())throw failure();storage.removeItem(storageKey);if(!live()||!owns(barrier)||storage.getItem(storageKey)!==null||!live())throw failure();}
 });return journal;
}
export function createAgencyProfileBarrier(journal){const lease=createTaskWriteLease(journal);const available=m=>{const s=journal.read();return!s.error&&(m?journal.matches(m):!s.marker&&s.canWrite())&&!lease.otherBlocked();};const barrier=Object.freeze({owned:()=>lease.owned(),otherActive:()=>lease.otherBlocked(),release:()=>lease.release(),canWrite:()=>available(null),acquire(current,marker=null){return typeof current==='function'&&available(marker)&&lease.acquire(()=>journal.scope().current?.()===true&&current()===true);}});links.set(barrier,journal);return barrier;}
