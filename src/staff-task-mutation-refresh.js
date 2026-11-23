import {projectClaimTaskReadRecord,projectClaimTaskReadPage} from './staff-task-read-reference.js';
import{captureStaffTaskReadScope}from'./staff-task-reader.js';
import{redactStaffClaimScopeAfterDeniedRead}from'./staff-claim-edit.js';
export async function denyStaffTaskMutationRead(context,error,scope){if(!scope.identity())return;if(error.status===401){context.staffCapabilitiesVerified=false;context.redactStaffTasksAfterDeniedRead(error.message);await redactStaffClaimScopeAfterDeniedRead(context,error,{...scope,current:scope.identity});}else context.redactStaffTasksAfterDeniedRead(error.message);}
export function invalidateStaffTaskMutationViews(context,scope){
 context.staffTaskGeneration++;context.staffTaskPage=null;context.staffTaskCursor=null;context.staffTaskRetryCursor=null;context.staffTaskReadIdentity=null;context.staffTaskLoading=false;
 context.staffTaskChecklistGeneration++;context.staffTaskChecklist={taskId:'',items:[],busy:false,error:'',archived:false,form:'',editing:null,message:''};context.staffTaskChecklistReadIdentity=null;
 context.staffCalendarGeneration++;context.staffCalendarLoading=false;context.staffCalendarData=null;context.staffCalendarPagination=null;context.staffCalendarError='Las tareas cambiaron. Actualiza el calendario.';
 context.staffTaskInbox?.dispose?.();context.staffTaskInbox=null;
 context.staffTaskProjectionWarning=null;try{context.invalidateLocalClaimLinkedReadModels({agencyId:scope.agencyId,clientId:scope.clientId,claimId:scope.claimId,kind:'tasks'})}catch{context.staffTaskProjectionWarning='No se pudo invalidar una proyección de tareas.';}
}
export async function refreshStaffTaskMutation(context,client,recovery,token){
 const{scope,taskId,floor,confirmed}=recovery,current=()=>scope.current()&&context.staffTaskMutationToken===token&&context.staffTaskRecovery===recovery&&context.staffTasksRead;
 if(!current())return;context.staffTaskReadBlocked=true;context.staffTaskError='';
 const wantActivity=context.staffCanReadActivity,wantCalendar=context.staffCalendarRead;
 const listScope=captureStaffTaskReadScope(context),filters=Object.freeze({status:context.staffTaskStatus,cursor:null}),listCurrent=()=>current()&&listScope.current();let record=null,page=null,failed=Boolean(context.staffTaskProjectionWarning);
 async function get(fn,apply){if(!current())return;try{const value=await fn();if(current())apply(value)}catch(error){if(!current())return;if([401,403,404].includes(error.status))await denyStaffTaskMutationRead(context,error,scope);else failed=true;}}
 await Promise.allSettled([
  get(()=>client.readTask(taskId),value=>{if(value.id===taskId&&value.claimId===scope.claimId&&value.clientId===null&&Number.isSafeInteger(value.version)&&value.version>=floor)record=projectClaimTaskReadRecord(value,scope.claimId);else failed=true}),
  get(()=>client.readTasks(scope.claimId,filters),value=>{if(listCurrent()&&value.items.every(task=>task.claimId===scope.claimId&&task.clientId===null&&(!filters.status||task.status===filters.status)))page=projectClaimTaskReadPage(value,{claimId:scope.claimId,status:context.staffTaskStatus});else failed=true}),
  (async()=>{if(current()&&context.staffCanReadActivity)try{await context.refreshStaffActivity()}catch{failed=true}})(),
  (async()=>{if(current()&&context.staffCalendarRead)try{await context.loadStaffClaimCalendar()}catch{failed=true}})()
 ]);
 if(!current())return;
 if(wantActivity&&(!context.staffCanReadActivity||context.staffActivityError)||wantCalendar&&(!context.staffCalendarRead||context.staffCalendarError))failed=true;
 const same=(a,b)=>['id','claimId','clientId','version','status','title','priority','assigneeMembershipId','dueAt','checklistRequired'].every(key=>a[key]===b[key]);
 const row=page?.items.find(task=>task.id===taskId),consistent=Boolean(record&&page&&(!row||same(row,record)));
 if(listCurrent()&&page&&(!row||record&&same(row,record))){context.staffTaskPage=page;context.staffTaskReadIdentity=listScope;}else{context.staffTaskPage=null;context.staffTaskError='No se pudo reconciliar la lista de tareas. Actualiza las lecturas.';}
 if(record&&context.staffTaskConfirmed)context.staffTaskConfirmed={...context.staffTaskConfirmed,currentRecord:record};
 context.staffTaskReadBlocked=!consistent;if(!recovery.quiet)context.staffTaskMessage=confirmed?consistent&&!failed?'Tarea confirmada y lecturas actualizadas.':'La tarea se confirmó, pero faltan lecturas. Actualiza la vista; no repitas el guardado.':'El cambio fue rechazado. Revisa la tarea actual antes de volver a guardar.';
 if(!recovery.quiet)context.renderStaffAuthGate();return{consistent,partial:failed,record};
}
