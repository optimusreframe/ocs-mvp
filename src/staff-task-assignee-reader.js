import {projectTaskAssigneeReference} from './task-assignee-reference.js';
import {captureStaffTaskMutationScope,staffTaskPeerWorkIdle} from './staff-task-mutations.js';
import {staffTaskMutationPending} from './staff-task-mutation-state.js';
import {redactStaffClaimScopeAfterDeniedRead} from './staff-claim-edit.js';
const stale='Los responsables de tareas cambiaron de contexto. Relee los responsables.';
const allowed=context=>captureStaffTaskMutationScope(context).permitted();
const idle=context=>!staffTaskMutationPending(context)&&staffTaskPeerWorkIdle(context)&&!context.staffTaskReadBlocked;
export function staffTaskAssigneesVisible(context){return allowed(context)&&context.staffTaskAssigneeReadIdentity?.current()===true;}
export async function resumeStaffTaskAssigneesAfterRecovery(context,recovery,token){
 if(!recovery||context.staffTaskRecovery!==recovery||context.staffTaskMutationToken!==token||!recovery.scope.current()||context.staffTaskReadBlocked||context.staffTaskAssigneesLoading||context.staffTaskAssigneeError||staffTaskAssigneesVisible(context))return;
 await loadStaffTaskAssigneesWithContext(context);
}
export function captureStaffTaskAssigneeAction(context,{refresh=false}={}){
 const scope=captureStaffTaskMutationScope(context),frame=context.staffTaskAssigneeReadIdentity,items=context.staffTaskAssignees,cursor=context.staffTaskAssigneeCursor,token=context.staffTaskFormToken;
 return()=>scope.permitted()&&idle(context)&&!context.staffTaskAssigneesLoading&&context.staffTaskAssigneeReadIdentity===frame&&(refresh||!frame||frame.current())&&context.staffTaskAssignees===items&&context.staffTaskAssigneeCursor===cursor&&context.staffTaskFormToken===token;
}
function hide(context,message){context.staffTaskAssignees=[];context.staffTaskAssigneeCursor=null;context.staffTaskAssigneeReadIdentity=null;context.staffTaskAssigneesLoading=false;context.staffTaskAssigneeError=message;context.staffTaskAssigneeRetryCursor=null;}
export async function loadStaffTaskAssigneesWithContext(context,cursor=null){
 if(!allowed(context)||!idle(context))return;
 if(context.staffTaskAssigneesLoading){if(staffTaskAssigneesVisible(context))return;hide(context,stale);}
 if(cursor!==null&&(!cursor||context.staffTaskAssigneeCursor!==cursor||!staffTaskAssigneesVisible(context)))return;
 let items=context.staffTaskAssignees;
 if(!staffTaskAssigneesVisible(context)){hide(context,'');items=context.staffTaskAssignees;}
 const scope=captureStaffTaskMutationScope(context),generation=++context.staffTaskAssigneeGeneration;
 const owner=()=>scope.identity()&&context.staffTaskAssigneeGeneration===generation&&context.staffTaskAssigneeReadIdentity===frame;
 const frame={...scope,current:()=>scope.permitted()&&context.staffTaskAssigneeGeneration===generation&&context.staffTaskAssigneeReadIdentity===frame&&context.staffTaskAssignees===items};
 context.staffTaskAssigneeReadIdentity=frame;
 const active=()=>owner()&&frame.current()&&idle(context);
 context.staffTaskAssigneesLoading=true;context.staffTaskAssigneeError='';context.staffTaskAssigneeRetryCursor=cursor;context.renderStaffAuthGate();
 try{
  const client=await context.staffClaimsClientForSession();if(!active())return;
  const page=await client.readTaskAssignees(scope.claimId,Object.freeze({cursor}));if(!active())return;
  if(!page||!Array.isArray(page.items)||page.items.length>50||!(page.nextCursor===null||typeof page.nextCursor==='string'&&page.nextCursor.length>0&&page.nextCursor.length<=500)||page.items.some(person=>!person||typeof person.membershipId!=='string'||!person.membershipId||typeof person.role!=='string'||!person.role)||new Set(page.items.map(person=>person.membershipId)).size!==page.items.length||cursor&&page.nextCursor===cursor)throw Error('La página de responsables de tareas no es válida. Relee los responsables.');
  const merged=new Map((cursor?items:[]).map(person=>[person.membershipId,person]));for(const person of page.items)merged.set(person.membershipId,projectTaskAssigneeReference(person));
  context.staffTaskAssignees=items=[...merged.values()];context.staffTaskAssigneeCursor=page.nextCursor;context.staffTaskAssigneeRetryCursor=null;
 }catch(error){
  if(!active())return;
  if(error.status===401){context.staffCapabilitiesVerified=false;context.redactStaffTasksAfterDeniedRead(error.message);await redactStaffClaimScopeAfterDeniedRead(context,error,{...scope,current:scope.identity});return;}
  if(error.status===403){hide(context,error.message);context.staffTasksWrite=false;context.renderStaffAuthGate();return;}
  if(error.status===404){context.redactStaffTasksAfterDeniedRead(error.message);return;}
  context.staffTaskAssigneeError=error.message;
 }finally{
  if(owner()){
   if(!frame.current()){hide(context,stale);}else context.staffTaskAssigneesLoading=false;
   context.renderStaffAuthGate();
  }
 }
}
