import{createTaskWriteJournal}from'./task-write-journal.js';
import{createTaskWriteLease}from'./task-write-lease.js';
import{inspectTaskCreationCorrelations}from'./task-creation-correlations.js';
const same=(a,b)=>Boolean(a&&b&&a.family===b.family&&a.storageKey===b.storageKey&&a.key===b.key);
// Inspect only this tab's opaque markers for the current agency/member. Existing
// family validators remain authoritative. Never delete, migrate or rewrite them.
export function createTaskOperationBarrier({getContext,getStorage=()=>globalThis.sessionStorage}={}){
 const journal=createTaskWriteJournal({getContext,getStorage}),lease=createTaskWriteLease(journal);
 function inspect(allow=null){const markers=[];try{
  const s=journal.read(),auth=getContext();if(s.error||!s.storage||!s.current())throw Error();const store=s.storage,a=auth.selectedAgency;
  const descriptor=(family,storageKey,marker,parentId=null)=>{const value=Object.freeze({family,storageKey,key:marker.key,parentId});if(!same(value,allow))markers.push(value)};
  if(s.marker)descriptor('command',s.storageKey,s.marker,s.marker.taskId);
  const creations=inspectTaskCreationCorrelations({getContext,getStorage},allow);markers.push(...creations.markers);if(creations.error||!s.current())throw Error();return Object.freeze({error:false,markers:Object.freeze(markers)});
 }catch{return Object.freeze({error:true,markers:Object.freeze(markers)})}}
 const canWrite=allow=>{const s=inspect(allow);return !s.error&&!s.markers.length&&!lease.otherBlocked()};
 return Object.freeze({inspect,canWrite,acquire(current,allow=null){return canWrite(allow)&&lease.acquire(current)},acquireRecovery(current){return lease.acquire(current)},owned:()=>lease.owned(),otherActive:()=>lease.otherBlocked(),active:()=>lease.blocked(),release:()=>lease.release()});
}
export function claimTaskCreationAllowance(context,family,key){const auth=context.staffAuthSession?.snapshot,a=auth?.selectedAgency,claimId=context.staffClaimsDetail?.id;if(!a||!claimId||!key)return null;return{family,storageKey:(family==='task-create'?'ocs.staff-task-intent.v1:':'ocs.staff-checklist-intent.v1:')+a.agencyId+':'+a.membershipId+':'+claimId,key}}
export function clientTaskCreationAllowance(auth,clientId,key){const a=auth?.selectedAgency;return key?{family:'client-task-create',storageKey:'ocs.staff-client-asset.v1:'+a.agencyId+':'+a.membershipId+':'+clientId,key}:null}
export function createClaimTaskOperationBarrier(context){return createTaskOperationBarrier({getContext:()=>context.staffAuthSession.snapshot,getStorage:()=>context.staffTaskCommandStorage??context.staffTaskCreationStorage??globalThis.sessionStorage})}
