import{createClaimTaskOperationBarrier,claimTaskCreationAllowance}from'./task-operation-barrier.js';
import{captureStaffTaskMutationScope,staffTaskPeerWorkIdle}from'./staff-task-mutations.js';
import{staffTaskCreationPending}from'./staff-task-creation-journal.js';
import{readChecklistCreationJournal,checklistCreationFieldsDigest,retainChecklistCreationJournal,retireChecklistCreationJournal}from'./staff-checklist-creation-journal.js';
import{invalidateStaffTaskMutationViews,denyStaffTaskMutationRead}from'./staff-task-mutation-refresh.js';
import{refreshStaffChecklistMutation}from'./staff-checklist-mutation-refresh.js';
import{focusStaffChecklistCreationOutcome}from'./staff-checklist-creation-focus.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export async function runStaffChecklistCreation(context,{taskId,fields=null,key=null,cancel=false,ready=null}={}){
 const scope=captureStaffTaskMutationScope(context),journal=readChecklistCreationJournal(context),write=Boolean(fields||cancel);
 if(!scope.current()||!context.staffTasksRead||write&&!scope.permitted()||context.staffTaskSaving||!staffTaskPeerWorkIdle(context,{allowChecklistForm:true,allowCommandRecovery:!fields})||Boolean(fields)&&staffTaskCreationPending(context)||journal.error)return;
 if(journal.marker){taskId??=journal.marker.taskId;key??=journal.marker.key;if(taskId!==journal.marker.taskId||key!==journal.marker.key)return;}
 else if(!fields)return;
 if(!UUID.test(taskId||'')||fields&&(typeof fields.title!=='string'||!fields.title.trim()||fields.title.trim().length>200||typeof fields.isRequired!=='boolean'))return;
 if(fields)fields=Object.freeze({title:fields.title.trim(),isRequired:fields.isRequired});
 key??=crypto.randomUUID();const prior=context.staffTaskMutationAttempt;
 if(prior&&(prior.kind!=='checklist-create'||prior.key!==key))return;
 const operation=createClaimTaskOperationBarrier(context),allowance=claimTaskCreationAllowance(context,'checklist-create',key);if(fields?!operation.acquire(scope.identity,allowance):!operation.acquireRecovery(scope.identity))return;const token=Symbol('Checklist creation recovery'),current=()=>scope.current()&&context.staffTaskMutationToken===token&&context.staffTasksRead,permitted=()=>current()&&(!write||scope.permitted())&&staffTaskPeerWorkIdle(context,{allowChecklistForm:true,allowTaskOperation:operation});
 context.staffTaskMutationToken=token;context.staffTaskSaving=true;context.staffTaskError='';context.staffTaskMessage='Verificando el intento de paso…';context.staffTaskConfirmed=null;context.staffChecklistConfirmed=null;context.staffTaskRecovery=null;context.staffTaskProjectionWarning=null;context.renderStaffAuthGate();
 let phase='intent';
 try{
  if(fields){const digest=await checklistCreationFieldsDigest(fields);if(!permitted()||ready&&!ready())return;if(!operation.canWrite(allowance))throw Object.assign(Error('El cambio requiere revisar el acceso y los datos actuales.'),{status:409,code:'TASK_OPERATION_BLOCKED'});retainChecklistCreationJournal(context,taskId,key,digest);context.staffTaskMutationAttempt=Object.freeze({kind:'checklist-create',scope,taskId,fields,key});}
  const client=await context.staffClaimsClientForSession();if(!permitted())return;
  const before=await client.readTask(taskId);if(!permitted())return;
  if(before?.id!==taskId||before.claimId!==scope.claimId||before.clientId!==null||!Number.isSafeInteger(before.version)||before.version<1)throw Error('No se pudo verificar el Task padre del paso pendiente.');
  const beforeVersion=before.version;
  const result=cancel?await client.cancelTaskChecklistCreationIntent(taskId,key):await client.readTaskChecklistCreationIntent(taskId,key);if(!permitted())return;
  if(result.taskId!==taskId||!['unknown','created','cancelled'].includes(result.state)||(result.state==='created'?!UUID.test(result.itemId||''):result.itemId!==null))throw Error('No se pudo verificar el resultado del paso pendiente.');
  if(result.state==='cancelled'){retireChecklistCreationJournal(context,key);context.staffTaskMutationAttempt=null;context.staffChecklistFormDraft=null;context.staffTaskChecklist={...context.staffTaskChecklist,form:'',editing:null};context.staffTaskMessage='El intento de paso quedó cancelado. Puedes iniciar otro.';return;}
  let itemId=result.itemId,floor=1;
  if(result.state==='unknown'){
   if(!fields){context.staffTaskMutationAttempt=null;context.staffTaskMessage='El paso sigue sin confirmar. Reintroduce los mismos campos o cancela el intento.';return;}
   if(['done','cancelled'].includes(before.status)||ready&&!ready())throw Error('La tarea cambió. Consulta o cancela el intento antes de guardar.');
   if(!operation.canWrite(allowance))throw Object.assign(Error('El cambio requiere revisar el acceso y los datos actuales.'),{status:409,code:'TASK_OPERATION_BLOCKED'});phase='write';const changed=await client.createTaskChecklistItem(taskId,fields,key);if(!permitted())return;
   if(!UUID.test(changed?.id||'')||changed.taskId!==taskId||!Number.isSafeInteger(changed.version)||changed.version<1||changed.version===1&&Object.entries(fields).some(([k,v])=>changed[k]!==v))throw Error('No se pudo verificar la confirmación del paso.');
   itemId=changed.id;floor=changed.version;
  }
  phase='verify';const[task,lookup]=await Promise.all([client.readTask(taskId),client.readTaskChecklistItem(taskId,itemId)]);if(!permitted())return;
  const item=lookup?.item;
  if(task?.id!==taskId||task.claimId!==scope.claimId||task.clientId!==null||!Number.isSafeInteger(task.version)||task.version<beforeVersion+(result.state==='unknown'?1:0)||lookup.taskVersion!==task.version||item?.id!==itemId||item.taskId!==taskId||!Number.isSafeInteger(item.version)||item.version<floor||!['active','archived'].includes(item.status))throw Error('No se pudieron reconciliar el paso y su Task actual. Consulta el intento de nuevo.');
  retireChecklistCreationJournal(context,key);context.staffTaskMutationAttempt=null;context.staffChecklistFormDraft=null;
  context.staffChecklistConfirmed={item:Object.freeze({...item}),taskId,belongsTo:scope.identity};context.staffTaskReadBlocked=true;
  const recovery=Object.freeze({kind:'checklist',quiet:true,scope,taskId,floor:task.version,itemId,itemFloor:item.version,archived:item.status==='archived',confirmed:true});context.staffTaskRecovery=recovery;phase='refresh';invalidateStaffTaskMutationViews(context,scope);context.renderStaffAuthGate();await refreshStaffChecklistMutation(context,client,recovery,token);
 }catch(error){if(!current())return;
  if([401,404].includes(error.status)||phase!=='write'&&error.status===403)await denyStaffTaskMutationRead(context,error,scope);
  else{if(error.status===403)context.staffTasksWrite=false;context.staffTaskError=error.message;context.staffTaskMessage='El intento de paso sigue pendiente. Consulta su resultado antes de iniciar otro.';}
 }finally{operation.release();if(scope.identity()&&context.staffTaskMutationToken===token){const journal=readChecklistCreationJournal(context);if(journal.marker&&context.staffTaskChecklist?.taskId===taskId&&context.staffTaskChecklist.form)context.staffTaskChecklist={...context.staffTaskChecklist,form:'',editing:null};context.staffTaskSaving=false;context.renderStaffAuthGate();focusStaffChecklistCreationOutcome(context,{current,pending:Boolean(journal.marker)});}}
}
