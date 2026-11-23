import {projectTaskReadRecord,taskReadReferenceFollows} from './task-read-reference.js';
import {validateStaffTaskRecord,projectStaffTaskRecord} from './staff-claims-workspace.js';
const filters=state=>JSON.stringify([state.status,state.query,state.sort]);
const parent=task=>JSON.stringify([task?.claimId??null,task?.clientId??null]);
const same=(a,b)=>JSON.stringify(projectStaffTaskRecord(a))===JSON.stringify(projectStaffTaskRecord(b));
const invalid=()=>Object.assign(Error('La página de tareas cambió o no es válida. Reinicia la lectura.'),{restart:true});
export function createInboxCollectionReader({state,client,currentContext,isCurrentContext,blocked,blockedApply,render,onDenied,onIdentityChange}){
  const read=()=>state.capabilities.includes('tasks.read');
  function identity(){const auth=currentContext(),mode=auth?.mode,agency=auth?.selectedAgency?.agencyId,member=auth?.selectedAgency?.membershipId,role=auth?.selectedAgency?.role;return()=>isCurrentContext(auth)&&auth?.mode===mode&&auth?.selectedAgency?.agencyId===agency&&auth?.selectedAgency?.membershipId===member&&auth?.selectedAgency?.role===role&&(mode===undefined||mode==='workspace-unavailable');}
  function reset({keepIdentity=false}={}){state.collectionToken=null;if(!keepIdentity)state.collectionIdentity=null;state.collectionSeenCursors=[];state.collectionRestart=false;state.collectionFailure=false;}
  function reconcile(){if(state.collectionIdentity&&!state.collectionIdentity())onIdentityChange();}
  function action({row=null,claim=false,permission=false}={}){
    const own=identity(),grant=state.collectionIdentity,page=state.page,generation=state.generation,query=filters(state),version=row?.version,parents=parent(row),taskId=row?.id;
    return()=>{if(state.collectionIdentity===grant&&grant&&!grant()){onIdentityChange();render();return false;}return own()&&state.collectionIdentity===grant&&(!grant||grant())&&state.generation===generation&&state.page===page&&filters(state)===query&&(permission?!state.loading:read()&&!blockedApply())&&(!claim||state.capabilities.includes('claims.read'))&&(!row||page?.items.includes(row)&&row.id===taskId&&row.version===version&&parent(row)===parents);};
  }
  function validate(page,known,cursor,seen){
    if(!page||!Array.isArray(page.items)||page.items.length>25||!page.items.every(row=>validateStaffTaskRecord(row))||new Set(page.items.map(row=>row.id)).size!==page.items.length||!(page.nextCursor===null||typeof page.nextCursor==='string'&&page.nextCursor.trim()&&page.nextCursor.length<=500)||cursor&&(page.nextCursor===cursor||seen.includes(page.nextCursor)))throw invalid();
    for(const row of page.items){for(const prior of known.filter(item=>item.id===row.id)){if(row.version<prior.version||parent(row)!==parent(prior)||(row.version===prior.version&&!same(row,prior)||!taskReadReferenceFollows(row,prior)))throw invalid();}}
    return Object.freeze({items:Object.freeze(page.items.map(row=>projectTaskReadRecord(row,projectStaffTaskRecord))),nextCursor:page.nextCursor});
  }
  async function load({append=false,cursor=null}={}){
    if(blocked())return;
    if(!state.collectionIdentity?.()){if(state.collectionIdentity||state.contextKey!==currentContext()){onIdentityChange();render();}return;}
    const own=identity();if(!own()){onIdentityChange();render();return;}if(!read())return;
    const previous=state.page,seen=append?[...(state.collectionSeenCursors||[])]:[];
    if(append&&(state.loading||!previous||!cursor||previous.nextCursor!==cursor||state.collectionRestart))return;
    const known=[...(previous?.items||[]),...(state.detail?.task?[state.detail.task]:[])];
    if(state.taskConfirmed?.scope.identity())known.push(state.taskConfirmed.record);
    const query=filters(state),grant=state.collectionIdentity,generation=++state.generation,token=Symbol('Inbox collection GET');
    state.collectionToken=token;state.loading=true;state.error='';state.collectionFailure=false;state.cursor=append?cursor:null;render();
    const owner=()=>state.collectionToken===token&&state.generation===generation;
    const current=()=>owner()&&own()&&state.collectionIdentity===grant&&grant()&&read()&&state.page===previous&&filters(state)===query;
    const check=({denial=false}={})=>{if(!owner())return false;if(!own()||state.collectionIdentity!==grant||!grant()){onIdentityChange();render();return false;}if(!read()){onDenied(Object.assign(Error('El acceso a tareas cambió. Verifica los permisos.'),{status:403}));return false;}return denial?filters(state)===query:current();};
    try{
      if(!check())return;
      const result=await client.readTasks(null,{status:state.status,q:state.query,sort:state.sort,cursor:append?cursor:null,limit:25});
      if(!check()||blockedApply())return;
      const page=validate(result,known,append?cursor:null,seen);
      if(append&&page.items.some(row=>previous.items.some(old=>old.id===row.id&&!same(old,row))))throw invalid();
      const checklist=state.checklistRecovery;if(checklist?.scope.identity())for(const row of page.items)if(row.id===checklist.operation.taskId&&row.version<checklist.taskFloor)throw invalid();
      state.page=append?Object.freeze({items:Object.freeze([...previous.items.map(old=>page.items.find(item=>item.id===old.id)??old),...page.items.filter(item=>!previous.items.some(old=>old.id===item.id))]),nextCursor:page.nextCursor}):page;
      state.collectionSeenCursors=append?[...seen,cursor]:[];state.collectionRestart=false;
    }catch(error){
      if([401,403,404].includes(error.status)){if(check({denial:true}))onDenied(error);return;}
      if(!check()||blockedApply())return;
      state.error=error.message;state.collectionFailure=true;state.collectionRestart=Boolean(error.restart||append&&[400,409].includes(error.status));
      if(state.collectionRestart&&state.page)state.page={...state.page,nextCursor:null};
    }finally{if(owner()){state.loading=false;state.collectionToken=null;render();}}
  }
  return Object.freeze({identity,reset,reconcile,action,load});
}
