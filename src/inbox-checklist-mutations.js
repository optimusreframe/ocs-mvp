import {validateTaskChecklistItem,projectTaskChecklistItem,validateTaskChecklistPage} from './task-checklist-page.js';
const denied=error=>[401,403,404].includes(error?.status);
const ambiguous=error=>!Number.isInteger(error?.status)||[408,429].includes(error.status)||error.status>=500;
const parent=task=>JSON.stringify([task?.claimId??null,task?.clientId??null]);
export function createInboxChecklistMutations({state,client,currentContext,isCurrentContext,render,onDenied,onIdentityChange,makeKey,commandRecovery}){
 const forms=new WeakMap();let formToken=null,viewScope=null;
 const canRead=()=>state.capabilities.includes('tasks.read'),canWrite=()=>canRead()&&state.capabilities.includes('tasks.write');
 const locked=()=>Boolean(state.mutation||state.mutationRetry||state.checklistReadBlocked||state.taskReadBlocked||state.detailReadBusy||state.createSaving||commandRecovery?.writeBlocked());
 const blocked=()=>Boolean(state.checklistPending||state.mutationRetry?.checklist||state.checklistReadBlocked);
 function identity(){const auth=currentContext(),agency=auth?.selectedAgency,mode=auth?.mode,agencyId=agency?.agencyId,member=agency?.membershipId,role=agency?.role;return()=>isCurrentContext(auth)&&auth?.mode===mode&&auth?.selectedAgency?.agencyId===agencyId&&auth?.selectedAgency?.membershipId===member&&auth?.selectedAgency?.role===role&&(mode===undefined||mode==='workspace-unavailable');}
 function capture(item=null){
  const sameIdentity=identity(),detail=state.detail,task=detail?.task,version=task?.version,generation=state.detailGeneration,checklist=detail?.checklist,parents=parent(task),filters=JSON.stringify([state.status,state.query,state.sort]),itemVersion=item?.version;
  const selected=()=>sameIdentity()&&canRead()&&state.detail===detail&&state.detailGeneration===generation&&detail?.task===task&&task?.version===version&&parent(task)===parents&&detail?.checklist===checklist&&JSON.stringify([state.status,state.query,state.sort])===filters;
  const current=()=>selected()&&canWrite()&&Number.isSafeInteger(version)&&version>0&&!detail.loading&&!detail.error&&!detail.readBlocked&&!checklist?.loading&&!['done','cancelled'].includes(task?.status)&&(!item||checklist?.items.includes(item)&&item.taskId===task.id&&item.version===itemVersion);
  const retryCurrent=()=>sameIdentity()&&canWrite()&&state.detail?.taskId===task?.id&&parent(state.detail?.task)===parents&&state.detail?.task?.version>=version&&JSON.stringify([state.status,state.query,state.sort])===filters;
  return{identity:sameIdentity,selected,current,retryCurrent,taskId:task?.id,taskVersion:version,parents,detail,generation,checklist,itemVersion,filters:Object.freeze({status:state.status,q:state.query,sort:state.sort,cursor:null,limit:25})};
 }
 function reset(){if(state.checklistPending)state.mutation=false;state.checklistPending=false;formToken=null;viewScope=null;state.checklistConfirmed=null;state.checklistRecovery=null;state.checklistReadBlocked=false;state.checklistDraft=null;state.checklistToken=null;}
 function reconcile(){const scope=state.checklistRecovery?.scope||state.mutationRetry?.checklist&&state.mutationRetry.scope||viewScope;if(scope&&!scope.identity()){onIdentityChange();reset();return;}if(!canRead()){state.checklistConfirmed=null;state.checklistDraft=null;} }
 function action(item=null,{write=true}={}){const scope=capture(item);viewScope=scope;return()=>(write?scope.current():scope.selected())&&!locked();}
 function bind(form){const scope=capture(),token=Symbol('Inbox checklist form');formToken=token;forms.set(form,{scope,token});viewScope=scope;return()=>form.isConnected!==false&&formToken===token&&scope.current()&&!locked();}
 function draft(form,title,isRequired){const bound=forms.get(form);if(!bound||formToken!==bound.token||!bound.scope.current()||locked())return;state.checklistDraft={taskId:bound.scope.taskId,title,isRequired,identity:bound.scope.identity};}
 function visibleDraft(){const value=state.checklistDraft;return value?.identity()&&value.taskId===state.detail?.taskId?value:null;}
 function proof(){const value=state.checklistConfirmed;return value?.scope.identity()&&canRead()&&value.item.taskId===state.detail?.taskId?value.item:null;}
 function make(scope,kind,fields,item=null){return Object.freeze({checklist:true,kind,scope,taskId:scope.taskId,itemId:item?.id||null,version:item?.version||0,payload:Object.freeze({...fields}),idempotencyKey:makeKey(),requestContext:currentContext(),label:kind==='task.checklist.create'?'agregar el paso al checklist':'actualizar el paso del checklist',successMessage:kind==='task.checklist.create'?'Paso agregado al checklist.':'Checklist actualizada.'});}
 async function create(form,title,isRequired){const bound=forms.get(form);if(!bound||form.isConnected===false||formToken!==bound.token||!bound.scope.current()||locked()||!title?.trim()||title.trim().length>200||typeof isRequired!=='boolean')return;draft(form,title,isRequired);await persist(make(bound.scope,'task.checklist.create',{title:title.trim(),isRequired}));}
 async function update(item,fields,current){if(!current?.()||locked())return;const scope=capture(item);if(!scope.current())return;await persist(make(scope,'task.checklist.update',fields,item));}
 async function persist(operation,{retry=false}={}){
  if(state.mutation||state.detailReadBusy||!operation?.checklist||!(retry?operation.scope.retryCurrent():operation.scope.current())||!canWrite()||state.checklistReadBlocked||state.mutationRetry&&state.mutationRetry!==operation||retry&&state.mutationRetry!==operation)return;
  if(commandRecovery&&operation.kind==='task.checklist.create'&&!retry&&commandRecovery.writeBlocked())return;
  if(commandRecovery&&operation.kind==='task.checklist.update'&&!retry&&!commandRecovery.isAuthorized(operation)){commandRecovery.stage(operation,retry=>persist(operation,{retry}));return;}
  const creation=operation.kind==='task.checklist.create'?commandRecovery?.beginCreation(operation):null;if(commandRecovery&&operation.kind==='task.checklist.create'&&!creation)return;
  const token=Symbol('Inbox checklist write');state.checklistToken=token;state.checklistPending=true;state.mutation=true;state.mutationRetry=operation;state.checklistConfirmed=null;state.checklistRecovery=null;state.error='';state.notice='';render();
  const owned=()=>operation.scope.identity()&&state.checklistToken===token,active=()=>{if(state.checklistToken!==token)return false;if(!operation.scope.identity()){reconcile();render();return false;}return retry?operation.scope.retryCurrent():operation.scope.current();};
  let recovery=false;
  try{
   if(!active())return;
   const invoke=async()=>{if(creation&&!creation.current())throw Object.assign(Error('El cambio requiere revisar el acceso y los datos actuales.'),{status:409,code:'TASK_OPERATION_BLOCKED'});return operation.kind==='task.checklist.create'?await client.createTaskChecklistItem(operation.taskId,operation.payload,operation.idempotencyKey):await client.updateTaskChecklistItem(operation.taskId,operation.itemId,operation.version,operation.payload,operation.idempotencyKey)};
   const item=commandRecovery&&operation.kind==='task.checklist.update'?await commandRecovery.send(operation,invoke,{retry}):creation?.send?await creation.send(invoke,{retry}):await invoke();
   if(!active())return;
   if(!validateTaskChecklistItem(item,operation.taskId)||operation.itemId&&item.id!==operation.itemId||item.version<=operation.version||item.version===operation.version+1&&Object.entries(operation.payload).some(([key,value])=>item[key]!==value))throw Error('La confirmación del paso no coincide con el checklist seleccionado.');
   state.checklistConfirmed={scope:operation.scope,item:Object.freeze(projectTaskChecklistItem(item))};state.mutationRetry=null;state.checklistReadBlocked=true;state.checklistRecovery=Object.freeze({operation,scope:operation.scope,confirmed:true,itemId:item.id,itemFloor:item.version,taskFloor:operation.scope.taskVersion+1});if(operation.kind==='task.checklist.create')state.checklistDraft=null;state.notice=operation.successMessage;if(operation.kind==='task.checklist.update')commandRecovery?.confirmed(operation);else creation?.confirmed?.(state.checklistConfirmed.item);recovery=true;render();
  }catch(error){
   if(!active())return;
   if(error.taskCreateUnsent){state.mutationRetry=null;state.error=error.message;return;}
   if(denied(error)){state.mutationRetry=null;reset();onDenied(error,operation.taskId);return;}
   state.error=error.message;
   if(!ambiguous(error)){state.mutationRetry=null;state.checklistReadBlocked=true;state.checklistRecovery=Object.freeze({operation,scope:operation.scope,confirmed:false,itemId:operation.itemId,itemFloor:operation.version+(error.status===412?1:0),taskFloor:operation.scope.taskVersion});recovery=true;}
  }finally{creation?.finish(state.mutationRetry===operation);if(owned()){state.checklistPending=false;state.mutation=false;render();}}
  if(recovery&&owned())await recover(state.checklistRecovery);
  if(operation.scope.identity()&&operation.kind==='task.checklist.update'&&commandRecovery?.finished(operation))render();
 }
 async function recover(expected=state.checklistRecovery){
  const recovery=state.checklistRecovery;if(!recovery||recovery!==expected||!state.checklistReadBlocked||state.mutation||state.mutationRetry||!recovery.scope.identity()||!canRead()||state.detail?.taskId!==recovery.operation.taskId)return;
  const token=Symbol('Inbox checklist GET'),detail=state.detail,taskId=recovery.operation.taskId;state.checklistToken=token;state.checklistPending=true;state.mutation=true;render();
  const current=()=>recovery.scope.identity()&&canRead()&&state.checklistToken===token&&state.checklistRecovery===recovery&&state.detail===detail&&JSON.stringify([state.status,state.query,state.sort])===JSON.stringify([recovery.scope.filters.status,recovery.scope.filters.q,recovery.scope.filters.sort]);
  try{
   if(!current())return;
   const [task,lookup,page,list]=await Promise.all([()=>client.readTask(taskId),()=>recovery.itemId?client.readTaskChecklistItem(taskId,recovery.itemId):null,()=>client.readTaskChecklistPage(taskId,{status:'active'}),()=>client.readTasks(null,recovery.operation.scope.filters)].map(read=>Promise.resolve().then(read)));
   if(!current())return;
   const coherent=()=>{if(task?.id!==taskId||parent(task)!==recovery.scope.parents||!Number.isSafeInteger(task.version)||task.version<recovery.taskFloor)return false;validateTaskChecklistPage(page,taskId,'active',100);if(page.taskVersion!==task.version)return false;if(lookup&&(!validateTaskChecklistItem(lookup.item,taskId)||lookup.item.id!==recovery.itemId||lookup.item.version<recovery.itemFloor||lookup.taskVersion!==task.version))return false;const confirmed=state.checklistConfirmed?.item;if(lookup&&confirmed&&lookup.item.version===confirmed.version&&JSON.stringify(projectTaskChecklistItem(lookup.item))!==JSON.stringify(projectTaskChecklistItem(confirmed)))return false;const visible=page.items.find(item=>item.id===recovery.itemId);if(visible&&lookup&&JSON.stringify(projectTaskChecklistItem(visible))!==JSON.stringify(projectTaskChecklistItem(lookup.item)))return false;const row=list?.items?.find(item=>item.id===taskId);return Boolean(Array.isArray(list?.items)&&(!row||row.version===task.version&&parent(row)===recovery.scope.parents));};
   if(!coherent())throw Error('Las lecturas del checklist todavía no confirman la misma versión de la tarea.');
   state.page=list;state.detail={...detail,task,loading:false,error:'',checklist:{items:page.items,archived:false,nextCursor:page.nextCursor,taskVersion:page.taskVersion,loading:false},checklistError:'',checklistRestart:false};state.detailGeneration++;state.checklistReadBlocked=false;if(recovery.confirmed)state.error='';
  }catch(error){if(!current())return;if(denied(error)){reset();onDenied(error,taskId);return;}state.checklistReadBlocked=true;state.error=error.message;}
  finally{if(recovery.scope.identity()&&state.checklistToken===token){state.checklistPending=false;state.mutation=false;render();}}
 }
 return Object.freeze({action,bind,draft,visibleDraft,create,update,persist,recover,proof,reconcile,reset,locked,blocked});
}
