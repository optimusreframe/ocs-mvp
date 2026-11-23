import {projectTaskAssigneeReference} from './task-assignee-reference.js';
const forms=new WeakMap();
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const roles=new Set(['agency_admin','adjuster','assistant','accounting']);
const stale='Actualiza los responsables elegibles para esta asociación.';
function scope(context,parent){
 const state=context.state,base=context.captureAuth(),auth=context.auth(),mode=auth.mode,member=auth.selectedAgency?.membershipId,role=auth.selectedAgency?.role,generation=state.formGeneration,form=state.form,editing=state.editing,version=editing?.version,map=state.assignees;
 const identity=()=>base.isCurrent()&&context.auth()===auth&&auth.mode===mode&&auth.selectedAgency?.membershipId===member&&auth.selectedAgency?.role===role&&state.formGeneration===generation&&state.form===form&&['new','edit'].includes(form)&&state.editing===editing&&editing?.version===version&&state.assignees===map;
 const current=()=>identity()&&state.taskFormClaimId===parent&&(form!=='edit'||state.items.includes(editing)&&(editing.clientId?`client:${editing.clientId}`:editing.claimId||'')===parent)&&context.canWrite();
 return{identity,current};
}
const idle=state=>!state.pendingFormMutation&&(!state.busy||state.listLoading===true);
const empty=()=>({items:[],region:null,nextCursor:null,busy:false,error:stale,pageError:'',retryCursor:null});
export function localTaskAssigneeView(context,parent){const view=context.state.assignees[parent];return view?.frame?.current()?view:empty();}
export async function loadLocalTaskAssigneesWithContext(context,parent='',{cursor=null}={}){
 parent=parent||'';const state=context.state;
 if(!context.canWrite()||!idle(state)||parent!==state.taskFormClaimId)return;
 const guard=scope(context,parent);if(!guard.current())return;
 const prior=state.assignees[parent],priorCurrent=prior?.frame?.current();
 if(priorCurrent&&prior.busy)return;
 if(cursor!==null&&(!priorCurrent||!cursor||prior.nextCursor!==cursor))return;
 const previous=priorCurrent?prior:empty();state.assigneeRequests||={};const request=(state.assigneeRequests[parent]||0)+1;state.assigneeRequests[parent]=request;
 let view;const owner=()=>guard.identity()&&state.assigneeRequests[parent]===request&&state.assignees[parent]===view;
 const frame={current:()=>owner()&&guard.current()};
 view={...previous,frame,busy:true,error:'',pageError:'',retryCursor:cursor};state.assignees[parent]=view;
 const active=()=>frame.current()&&idle(state);context.render();
 try{
  if(!active())return;
  const query=new URLSearchParams({limit:'50'});if(parent.startsWith('client:'))query.set('clientId',parent.slice(7));else if(parent)query.set('claimId',parent);if(cursor)query.set('cursor',cursor);
  const response=await context.request(`/v1/tasks/assignees?${query}`);if(!active())return;const body=response.body;
  if(!body||(body.claimId??null)!==(parent.startsWith('client:')?null:parent||null)||(body.clientId??null)!==(parent.startsWith('client:')?parent.slice(7):null))throw Error('Los responsables no corresponden a la asociación de tarea.');
  if(!(body.region===null||/^[A-Z]{2}$/.test(body.region||''))||!Array.isArray(body.items)||body.items.length>50||body.items.some(item=>!item||!UUID.test(item.membershipId||'')||!roles.has(item.role))||new Set(body.items.map(item=>item.membershipId)).size!==body.items.length||!(body.nextCursor===null||typeof body.nextCursor==='string'&&body.nextCursor.trim().length>0&&body.nextCursor.length<=500)||cursor&&body.nextCursor===cursor)throw Error('La página de responsables de tareas no es válida. Relee los responsables.');
  const items=new Map((cursor?previous.items:[]).map(item=>[item.membershipId,item]));for(const item of body.items)items.set(item.membershipId,projectTaskAssigneeReference(item,{requireDisplayLabel:true}));
  view={frame,busy:false,items:[...items.values()],region:body.region,nextCursor:body.nextCursor,error:'',pageError:'',retryCursor:null};state.assignees[parent]=view;
 }catch(error){
  if(!active())return;
  if(error.status===401){context.clearAuth();state.error=error.message;state.loaded=true;context.renderPlain();return;}
  if([403,404].includes(error.status)){view={frame,busy:false,items:[],region:null,nextCursor:null,error:error.message,pageError:'',retryCursor:null,denied:true};state.formAssigneeId='';if(state.formDraft?.parent===parent)state.formDraft={...state.formDraft,assigneeMembershipId:''};}
  else view={...previous,frame,busy:false,error:cursor?'':error.message,pageError:cursor?error.message:'',retryCursor:cursor};
  state.assignees[parent]=view;
 }finally{
  if(owner()){
   if(!frame.current()){delete state.assignees[parent];}else if(view.busy){view={...view,busy:false};state.assignees[parent]=view;}
   context.render();
  }
 }
}
export function bindLocalTaskAssigneeForm(context,form,parent){const token=Symbol('local Task form');context.state.assigneeFormToken=token;forms.set(form,{token,scope:scope(context,parent),parent,view:context.state.assignees[parent],taskId:form.dataset.taskId,version:form.dataset.version,mode:form.dataset.localApiTaskForm});}
export function localTaskAssigneeFormCurrent(context,form,{requirePage=false}={}){
 const bound=forms.get(form),state=context.state;
 return Boolean(bound&&form.isConnected!==false&&state.assigneeFormToken===bound.token&&bound.scope.current()&&idle(state)&&state.assignees[bound.parent]===bound.view&&form.dataset.taskId===bound.taskId&&form.dataset.version===bound.version&&form.dataset.localApiTaskForm===bound.mode&&(!requirePage||bound.view?.frame?.current()&&!bound.view.busy&&!bound.view.error&&!bound.view.denied));
}
export function readLocalTaskAssigneeControl(context,control,{retry=false}={}){
 const form=control.closest('form'),bound=forms.get(form);if(!localTaskAssigneeFormCurrent(context,form))return;
 const cursor=control.dataset.localApiTaskAssigneeCursor||null,view=localTaskAssigneeView(context,bound.parent),expected=retry?view.retryCursor??null:view.nextCursor;
 if(cursor!==expected||!retry&&!cursor)return;
 return loadLocalTaskAssigneesWithContext(context,bound.parent,{cursor});
}
