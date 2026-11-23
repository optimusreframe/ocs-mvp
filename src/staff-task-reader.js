import {projectClaimTaskReadPage} from './staff-task-read-reference.js';
import {staffTaskMutationPending} from './staff-task-mutation-state.js';
import {captureStaffClaimMutationScope} from './staff-claim-assignment.js';
import {redactStaffClaimScopeAfterDeniedRead} from './staff-claim-edit.js';
const allowed=context=>context.staffCapabilitiesVerified&&context.staffTasksRead&&(!context.staffClaimDetailReadIdentity||context.staffClaimDetailReadIdentity.current());
const emptyChecklist=()=>({taskId:'',items:[],busy:false,error:'',archived:false,form:'',editing:null,message:''});
const stale='El expediente o filtro de tareas cambió. Relee las tareas.';
export function captureStaffTaskReadScope(context,field='staffTaskGeneration'){
 const base=captureStaffClaimMutationScope(context),generation=context[field],clientId=context.staffClaimsSelectedClientId,version=context.staffClaimsDetail?.version,status=context.staffTaskStatus;
 const claimCurrent=()=>Boolean(clientId&&Number.isSafeInteger(version)&&version>0)&&base.current()&&base.auth.mode==='workspace-unavailable'&&context.staffClaimsRequestedClaimId===base.claimId&&context.staffClaimsSelectedClientId===clientId&&context.staffClaimsDetail?.clientId===clientId;
 const owner=()=>claimCurrent()&&context[field]===generation;
 const matches=()=>context.staffClaimsDetail?.version===version&&context.staffTaskStatus===status;
 return{...base,clientId,version,status,claimCurrent,owner,matches,current:()=>owner()&&matches()&&allowed(context)};
}
function closeChecklist(context){context.staffTaskChecklistGeneration++;context.staffTaskChecklist=emptyChecklist();context.staffTaskChecklistReadIdentity=null;}
function editing(context){return staffTaskMutationPending(context)||context.staffTaskChecklist?.form&&(!context.staffTaskChecklistReadIdentity||context.staffTaskChecklistReadIdentity.current())}
async function denied(context,error,scope){
 if(!scope.current())return;
 if(error.status===401){context.staffCapabilitiesVerified=false;context.redactStaffTasksAfterDeniedRead(error.message);await redactStaffClaimScopeAfterDeniedRead(context,error,{...scope,current:scope.claimCurrent});return;}
 context.redactStaffTasksAfterDeniedRead(error.message);
}
export function staffTaskPageVisible(context){return allowed(context)&&(!context.staffTaskReadIdentity||context.staffTaskReadIdentity.current())}
export function captureStaffTaskAction(context,task=null,{refresh=false}={}){
 const scope=captureStaffTaskReadScope(context,'staffTaskGeneration'),page=context.staffTaskPage,frame=context.staffTaskReadIdentity,version=task?.version;
 return()=>scope.current()&&!context.staffTaskLoading&&!staffTaskMutationPending(context)&&context.staffTaskPage===page&&context.staffTaskReadIdentity===frame&&(refresh||!frame||frame.current())&&(!task||page?.items.includes(task)&&task.version===version);
}
export function captureStaffTaskChecklistAction(context,task){
 const current=captureStaffTaskAction(context,task),view=context.staffTaskChecklist,frame=context.staffTaskChecklistReadIdentity;
 return()=>current()&&context.staffTaskChecklist===view&&!view.busy&&(!frame||context.staffTaskChecklistReadIdentity===frame&&frame.current());
}
export async function loadStaffTasksWithContext(context,cursor=null){
 if(!allowed(context)||!context.staffClaimsDetail||context.staffTaskLoading||editing(context))return;
 const previous=captureStaffTaskReadScope(context,'staffTaskGeneration');if(!previous.current())return;
 let parent=context.staffTaskPage;
 if(cursor!==null&&(!parent||!cursor||parent.nextCursor!==cursor||context.staffTaskReadIdentity&&!context.staffTaskReadIdentity.current()))return;
 if(context.staffTaskReadIdentity&&!context.staffTaskReadIdentity.current()){context.staffTaskPage=parent=null;closeChecklist(context);}
 context.staffTaskGeneration++;const scope=captureStaffTaskReadScope(context,'staffTaskGeneration');context.staffTaskReadIdentity=scope;
 const active=()=>scope.current()&&context.staffTaskReadIdentity===scope&&context.staffTaskPage===parent;
 const filters=Object.freeze({status:scope.status,cursor});context.staffTaskLoading=true;context.staffTaskError='';context.staffTaskRetryCursor=cursor;context.renderStaffAuthGate();
 try{
  const client=await context.staffClaimsClientForSession();if(!active())return;
  const page=await client.readTasks(scope.claimId,filters);if(!active())return;
  if(page.items.some(task=>task.claimId!==scope.claimId||task.clientId&&task.clientId!==scope.clientId||scope.status&&task.status!==scope.status))throw Error('Las tareas no pertenecen al expediente o filtro solicitado.');
  if(cursor&&page.nextCursor===cursor)throw Error('La página de tareas no avanzó. Relee las tareas.');
  const projected=projectClaimTaskReadPage(page,{claimId:scope.claimId,status:scope.status,known:parent?.items??[],append:cursor!==null});
  context.staffTaskPage=parent=projected;context.staffTaskCursor=cursor;context.staffTaskRetryCursor=null;closeChecklist(context);
 }catch(error){if(!active())return;if([401,403,404].includes(error.status)){await denied(context,error,scope);return;}context.staffTaskError=error.message;}
 finally{if(scope.owner()&&context.staffTaskReadIdentity===scope&&context.staffTaskPage===parent){if(!allowed(context))context.redactStaffTasksAfterDeniedRead('El acceso a tareas debe verificarse de nuevo.');else{if(!scope.matches()){context.staffTaskPage=null;closeChecklist(context);context.staffTaskError=stale;}context.staffTaskLoading=false;context.renderStaffAuthGate()}}}
}
export function captureStaffChecklistReadFrame(context,task){const scope=captureStaffTaskReadScope(context,'staffTaskChecklistGeneration'),parent=context.staffTaskPage,version=task.version,archived=context.staffTaskChecklist.archived;
 const matchesTask=()=>context.staffTaskPage===parent&&parent.items.includes(task)&&task.version===version&&context.staffTaskChecklist.taskId===task.id&&context.staffTaskChecklist.archived===archived;
 return{...scope,matchesTask,current:()=>scope.current()&&matchesTask()};}
export async function loadStaffTaskChecklistWithContext(context,taskId,archived=false,cursor=null){
 if(!staffTaskPageVisible(context)||context.staffTaskLoading||editing(context)||context.staffTaskChecklist.busy)return;
 const task=context.staffTaskPage?.items.find(item=>item.id===taskId),parent=context.staffTaskPage,version=task?.version,prior=context.staffTaskChecklist,priorFrame=context.staffTaskChecklistReadIdentity;
 if(!task||task.claimId!==context.staffClaimsDetail?.id||task.clientId&&task.clientId!==context.staffClaimsDetail.clientId||!Number.isSafeInteger(version)||version<1)return;
 const same=prior.taskId===taskId&&prior.archived===archived&&priorFrame?.current();
 if(cursor!==null&&(!same||!cursor||prior.nextCursor!==cursor))return;
 const retained=same?prior.items:[];context.staffTaskChecklistGeneration++;const scope=captureStaffTaskReadScope(context,'staffTaskChecklistGeneration');if(!scope.current())return;
 let view={taskId,items:retained,busy:true,error:'',archived,form:'',editing:null,message:'',nextCursor:same?prior.nextCursor:null,taskVersion:same?prior.taskVersion:null,retryCursor:cursor,restartRequired:false};context.staffTaskChecklist=view;
 const frame=captureStaffChecklistReadFrame(context,task),matches=frame.matchesTask,active=()=>frame.current()&&context.staffTaskChecklistReadIdentity===frame&&context.staffTaskChecklist===view;context.staffTaskChecklistReadIdentity=frame;context.renderStaffAuthGate();
 try{
  const client=await context.staffClaimsClientForSession();if(!active())return;
  const page=await client.readTaskChecklistPage(taskId,{status:archived?'archived':'active',cursor});if(!active())return;
  if(page.taskId!==taskId||page.status!==(archived?'archived':'active')||page.items.some(item=>item.taskId!==taskId||item.status!==page.status))throw Error('Los pasos no pertenecen a la tarea o filtro solicitado.');
  if(page.taskVersion!==version)throw Object.assign(Error('La tarea cambió. Actualiza las tareas antes de abrir el checklist.'),{status:409});
  const previous=cursor?view.items:[],ids=new Set(previous.map(item=>item.id));if(page.items.some(item=>ids.has(item.id))||new Set(page.items.map(item=>item.id)).size!==page.items.length||cursor&&page.nextCursor===cursor)throw Error('La página de checklist repite pasos. Reinicia la lectura.');
  context.staffTaskChecklist=view={...view,items:[...previous,...page.items],busy:false,nextCursor:page.nextCursor,taskVersion:page.taskVersion,retryCursor:null};
 }catch(error){if(!active())return;if([401,403,404].includes(error.status)){await denied(context,error,frame);return;}context.staffTaskChecklist=view={...view,busy:false,error:error.status===409?'La tarea cambió. Actualiza las tareas antes de abrir el checklist.':error.message,...error.status===409?{items:[],nextCursor:null,restartRequired:true}:{}};}
 finally{if(scope.owner()&&context.staffTaskChecklistReadIdentity===frame&&context.staffTaskChecklist===view){if(!allowed(context))context.redactStaffTasksAfterDeniedRead('El acceso a tareas debe verificarse de nuevo.');else{if(!scope.matches()||!matches())context.staffTaskChecklist={...emptyChecklist(),taskId,error:stale};else context.staffTaskChecklist=view={...view,busy:false};context.renderStaffAuthGate()}}}
}
