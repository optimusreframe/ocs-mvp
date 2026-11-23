import {projectTaskAssigneeReference} from './task-assignee-reference.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fields={
  claims:{items:'createClaims',cursor:'createClaimsCursor',query:'createClaimsQuery',busy:'createLoading',error:'createClaimsError',cap:'claims.read',max:25,key:'id'},
  clients:{items:'createClients',cursor:'createClientsCursor',query:'createClientsQuery',busy:'createClientsLoading',error:'createClientError',cap:'clients.read',max:25,key:'id'},
  assignees:{items:'createAssignees',cursor:'createAssigneeCursor',busy:'createAssigneesLoading',error:'createAssigneeError',max:50,key:'membershipId'}
};
const parentArg=value=>value.startsWith('client:')?{claimId:null,clientId:value.slice(7)}:value||null;
const text=(value,max)=>typeof value==='string'&&value.length>0&&value.length<=max;
const invalid=()=>Object.assign(Error('Las opciones de la tarea cambiaron. Reinicia su lectura.'),{restart:true});
// These are the bounded projections used by this form; the SDK validates the full DTOs.
function project(kind,row){
  if(kind==='assignees'){if(!row||!UUID.test(row.membershipId)||!['agency_admin','adjuster','assistant','accounting'].includes(row.role))throw invalid();return projectTaskAssigneeReference(row);}
  if(!row||!UUID.test(row.id))throw invalid();
  if(kind==='clients'){if(!text(row.displayName,200))throw invalid();return Object.freeze({id:row.id,displayName:row.displayName});}
  if(!text(row.claimNumber,120)||!text(row.clientName,200)||!/^[A-Z]{2}$/.test(row.region))throw invalid();
  return Object.freeze({id:row.id,claimNumber:row.claimNumber,clientName:row.clientName,region:row.region});
}
export function createInboxCreateOptionsReader({state,client,identity,blocked,render,onDenied,onIdentityChange}){
  const lanes=Object.fromEntries(Object.keys(fields).map(kind=>[kind,{token:null,seen:[],retry:null,restart:false}]));let formToken=null,toggleToken=null;
  const read=()=>state.capabilities.includes('tasks.read'),write=()=>state.capabilities.includes('tasks.write');
  function cancel(kind){lanes[kind].token=null;state[fields[kind].busy]=false;}
  function reset(){for(const[kind,f]of Object.entries(fields)){cancel(kind);lanes[kind]={token:null,seen:[],retry:null,restart:false};state[f.items]=[];state[f.cursor]=null;state[f.error]='';if(f.query)state[f.query]='';}formToken=null;toggleToken=null;state.createClaimId='';state.createParentUnavailable=false;}
  function reconcile(){if(state.collectionIdentity&&!state.collectionIdentity())onIdentityChange();if(!state.createOpen)for(const kind of Object.keys(fields))cancel(kind);}
  function actor(own,grant){if(state.collectionIdentity===grant&&grant&&!grant()){onIdentityChange();render();return false;}return own()&&state.collectionIdentity===grant&&Boolean(grant?.());}
  function available(){const own=identity(),grant=state.collectionIdentity;return actor(own,grant)&&state.createOpen&&read()&&write()&&!blocked();}
  function parentAllowed(selection){return selection===''?!state.createParentUnavailable:selection.startsWith('client:')?state.capabilities.includes('clients.read')&&state.createClients.some(row=>`client:${row.id}`===selection):state.capabilities.includes('claims.read')&&state.createClaims.some(row=>row.id===selection);}
  function toggleAction(){const own=identity(),grant=state.collectionIdentity,generation=state.createGeneration,open=state.createOpen,token=Symbol('create toggle');toggleToken=token;return()=>toggleToken===token&&actor(own,grant)&&read()&&write()&&!blocked()&&state.createGeneration===generation&&state.createOpen===open;}
  async function toggle(current){if(!current?.())return;const open=!state.createOpen,draft=state.createDraft;reset();state.createGeneration++;state.createOpen=open;state.createError='';state.createDraft=draft?{...draft,claimId:'',assigneeMembershipId:''}:null;render();if(open)await options();}
  function bind(form){const token=Symbol('create options form'),own=identity(),grant=state.collectionIdentity,generation=state.createGeneration,selection=state.createClaimId,values=Object.values(fields).map(f=>[f.items,state[f.items],f.query,state[f.query],f.cursor,state[f.cursor]]);formToken=token;return()=>actor(own,grant)&&formToken===token&&form.isConnected!==false&&state.createOpen&&state.createGeneration===generation&&state.createClaimId===selection&&read()&&write()&&!blocked()&&values.every(([items,ref,query,value,cursor,next])=>state[items]===ref&&(!query||state[query]===value)&&state[cursor]===next);}
  function invalidateSelection(kind){const selected=state.createClaimId;if(kind==='claims'&&(!selected||selected.startsWith('client:'))||kind==='clients'&&!selected.startsWith('client:'))return;
    cancel('assignees');state.createClaimId='';state.createParentUnavailable=true;state.createAssignees=[];state.createAssigneeCursor=null;state.createAssigneeError='';lanes.assignees={token:null,seen:[],retry:null,restart:false};state.createDraft={...(state.createDraft||{}),claimId:'',assigneeMembershipId:''};
    state.createError=kind==='clients'?'El cliente seleccionado ya no está disponible; revisa la asociación de la tarea antes de crearla.':'La asociación seleccionada ya no está disponible. Revisa el ámbito antes de crear la tarea.';
  }
  async function select(selection){if(!available()||typeof selection!=='string'||selection!==''&&!parentAllowed(selection))return;cancel('assignees');lanes.assignees={token:null,seen:[],retry:null,restart:false};state.createClaimId=selection;state.createParentUnavailable=false;state.createError='';state.createAssignees=[];state.createAssigneeCursor=null;state.createAssigneeError='';state.createDraft={...(state.createDraft||{}),claimId:selection,assigneeMembershipId:''};render();await page('assignees',{selection});}
  async function search(kind,value){const f=fields[kind];if(!f?.query||!available()||!state.capabilities.includes(f.cap)||typeof value!=='string'||value.trim().length>100)return;cancel(kind);state[f.query]=value.trim();state[f.items]=[];state[f.cursor]=null;lanes[kind]={token:null,seen:[],retry:null,restart:false};invalidateSelection(kind);await page(kind);}
  function denied(kind,error){const f=fields[kind];if(error.status===401){onDenied(error);return true;}if(![403,404].includes(error.status))return false;
    if(kind==='assignees'&&error.status===403){state.capabilities=state.capabilities.filter(cap=>cap!=='tasks.write');reset();state.createOpen=false;state.createGeneration++;state.createDraft=null;state.createError=error.message;render();return true;}
    state[f.items]=[];state[f.cursor]=null;lanes[kind].restart=true;lanes[kind].retry={append:false,cursor:null,selection:state.createClaimId};
    if(kind==='assignees'){const selected=state.createClaimId;if(selected.startsWith('client:'))state.createClients=state.createClients.filter(row=>`client:${row.id}`!==selected);else if(selected)state.createClaims=state.createClaims.filter(row=>row.id!==selected);invalidateSelection();}
    else{if(error.status===403)state.capabilities=state.capabilities.filter(cap=>cap!==f.cap);invalidateSelection(kind);}
    state[f.error]=error.message;if(kind==='assignees')render();return true;
  }
  async function page(kind,{append=false,cursor=null,selection=state.createClaimId}={}){
    const f=fields[kind],lane=lanes[kind];if(!f||!available()||f.cap&&!state.capabilities.includes(f.cap)||state[f.busy]||kind==='assignees'&&(selection!==state.createClaimId||!parentAllowed(selection)))return;
    if(append&&(!cursor||cursor!==state[f.cursor]||lane.restart))return;
    const own=identity(),grant=state.collectionIdentity,generation=state.createGeneration,query=f.query?state[f.query]:null,previous=state[f.items],seen=append?[...lane.seen]:[],token=Symbol(`create ${kind} GET`);
    lane.token=token;state[f.busy]=true;state[f.error]='';render();
    const owner=()=>lanes[kind]===lane&&lane.token===token&&state.createGeneration===generation;
    const current=()=>owner()&&state.createOpen&&actor(own,grant)&&read()&&write()&&(!f.cap||state.capabilities.includes(f.cap))&&(!f.query||state[f.query]===query)&&state[f.items]===previous&&(kind!=='assignees'||selection===state.createClaimId&&parentAllowed(selection));
    const check=()=>{if(!owner())return false;if(!actor(own,grant))return false;if(!read()){onDenied(Object.assign(Error('El acceso a tareas cambió. Verifica los permisos.'),{status:403}));return false;}if(!write()||f.cap&&!state.capabilities.includes(f.cap)){denied(!write()?'assignees':kind,{status:403,message:'El permiso para las opciones de tarea cambió.'});return false;}return current();};
    const defer=()=>{lane.retry={append,cursor,selection};state[f.error]='Actualiza las opciones de la tarea después del guardado pendiente.';};
    try{
      if(!check())return;
      const result=kind==='claims'?await client.list({q:query,cursor:append?cursor:null}):kind==='clients'?await client.readClients({q:query,cursor:append?cursor:null,limit:25}):await client.readTaskAssignees(parentArg(selection),{cursor:append?cursor:null});
      if(!check())return;if(blocked()){defer();return;}
      if(!result||!Array.isArray(result.items)||result.items.length>f.max||!(result.nextCursor===null||text(result.nextCursor,500)&&result.nextCursor.trim())||append&&(result.nextCursor===cursor||seen.includes(result.nextCursor)))throw invalid();
      const rows=result.items.map(row=>project(kind,row));if(new Set(rows.map(row=>row[f.key])).size!==rows.length)throw invalid();
      if(append&&rows.some(row=>previous.some(old=>old[f.key]===row[f.key]&&JSON.stringify(old)!==JSON.stringify(row))))throw invalid();
      state[f.items]=Object.freeze([...(append?previous:[]),...rows.filter(row=>!append||!previous.some(old=>old[f.key]===row[f.key]))]);state[f.cursor]=result.nextCursor;lane.seen=append?[...seen,cursor]:[];lane.retry=null;lane.restart=false;
      if(kind==='assignees'){if(state.createDraft?.assigneeMembershipId&&!state.createAssignees.some(row=>row.membershipId===state.createDraft.assigneeMembershipId))state.createDraft={...state.createDraft,assigneeMembershipId:''};}
      else if(state.createClaimId&&(kind==='clients'?state.createClaimId.startsWith('client:')&&!state.createClients.some(row=>`client:${row.id}`===state.createClaimId):!state.createClaimId.startsWith('client:')&&!state.createClaims.some(row=>row.id===state.createClaimId)))invalidateSelection(kind);
    }catch(error){if(!check())return;if(denied(kind,error))return;if(blocked()){defer();return;}state[f.error]=error.message;lane.restart=Boolean(error.restart||append&&[400,409].includes(error.status));lane.retry={append:lane.restart?false:append,cursor:lane.restart?null:cursor,selection};if(lane.restart)state[f.cursor]=null;}
    finally{if(owner()){lane.token=null;state[f.busy]=false;render();}}
  }
  async function retry(kind){const request=lanes[kind]?.retry;if(request)await page(kind,request);}
  async function options(){await Promise.all([page('claims'),page('clients'),page('assignees')]);}
  return Object.freeze({reset,reconcile,toggleAction,toggle,bind,select,search,page,retry,options});
}
