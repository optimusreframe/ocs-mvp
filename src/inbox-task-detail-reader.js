import {projectTaskReadRecord,taskReadReferenceFollows} from './task-read-reference.js';
import {projectTaskAssigneeReference} from './task-assignee-reference.js';
import {validateStaffTaskRecord,projectStaffTaskRecord} from './staff-claims-workspace.js';
import {validateTaskChecklistPage} from './task-checklist-page.js';
const parent=task=>JSON.stringify([task?.claimId??null,task?.clientId??null]),parentArg=task=>task.clientId?{claimId:null,clientId:task.clientId}:task.claimId;
const empty=()=>({items:[],archived:false,nextCursor:null,loading:false});
const stale='La selección de tareas cambió. Abre la tarea desde la lista actual.';
const mismatch='La tarea y su checklist tienen versiones diferentes. Relee la tarea.';
function validateAssignees(page){if(!page||!Array.isArray(page.items)||page.items.length>50||page.items.some(item=>!item||typeof item.membershipId!=='string'||!item.membershipId||!['agency_admin','adjuster','assistant','accounting'].includes(item.role))||new Set(page.items.map(item=>item.membershipId)).size!==page.items.length||!(page.nextCursor===null||typeof page.nextCursor==='string'&&page.nextCursor.trim()&&page.nextCursor.length<=500))throw Error('La página de responsables de tareas no es válida. Relee los responsables.');return{items:page.items.map(item=>projectTaskAssigneeReference(item)),nextCursor:page.nextCursor};}
export function createInboxTaskDetailReader({state,client,currentContext,isCurrentContext,blocked,render,onDenied,onIdentityChange}){
 const read=()=>state.capabilities.includes('tasks.read'),write=()=>state.capabilities.includes('tasks.write');
 function identity(){const auth=currentContext(),mode=auth?.mode,agency=auth?.selectedAgency?.agencyId,member=auth?.selectedAgency?.membershipId,role=auth?.selectedAgency?.role;return()=>isCurrentContext(auth)&&auth?.mode===mode&&auth?.selectedAgency?.agencyId===agency&&auth?.selectedAgency?.membershipId===member&&auth?.selectedAgency?.role===role&&(mode===undefined||mode==='workspace-unavailable');}
 function reset(){state.detailReadToken=null;state.detailReadBusy=false;}
 function reconcile(){if(state.detail?.readIdentity&&!state.detail.readIdentity())onIdentityChange();}
 function visible(detail=state.detail){return Boolean(read()&&detail?.readIdentity?.()&&(detail.loading||detail.error||validateStaffTaskRecord(detail.task)&&detail.task.id===detail.taskId&&detail.checklist?.taskVersion===detail.task.version));}
 function listAction(task){const own=identity(),page=state.page,version=task.version,taskId=task.id,parents=parent(task),filters=JSON.stringify([state.status,state.query,state.sort]);return()=>own()&&read()&&!blocked()&&state.page===page&&page?.items.includes(task)&&task.version===version&&task.id===taskId&&parent(task)===parents&&JSON.stringify([state.status,state.query,state.sort])===filters;}
 function action(detail=state.detail){const own=identity(),origin=detail?.readIdentity||own,page=state.page,generation=state.detailGeneration,version=detail?.task?.version,parents=parent(detail?.task),filters=JSON.stringify([state.status,state.query,state.sort]);return()=>own()&&origin()&&read()&&!blocked()&&state.detail===detail&&state.detailGeneration===generation&&state.page===page&&detail?.task?.version===version&&parent(detail?.task)===parents&&JSON.stringify([state.status,state.query,state.sort])===filters;}
 function close(expected){const current=action(expected);if(!current())return;reset();state.detailGeneration++;state.detail=null;render();}
 function frame(initial,taskId){const own=identity(),page=state.page,filters=JSON.stringify([state.status,state.query,state.sort]),generation=++state.detailGeneration,token=Symbol('Inbox detail GET'),row=page?.items.find(item=>item.id===taskId),rowVersion=row?.version,rowParent=parent(row);let view=initial;
  state.detail=view;state.detailReadToken=token;state.detailReadBusy=true;
  const owner=()=>state.detailReadToken===token&&state.detailGeneration===generation&&state.detail===view;
  const current=()=>owner()&&own()&&read()&&state.page===page&&(!row||page.items.includes(row)&&row.id===taskId&&row.version===rowVersion&&parent(row)===rowParent)&&JSON.stringify([state.status,state.query,state.sort])===filters&&!blocked();
  const check=()=>{if(!owner())return false;if(!own()){onIdentityChange();render();return false;}if(!read()){onDenied(Object.assign(Error('El acceso a tareas cambió. Verifica los permisos.'),{status:403}),taskId);return false;}return current();};
  return{identity:own,owner,current,check,get view(){return view},set(value){state.detail=view=value},finish(){if(owner()){if(!current())this.set({taskId,task:null,readIdentity:own,loading:false,error:stale,checklist:empty()});state.detailReadBusy=false;state.detailReadToken=null;render();}}};
 }
 async function open(taskId){
  if(blocked()||!read())return;const own=identity();if(!own()){onIdentityChange();render();return;}
  const row=state.page?.items.find(task=>task.id===taskId),prior=state.detail?.taskId===taskId?state.detail:null,confirmed=state.taskConfirmed?.record?.id===taskId&&state.taskConfirmed.scope.identity()?state.taskConfirmed.record:null,checklistFloor=state.checklistRecovery?.operation?.taskId===taskId&&state.checklistRecovery.scope.identity()?state.checklistRecovery.taskFloor:0;
  const floor=Math.max(row?.version||0,prior?.task?.version||0,prior?.floor||0,confirmed?.version||0,checklistFloor),expectedParent=row?parent(row):prior?.expectedParent??(prior?.task?parent(prior.task):null);
  const request=frame({taskId,task:null,loading:true,error:'',checklistError:'',checklist:empty(),readIdentity:own,floor,expectedParent},taskId);render();
  try{
   if(!request.check())return;
   const record=await client.readTask(taskId);if(!request.check())return;const task=validateStaffTaskRecord(record)?projectTaskReadRecord(record,projectStaffTaskRecord):null;
   if(!validateStaffTaskRecord(task)||task.id!==taskId||task.version<floor||[row,prior?.task,confirmed].some(previous=>previous&&!taskReadReferenceFollows(task,previous))||expectedParent!==null&&parent(task)!==expectedParent)throw Error(mismatch);
   const page=validateTaskChecklistPage(await client.readTaskChecklistPage(taskId,{status:'active'}),taskId,'active',100);if(!request.check())return;if(page.taskVersion!==task.version)throw Error(mismatch);
   let assignees={items:[],nextCursor:null},assigneeError='';
   if(write())try{if(!request.check()||!write())return;assignees=validateAssignees(await client.readTaskAssignees(parentArg(task)));if(!request.check())return;if(!write())assignees={items:[],nextCursor:null};}catch(error){if(!request.check())return;if(error.status===401||error.status===404){onDenied(error,taskId);return;}if(error.status===403)state.capabilities=state.capabilities.filter(capability=>capability!=='tasks.write');assignees={items:[],nextCursor:null};assigneeError=error.message;}
   if(!request.check())return;
   request.set({taskId,task,readIdentity:own,loading:false,error:'',floor:Math.max(floor,task.version),expectedParent:parent(task),checklist:{items:page.items,archived:false,nextCursor:page.nextCursor,taskVersion:page.taskVersion,loading:false},checklistError:'',checklistRestart:false,assignees:assignees.items,assigneesCursor:assignees.nextCursor,assigneesLoading:false,assigneeError,assigneeRetryCursor:null,assigneeSelection:prior?.assigneeSelection||''});
  }catch(error){if(!request.check())return;if([401,403,404].includes(error.status)){onDenied(error,taskId);return;}request.set({...request.view,loading:false,error:error.message,checklist:empty()});}
  finally{request.finish();}
 }
 async function checklist(archived=false,cursor=null){
  const detail=state.detail,previous=detail?.checklist;if(blocked()||state.detailReadBusy||!visible(detail)||detail.loading||detail.error||detail.readBlocked||!detail.task)return;
  if(cursor!==null&&(!cursor||previous.archived!==archived||previous.nextCursor!==cursor))return;
  const own=identity(),task=detail.task,version=task.version,taskId=task.id,status=archived?'archived':'active';
  const request=frame({...detail,readIdentity:own,checklist:{items:cursor?previous.items:[],archived,loading:true,nextCursor:cursor?previous.nextCursor:null,taskVersion:version},checklistError:''},taskId);render();
  try{if(!request.check())return;const page=validateTaskChecklistPage(await client.readTaskChecklistPage(taskId,{status,cursor}),taskId,status,100);if(!request.check())return;if(page.taskVersion!==version)throw Object.assign(Error(mismatch),{status:409});if(cursor&&(page.nextCursor===cursor||page.items.some(item=>previous.items.some(old=>old.id===item.id))))throw Error('La página de checklist repite pasos. Reinicia la lectura.');request.set({...request.view,checklist:{items:[...(cursor?previous.items:[]),...page.items],archived,nextCursor:page.nextCursor,taskVersion:version,loading:false},checklistError:'',checklistRestart:false,readBlocked:false});}
  catch(error){if(!request.check())return;if([401,403,404].includes(error.status)){onDenied(error,taskId);return;}request.set({...request.view,checklist:{...request.view.checklist,items:error.status===409?[]:cursor?previous.items:[],loading:false,nextCursor:error.status===409?null:cursor?previous.nextCursor:null},checklistError:error.message,checklistRestart:error.status===409,readBlocked:error.status===409,checklistRetryCursor:cursor});}
  finally{request.finish();}
 }
 async function assignees(task,{cursor=null}={}){
  const detail=state.detail;if(blocked()||state.detailReadBusy||!write()||!visible(detail)||detail.loading||detail.error||detail.readBlocked||detail.task!==task)return;
  if(cursor!==null&&(!cursor||detail.assigneesCursor!==cursor))return;
  const own=identity(),request=frame({...detail,readIdentity:own,assigneesLoading:true,assigneeError:'',assigneeRetryCursor:cursor},task.id);render();
  try{if(!request.check()||!write())return;const page=validateAssignees(await client.readTaskAssignees(parentArg(task),{cursor}));if(!request.check())return;if(!write()){request.set({...request.view,assignees:[],assigneesCursor:null,assigneesLoading:false});return;}if(cursor&&page.nextCursor===cursor)throw Error('La página de responsables de tareas no es válida. Relee los responsables.');const merged=new Map((cursor?detail.assignees:[]).map(item=>[item.membershipId,item]));for(const item of page.items)merged.set(item.membershipId,item);request.set({...request.view,assignees:[...merged.values()],assigneesCursor:page.nextCursor,assigneesLoading:false,assigneeError:'',assigneeRetryCursor:null});}
  catch(error){if(!request.check())return;if(error.status===401||error.status===404){onDenied(error,task.id);return;}const denied=error.status===403;if(denied)state.capabilities=state.capabilities.filter(capability=>capability!=='tasks.write');request.set({...request.view,assignees:denied?[]:detail.assignees,assigneesCursor:denied?null:detail.assigneesCursor,assigneesLoading:false,assigneeError:error.message,assigneeRetryCursor:cursor});}
  finally{if(request.owner()&&request.view.assigneesLoading)request.set({...request.view,assigneesLoading:false});request.finish();}
 }
 return Object.freeze({open,checklist,assignees,action,listAction,close,visible,reconcile,reset});
}
