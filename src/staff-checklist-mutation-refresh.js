import{refreshStaffTaskMutation,denyStaffTaskMutationRead}from'./staff-task-mutation-refresh.js';
import{captureStaffChecklistReadFrame}from'./staff-task-reader.js';
export async function refreshStaffChecklistMutation(context,client,recovery,token){
 const current=()=>recovery.scope.current()&&context.staffTaskMutationToken===token&&context.staffTaskRecovery===recovery&&context.staffTasksRead;
 if(!current())return;let page=null,target=null,failed=false;
 async function read(fn,apply){if(!current())return;try{const result=await fn();if(current())apply(result)}catch(error){if(!current())return;if([401,403,404].includes(error.status))await denyStaffTaskMutationRead(context,error,recovery.scope);else failed=true;}}
 const[taskResult]=await Promise.all([refreshStaffTaskMutation(context,client,recovery,token),read(()=>client.readTaskChecklistPage(recovery.taskId,{status:recovery.archived?'archived':'active'}),value=>page=value),recovery.itemId?read(()=>client.readTaskChecklistItem(recovery.taskId,recovery.itemId),value=>target=value):Promise.resolve()]);
 if(!current())return;
 const version=taskResult?.record?.version,status=recovery.archived?'archived':'active',pageValid=Boolean(page&&page.taskId===recovery.taskId&&page.status===status&&page.taskVersion===version&&page.items.every(item=>item.taskId===recovery.taskId&&item.status===status)&&new Set(page.items.map(item=>item.id)).size===page.items.length),item=target?.item;
 const itemValid=Boolean(!recovery.itemId&&!recovery.confirmed||item&&item.id===recovery.itemId&&item.taskId===recovery.taskId&&Number.isSafeInteger(item.version)&&item.version>=recovery.itemFloor&&target.taskVersion===version);
 const visible=page?.items.find(row=>row.id===recovery.itemId),same=Boolean(!visible||item&&['id','taskId','title','isRequired','isCompleted','status','version','sortOrder','completedAt'].every(key=>visible[key]===item[key]));
 const task=context.staffTaskPage?.items.find(row=>row.id===recovery.taskId),consistent=Boolean(taskResult?.consistent&&pageValid&&itemValid&&same);
 context.staffTaskReadBlocked=!consistent;context.staffTaskChecklist={taskId:recovery.taskId,items:pageValid&&same?page.items:[],nextCursor:pageValid&&same?page.nextCursor:null,taskVersion:pageValid?page.taskVersion:null,retryCursor:null,busy:false,error:consistent?'':'No se pudo reconciliar el checklist. Actualiza las lecturas.',archived:recovery.archived,form:'',editing:null,message:''};
 context.staffTaskChecklistReadIdentity=task?captureStaffChecklistReadFrame(context,task):null;
 if(itemValid&&context.staffChecklistConfirmed)context.staffChecklistConfirmed={...context.staffChecklistConfirmed,currentItem:item};
 if(recovery.outcome!=='cancelled')context.staffTaskMessage=recovery.confirmed?consistent&&!failed&&!taskResult.partial?'Paso confirmado y lecturas actualizadas.':'El paso se confirmó, pero faltan lecturas. Actualiza la vista; no repitas el guardado.':'El cambio de checklist fue rechazado. Revisa la versión actual antes de guardar.';context.renderStaffAuthGate();
}
