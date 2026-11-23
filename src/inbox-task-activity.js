import {projectTaskActivityPage,taskActivityQuery} from './task-activity-page.js';
const empty=()=>({open:false,busy:false,verified:false,items:[],nextCursor:null,error:''});
const denied=status=>Object.assign(Error('Task activity access unavailable.'),{status});
export function createInboxTaskActivity({client,taskId,getContext,current:owner=()=>true,onChange=()=>{},onTaskDenied=()=>{}}){
 taskActivityQuery(taskId);
 const auth=getContext(),agency=auth?.selectedAgency?.agencyId,member=auth?.selectedAgency?.membershipId,role=auth?.selectedAgency?.role;
 let alive=true,epoch=0,state=empty(),authority=null,seen=[];
 const current=()=>{try{return alive&&owner()&&getContext()===auth&&auth?.mode==='workspace-unavailable'&&auth.selectedAgency?.agencyId===agency&&auth.selectedAgency?.membershipId===member&&auth.selectedAgency?.role===role&&['agency_admin','adjuster','assistant','accounting'].includes(role)}catch{return false}};
 const emit=()=>{if(current())onChange()},clear=()=>{state={...state,verified:false,items:[],nextCursor:null};authority=null;seen=[]};
 const api={current,get state(){return current()?{...state,items:state.items.map(r=>({...r}))}:empty()},
  close(){if(!current())return;epoch++;state=empty();authority=null;seen=[];emit()},
  async refresh({append=false}={}){
   if(!current()||state.busy||append&&(!state.open||!state.verified||!state.nextCursor))return false;
   const prior={items:state.items,cursor:state.nextCursor,authority,seen},token=++epoch,own=()=>current()&&epoch===token;let stage='capabilities';
   clear();state={...state,open:true,busy:true,error:''};emit();
   try{
    const caps=await client.readCapabilitiesSnapshot();if(!own())return false;
    if(caps.role!==role)throw denied(401);
    if(!caps.capabilities.includes('tasks.read')){stage='task';throw denied(403)}
    stage='activity-permission';if(!caps.capabilities.includes('activity.read'))throw denied(403);
    const signature=JSON.stringify([caps.role,[...caps.capabilities].sort(),caps.accessPolicy??null]);
    if(append&&signature!==prior.authority)throw denied(409);
    stage='task';const task=await client.readTask(taskId);if(!own())return false;if(task.id!==taskId)throw denied(404);
    stage='activity';const page=projectTaskActivityPage(await client.readTaskActivity(taskId,{cursor:append?prior.cursor:null,limit:25}),taskId,25);if(!own())return false;
    if(append&&(page.nextCursor&&(page.nextCursor===prior.cursor||prior.seen.includes(page.nextCursor))||page.items.some(r=>prior.items.some(old=>old.id===r.id))))throw denied(409);
    state={...state,verified:true,items:append?[...prior.items,...page.items]:[...page.items],nextCursor:page.nextCursor,error:''};authority=signature;seen=append?[...prior.seen,prior.cursor]:[];return true;
   }catch(error){
    if(!own())return false;clear();state.error=error.status===401?'session':[403,404].includes(error.status)?'denied':[409,412].includes(error.status)?'changed':'readError';
    if(error.status===401||stage==='task'&&[403,404].includes(error.status))await onTaskDenied(error,taskId);
    else if(stage==='activity'&&[403,404].includes(error.status)){
     // Activity permission can disappear without revoking the Task. Only the
     // existing current Task reader may classify a parent/resource denial.
     try{const task=await client.readTask(taskId);if(!own())return false;if(task.id!==taskId)await onTaskDenied(denied(404),taskId)}
     catch(taskError){if(own()&&[401,403,404].includes(taskError.status))await onTaskDenied(taskError,taskId)}
    }
    return false;
   }finally{if(own()){state.busy=false;emit()}}
  },more(){return api.refresh({append:true})},dispose(){alive=false;epoch++;state=empty();authority=null;seen=[]}
 };return Object.freeze(api);
}
const actionLabel=(type,en)=>{const key=type.split('.').at(-1);return(Object.hasOwn(actions,key)?actions[key]:['Cambio registrado','Recorded change'])[en?1:0]};
const actions={created:['Creación','Created'],updated:['Actualización','Updated'],reopened:['Reapertura','Reopened']};
const statuses={open:['Abierta','Open'],in_progress:['En progreso','In progress'],blocked:['Bloqueada','Blocked'],done:['Completada','Completed'],cancelled:['Cancelada','Cancelled']};
export function appendInboxTaskActivity({doc,parent,reader}){
 const s=reader.state,en=doc.documentElement?.lang==='en',text=(es,enText)=>en?enText:es;
 const section=doc.createElement('section');section.dataset.taskActivity='';section.dataset.portalTranslate='off';section.setAttribute('aria-label',text('Actividad de la tarea','Task activity'));
 const el=(tag,value)=>{const n=doc.createElement(tag);if(value!==undefined)n.textContent=value;return n};
 const button=(label,key,fn,disabled=false)=>{const b=el('button',label);b.type='button';b.className='btn';b.dataset.taskActivityFocus=key;b.disabled=disabled;b.addEventListener('click',()=>{if(section.isConnected!==false&&reader.current())fn()});section.append(b);return b};
 const toggle=button(s.open?text('Cerrar actividad de la tarea','Close task activity'):text('Ver actividad de la tarea','View task activity'),'toggle',()=>s.open?reader.close():reader.refresh());toggle.setAttribute('aria-expanded',String(s.open));
 if(s.open){
  section.append(el('h4',text('Actividad de la tarea','Task activity')),el('p',text('Sólo eventos registrados. No se muestran títulos anteriores, notas, motivos ni datos de actores.','Recorded events only. Previous titles, notes, reasons and actor data are not shown.')));
  const messages={session:text('La sesión venció. Verifica el acceso a tareas.','The session expired. Verify Task access.'),denied:text('No se pudo verificar el acceso actual a esta actividad. Sus datos se retiraron.','Current activity access could not be verified. Its data was removed.'),changed:text('La tarea, los permisos o la página cambiaron. Actualiza la actividad.','The task, permissions or page changed. Refresh activity.'),readError:text('No se pudo leer la actividad. Reintenta la consulta.','Activity could not be read. Retry the read.')};
  if(s.error){const error=el('p',messages[s.error]??messages.readError);error.setAttribute('role','alert');section.append(error)}
  const status=el('p',s.busy?text('Consultando actividad autorizada…','Reading authorized activity…'):s.verified?text(s.items.length+' eventos registrados',s.items.length+' recorded events'):'');status.setAttribute('role','status');section.append(status);section.setAttribute('aria-busy',String(s.busy));
  const list=el('ol');for(const row of s.verified?s.items:[]){const item=el('li');item.dataset.taskActivityEvent=row.id;item.append(el('strong',actionLabel(row.eventType,en)),el('p',new Date(row.occurredAt).toLocaleString(en?'en-US':'es-US')));if(row.fromStatus&&row.toStatus)item.append(el('p',statuses[row.fromStatus][en?1:0]+' → '+statuses[row.toStatus][en?1:0]));if(row.result!=='success')item.append(el('p',row.result==='denied'?text('Denegado','Denied'):text('Fallido','Failed')));list.append(item)}section.append(list);
  button(text('Actualizar actividad de la tarea','Refresh task activity'),'refresh',()=>reader.refresh(),s.busy);if(s.verified&&s.nextCursor)button(text('Más actividad de la tarea','More task activity'),'more',()=>reader.more(),s.busy);
 }
 parent.append(section);
}
