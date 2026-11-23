import {prepareWorkflowDraftCommand,workflowWriteReference,prepareWorkflowActivationCommand,isWorkflowActivation} from './staff-workflow-sdk.js';
import {createTaskWriteLease} from './task-write-lease.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const roles=['agency_admin','adjuster','assistant','accounting'];
const fields=['v','key','kind','targetId','version','digest','role','createdAt'];
const activation=v=>isWorkflowActivation(Object.getOwnPropertyDescriptor(v??{},'kind')?.value);
const markerFields=v=>Object.getOwnPropertyDescriptor(v??{},'v')?.value===2?[...fields,'targetVersion']:fields;
const closed=(v,keys)=>Boolean(v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v))&&Reflect.ownKeys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)&&Object.hasOwn(Object.getOwnPropertyDescriptor(v,k),'value')));
const failure=()=>Object.assign(Error('The pending workflow command could not be verified.'),{code:'WORKFLOW_WRITE_STORAGE_UNAVAILABLE'});
function valid(marker){
 if(!closed(marker,markerFields(marker))||marker.v!==(activation(marker)?2:1)||!roles.includes(marker.role)||typeof marker.digest!=='string'||!/^[a-f0-9]{64}$/.test(marker.digest)||!Number.isSafeInteger(marker.createdAt)||marker.createdAt<1||marker.createdAt>Date.now()+300000)return false;
 try{const ref={kind:marker.kind,targetId:marker.targetId,version:marker.version,key:marker.key};if(activation(marker))prepareWorkflowActivationCommand({...ref,targetVersion:marker.targetVersion});else workflowWriteReference(ref);return true}catch{return false}
}
// Exactly one unresolved CRUD or activation command per tab/agency/member, across all draft
// targets. Never persist a name, graph, fields, response or capability snapshot.
export function createWorkflowWriteJournal({getContext,getStorage=()=>globalThis.sessionStorage}={}){
 if(typeof getContext!=='function'||typeof getStorage!=='function')throw TypeError('A workflow journal context is required.');
 let auth,agency,identity,storage;
 try{auth=getContext();agency=auth?.selectedAgency;identity={agencyId:agency?.agencyId,membershipId:agency?.membershipId,role:agency?.role};storage=getStorage()}catch{}
 function scope(){try{
  if(auth?.mode!=='workspace-unavailable'||!agency||![identity.agencyId,identity.membershipId].every(v=>typeof v==='string'&&uuid.test(v))||!roles.includes(identity.role)||!storage||!['getItem','setItem','removeItem'].every(k=>typeof storage[k]==='function'))throw failure();
  const current=()=>{try{return getContext()===auth&&auth.mode==='workspace-unavailable'&&auth.selectedAgency===agency&&Object.entries(identity).every(([k,v])=>agency[k]===v)&&getStorage()===storage}catch{return false}};
  if(!current())throw failure();return{error:null,storage,storageKey:'ocs.workflow-write.v1:'+identity.agencyId.toLowerCase()+':'+identity.membershipId.toLowerCase(),role:identity.role,current};
 }catch{return{error:'WORKFLOW_WRITE_STORAGE_UNAVAILABLE'}}}
 function read(){try{
  const s=scope();if(s.error)throw failure();const raw=s.storage.getItem(s.storageKey);let marker=null;
  if(raw!==null){if(typeof raw!=='string'||raw.length>1024)throw failure();marker=JSON.parse(raw);if(!valid(marker)||marker.role!==s.role)throw failure();marker=Object.freeze(marker)}
  if(!s.current())throw failure();return{...s,marker};
 }catch{return{marker:null,error:'WORKFLOW_WRITE_STORAGE_UNAVAILABLE'}}}
 function matches(marker){const s=read();return !s.error&&valid(marker)&&Boolean(s.marker)&&markerFields(marker).every(k=>s.marker[k]===marker[k])}
 function retain(input){
  const keys=['key','kind','targetId','version','digest',...(activation(input)?['targetVersion']:[])];if(!closed(input,keys))throw failure();const s=read();if(s.error)throw failure();const marker={v:activation(input)?2:1,...input,role:s.role,createdAt:Date.now()};if(!valid(marker))throw failure();
  if(s.marker){if(keys.every(k=>s.marker[k]===input[k])&&s.marker.v===marker.v)return s.marker;throw failure()}
  try{if(!s.current())throw failure();s.storage.setItem(s.storageKey,JSON.stringify(marker));if(!s.current()||!matches(marker))throw failure();return Object.freeze(marker)}catch{throw failure()}
 }
 function retire(marker){const s=read();if(s.error||!matches(marker))throw failure();try{if(!s.current())throw failure();s.storage.removeItem(s.storageKey);if(!s.current()||s.storage.getItem(s.storageKey)!==null||!s.current())throw failure()}catch{throw failure()}}
 return Object.freeze({scope,read,matches,retain,retire,pending:()=>{const s=read();return Boolean(s.error||s.marker)}});
}
export async function workflowCommandDigest(input,{current=()=>true}={}){
 if(typeof current!=='function')throw TypeError('A current workflow context is required.');
 const isActivation=activation(input),command=isActivation?prepareWorkflowActivationCommand(input):prepareWorkflowDraftCommand(input),check=()=>{if(!current())throw Object.assign(Error('Workflow context changed.'),{code:'WORKFLOW_WRITE_CONTEXT_CHANGED'})};
 check();const bytes=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({domain:isActivation?'ocs.workflow-activation.v1':'ocs.workflow-write.v1',...command})));check();return [...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('');
}
export function createWorkflowWriteBarrier(journal){
 // Reuse the existing context/storage-keyed in-memory lease. It stores only an
 // owner token and current() predicate; it has no Task-specific state or I/O.
 const lease=createTaskWriteLease(journal);
 const available=marker=>{const s=journal.read();return !s.error&&(marker?journal.matches(marker):!s.marker)&&!lease.otherBlocked()};
 return Object.freeze({
  canWrite:()=>available(null),
  acquire(current,{marker=null}={}){if(typeof current!=='function'||!available(marker))return false;const s=journal.scope();return !s.error&&lease.acquire(()=>s.current()&&current())},
  owned:()=>lease.owned(),otherActive:()=>lease.otherBlocked(),release:()=>lease.release()
 });
}
