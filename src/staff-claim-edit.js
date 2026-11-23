import {readStaffPortfolioPage} from './staff-portfolio-query.js';
import {staffClaimCustomValuesPending} from './staff-claim-custom-values-state.js';
import {staffTaskMutationPending} from './staff-task-mutation-state.js';
import {relationshipRestorePending} from './staff-relationship-restore-state.js';
import {staffNotesMutationPending} from './staff-notes-state.js';
import {hasPendingStaffMortgageMutation} from './staff-mortgage-context.js';
import {calendarCivilDate} from './calendar-date-range.js';
import {readAccessDenied} from './read-access-denied.js';
import {captureStaffClaimMutationScope,loadStaffAssigneesWithContext} from './staff-claim-assignment.js';

const regionConflictMessages={"CLAIM_REGION_ASSIGNEE_LICENSE_REQUIRED": "No se guardaron los cambios: el ajustador asignado necesita una licencia activa para la nueva región. Mantén la región actual o pide a una persona autorizada que revise la licencia o la asignación. Después, relee el expediente y revisa los campos antes de guardar.", "CLAIM_REGION_ASSIGNEE_INACTIVE": "No se guardaron los cambios: el responsable asignado no está activo. Pide a una persona autorizada que revise la asignación. Después, relee el expediente y revisa los campos antes de guardar."};
const forms=new WeakMap();
const editable=['lossType','lossDate','region'];
const partial='El guardado se confirmó, pero no se pudo actualizar toda la vista. Relee el expediente; no repitas el guardado.';
const stale='El expediente o la sesión cambió. Relee el expediente antes de guardar.';
const pageError=()=>({items:[],nextCursor:null,error:'El expediente cambió; actualiza la lectura de la cartera.'});
function sameAttempt(attempt,scope,version){return attempt&&attempt.auth===scope.auth&&attempt.claimId===scope.claimId&&attempt.generation===scope.generation&&attempt.version===version&&attempt.agencyId===scope.agencyId&&attempt.actorId===scope.actorId&&attempt.role===scope.role}
function fieldsFrom(form){
  const fields=Object.fromEntries(editable.map(name=>[name,String(form.elements.namedItem(name)?.value||'')]));
  fields.region=fields.region.trim().toUpperCase();
  if(!['water','mold','wind','hurricane','fire','other'].includes(fields.lossType)||!/^[A-Z]{2}$/.test(fields.region))throw new TypeError('Revisa el tipo de pérdida y el código de región.');
  calendarCivilDate(fields.lossDate);
  return Object.freeze(fields);
}
async function redactClaim(context,error,scope){
  if(!scope.current())return;
  const clientId=context.staffClaimsDetail?.clientId||scope.clientId||null;
  context.clearStaffClaimsWorkspace();
  context.staffClaimsSelectedClientId=clientId;
  context.staffClaimsView='detail';context.staffClaimsRequestedClaimId=scope.claimId;
  context.staffClaimsError='No se pudo verificar el expediente. Reintenta la lectura para comprobar el acceso.';
  const generation=context.staffClaimsGeneration;
  context.renderStaffAuthGate();
  if(error.status!==401)return;
  try{await context.staffAuthSession.inspect()}catch{return}
  if(generation===context.staffClaimsGeneration&&context.staffClaimsRequestedClaimId===scope.claimId){
    if(context.staffAuthSession.snapshot.mode!=='workspace-unavailable')context.clearStaffClaimsWorkspace();
    context.renderStaffAuthGate();
  }
}
function invalidate(context){
  context.staffClaimEditReadBlocked=true;
  context.staffClaimsPage=pageError();context.staffClaimsCursors=[null];
  context.staffWorkflowGeneration++;context.staffWorkflowState=null;context.staffWorkflowError='';context.staffWorkflowLoading=false;
  context.staffAssigneeGeneration++;context.staffAssignees=[];context.staffAssigneeCursor=null;context.staffCurrentAssigneeId=null;context.staffAssignmentReadBlocked=true;
}
async function refreshEdit(context,client,scope,confirmedVersion,{conflict=false,confirmedFields=null}={}){
  if(!scope.current()||!context.staffCapabilitiesVerified)return;
  const filters={q:context.staffClaimsQuery,status:context.staffClaimsStatus,sort:context.staffClaimsSort};
  const workflowGeneration=context.staffWorkflowGeneration;
  const optionsGeneration=context.staffAssigneeGeneration;
  const canWorkflow=()=>context.staffCapabilitiesVerified&&context.staffCanReadWorkflow&&!context.staffWorkflowReadDenied;
  const current=()=>scope.current()&&context.staffCapabilitiesVerified;
  const workflowRequested=canWorkflow();
  const protectedRead=(read,kind)=>Promise.resolve().then(()=>{if(!current())throw Error('El contexto cambió antes de la lectura.');return read()}).catch(async error=>{
    if(current()&&readAccessDenied(error)){
      if(kind==='workflow'&&error.status!==401)await context.handleStaffWorkflowReadDenied(error,scope.generation,scope.claimId);
      else await redactClaim(context,error,scope);
    }
    throw error;
  });
  const reads=[protectedRead(()=>client.read(scope.claimId),'detail'),protectedRead(()=>readStaffPortfolioPage(context,client,{cursor:null,...filters}),'page'),workflowRequested?protectedRead(()=>client.readWorkflow(scope.claimId),'workflow'):Promise.resolve(null)];
  if(context.staffCanAssign)reads.push(loadStaffAssigneesWithContext(context,null,{onAuthDenied:error=>redactClaim(context,error,scope)}));
  const [detail,page,workflow,options]=await Promise.allSettled(reads);
  if(!current())return;
  const failures=[];
  const validDetail=detail.status==='fulfilled'&&detail.value?.id===scope.claimId&&Number.isSafeInteger(detail.value.version)&&detail.value.version>=(conflict?confirmedVersion+1:confirmedVersion)
    &&(!confirmedFields||detail.value.version>confirmedVersion||editable.every(key=>detail.value[key]===confirmedFields[key]));
  if(validDetail)context.staffClaimsDetail=detail.value;else failures.push('detail');
  const sameFilters=filters.q===context.staffClaimsQuery&&filters.status===context.staffClaimsStatus&&filters.sort===context.staffClaimsSort;
  if(sameFilters){
    const fresh=(!conflict||validDetail)&&page.status==='fulfilled'&&Array.isArray(page.value?.items)&&page.value.items.every(item=>item.id!==scope.claimId||[...editable,'stage','status'].every(key=>item[key]===context.staffClaimsDetail[key]));
    context.staffClaimsPage=fresh?page.value:pageError();if(!fresh)failures.push('page');
  }else failures.push('filters');
  if(context.staffWorkflowGeneration===workflowGeneration){
    if(canWorkflow()&&workflowRequested){
      if((!conflict||validDetail)&&workflow.status==='fulfilled'&&workflow.value?.id===scope.claimId&&workflow.value.version===context.staffClaimsDetail.version)context.staffWorkflowState=workflow.value;
      else{context.staffWorkflowState=null;context.staffWorkflowError='El flujo necesita una nueva lectura del expediente.';failures.push('workflow')}
    }
  }else if(workflowRequested)failures.push('workflow');
  if(options&&(options.status==='rejected'||!options.value))failures.push('options');
  // A later options reader owns its own selection; do not restore an old one.
  if(context.staffAssigneeGeneration>optionsGeneration+1)failures.push('options generation');
  context.staffClaimEditReadBlocked=conflict?!validDetail:failures.length>0;
  context.staffClaimsEditMessage=conflict
    ?validDetail?'El claim tenía cambios nuevos. Se cargó la versión actual; revisa los campos antes de guardar.':'El claim cambió; no se pudo actualizar la lectura. Relee el expediente antes de guardar.'
    :failures.length?partial:'Guardado confirmado. El resumen y la cartera se actualizaron.';
  if(validDetail&&conflict)context.staffClaimEditDraft=null;
  if(!conflict)context.refreshStaffActivity();
}

export async function saveStaffClaimEditWithContext(context,form){
  const bound=forms.get(form);
  if(!bound||form.isConnected===false||!bound.scope.current()||!context.staffCapabilitiesVerified||!context.staffClaimsCanWrite||context.staffClaimsSaving||context.staffClaimEditReadBlocked||context.staffWorkflowMutation||context.staffClaimMutationRetry||context.staffClientSaving||context.staffClientUpdateAttempt||hasPendingStaffMortgageMutation(context.staffMortgageRecords)||staffNotesMutationPending(context)||(relationshipRestorePending(context)||(staffTaskMutationPending(context)||staffClaimCustomValuesPending(context))))return;
  const scope=captureStaffClaimMutationScope(context),version=context.staffClaimsDetail.version;
  if(!scope.current()||bound.version!==version){context.staffClaimsEditMessage=stale;context.renderStaffAuthGate();return}
  let attempt=context.staffClaimEditAttempt;
  if(attempt&&!sameAttempt(attempt,scope,version)){context.staffClaimEditAttempt=null;context.staffClaimsEditMessage=stale;context.renderStaffAuthGate();return}
  if(!attempt){
    try{if(!form.reportValidity())return;const fields=fieldsFrom(form);attempt={...scope,version,fields,idempotencyKey:crypto.randomUUID()};context.staffClaimEditAttempt=attempt}
    catch(error){context.staffClaimsEditMessage=error.message;context.renderStaffAuthGate();return}
  }
  const current=()=>scope.current()&&context.staffCapabilitiesVerified&&context.staffClaimsCanWrite;
  let dispatched=false,confirmed=false,client;
  context.staffClaimsSaving=true;context.staffClaimsEditMessage='Guardando cambios autorizados…';context.renderStaffAuthGate();
  try{
    client=await context.staffClaimsClientForSession();if(!current())return;if(context.staffClaimsDetail.version!==version){context.staffClaimEditReadBlocked=true;context.staffClaimsEditMessage=stale;return}
    dispatched=true;const changed=await client.update(scope.claimId,version,attempt.fields,attempt.idempotencyKey);confirmed=true;
    if(context.staffClaimEditAttempt===attempt)context.staffClaimEditAttempt=null;
    if(!scope.current()||!context.staffCapabilitiesVerified)return;
    context.staffClaimsDetail={...context.staffClaimsDetail,...changed};context.staffClaimEditDraft=null;invalidate(context);
    context.staffClaimsEditMessage='El guardado se confirmó; actualizando las lecturas…';context.renderStaffAuthGate();
    await refreshEdit(context,client,scope,changed.version,{confirmedFields:attempt.fields});
  }catch(error){
    if(!scope.current())return;
    if(confirmed){context.staffClaimsEditMessage=partial;return}
    const ambiguous=dispatched&&context.retryableMutationOutcome(error);
    if(!ambiguous&&context.staffClaimEditAttempt===attempt)context.staffClaimEditAttempt=null;
    context.staffClaimsEditMessage=ambiguous?'La respuesta del guardado pudo perderse. Reintenta la misma operación sin cambiar los campos.':error.message;
    if(error.status===409&&Object.hasOwn(regionConflictMessages,error.code))context.staffClaimsEditMessage=regionConflictMessages[error.code];
    if(error.status===401||error.status===404){context.staffCapabilitiesVerified=false;await redactClaim(context,error,scope);return}
    if(error.status===403){context.staffClaimsCanWrite=false;return}
    if(error.status===412){
      invalidate(context);context.staffClaimsEditMessage='El claim cambió; actualizando la lectura…';context.renderStaffAuthGate();
      await refreshEdit(context,client,scope,version,{conflict:true});
    }
  }finally{
    if(!dispatched&&context.staffClaimEditAttempt===attempt)context.staffClaimEditAttempt=null;
    if(scope.current()){context.staffClaimsSaving=false;context.renderStaffAuthGate()}
  }
}

export function renderStaffClaimEdit(context){
  const section=document.createElement('section');section.className='ocs-staff-claim-edit-section';
  const note=(text,role='status')=>{const p=document.createElement('p');p.className='ocs-staff-auth-note';p.setAttribute('role',role);p.textContent=text;section.append(p)};
  if(!context.staffCapabilitiesVerified||!context.staffClaimsCanWrite){note(context.staffClaimsEditMessage||(!context.staffCapabilitiesVerified?'No se pudo verificar el permiso para editar este claim.':'Tu sesión tiene acceso de solo lectura a este claim.'));return section}
  const scope=captureStaffClaimMutationScope(context),version=context.staffClaimsDetail.version;
  const pending=sameAttempt(context.staffClaimEditAttempt,scope,version)?context.staffClaimEditAttempt:null;
  const draft=context.staffClaimEditDraft;
  const sameDraft=draft&&draft.auth===scope.auth&&draft.claimId===scope.claimId&&draft.generation===scope.generation;
  const outdated=sameDraft&&draft.version!==version;
  const values=pending?.fields||(sameDraft?draft.fields:context.staffClaimsDetail);
  const form=document.createElement('form');form.className='ocs-staff-claim-edit';forms.set(form,{scope,version:outdated?draft.version:version});
  const heading=document.createElement('h2');heading.textContent='Editar datos del siniestro';form.append(heading);
  for(const[name,labelText,type]of[['lossType','Tipo de pérdida','select'],['lossDate','Fecha de pérdida','date'],['region','Estado / región','text']]){
    const label=document.createElement('label');label.textContent=labelText;
    const input=document.createElement(type==='select'?'select':'input');input.name=name;input.required=true;
    if(type==='select')for(const[value,text]of[['water','Agua'],['mold','Moho'],['wind','Viento'],['hurricane','Huracán'],['fire','Incendio'],['other','Otro']]){const option=document.createElement('option');option.value=value;option.textContent=text;input.append(option)}else input.type=type;
    input.value=values[name];input.disabled=Boolean(context.staffClaimsSaving||context.staffClaimEditReadBlocked||pending||outdated||context.staffWorkflowMutation||context.staffClaimMutationRetry||context.staffClientSaving||context.staffClientUpdateAttempt||hasPendingStaffMortgageMutation(context.staffMortgageRecords)||staffNotesMutationPending(context)||(relationshipRestorePending(context)||(staffTaskMutationPending(context)||staffClaimCustomValuesPending(context))));
    if(name==='region'){input.maxLength=2;input.minLength=2;input.pattern='[A-Z]{2}';input.autocomplete='off';input.setAttribute('aria-describedby','ocs-staff-claim-region-help')}
    label.append(input);form.append(label);
  }
  const help=document.createElement('small');help.id='ocs-staff-claim-region-help';help.textContent='Código de dos letras, por ejemplo FL.';form.append(help);
  const save=document.createElement('button');save.type='submit';save.className='btn primary';save.disabled=Boolean(context.staffClaimsSaving||context.staffClaimEditReadBlocked||outdated||context.staffWorkflowMutation||context.staffClaimMutationRetry||context.staffClientSaving||context.staffClientUpdateAttempt||hasPendingStaffMortgageMutation(context.staffMortgageRecords)||staffNotesMutationPending(context)||(relationshipRestorePending(context)||(staffTaskMutationPending(context)||staffClaimCustomValuesPending(context))));save.textContent=context.staffClaimsSaving?'Guardando…':pending?'Reintentar guardado pendiente':'Guardar cambios';form.append(save);
  form.addEventListener('input',()=>{if(!scope.current()||pending||outdated||context.staffClaimsSaving||context.staffClaimsDetail.version!==version)return;context.staffClaimEditDraft={auth:scope.auth,claimId:scope.claimId,generation:scope.generation,version,fields:Object.fromEntries(editable.map(key=>[key,String(form.elements.namedItem(key).value)]))}});
  form.addEventListener('submit',event=>{event.preventDefault();void context.saveStaffClaimEdit(form)});section.append(form);
  if(outdated)note(stale,'alert');
  if(context.staffClaimsEditMessage)note(context.staffClaimsEditMessage);
  if(!context.staffClaimsSaving&&!hasPendingStaffMortgageMutation(context.staffMortgageRecords)&&!staffNotesMutationPending(context)&&!(relationshipRestorePending(context)||(staffTaskMutationPending(context)||staffClaimCustomValuesPending(context)))){const read=document.createElement('button');read.type='button';read.className='btn';read.textContent='Releer expediente';read.addEventListener('click',()=>void context.loadStaffClaimDetail(scope.claimId,context.staffClaimsDetail.clientId));section.append(read)}
  return section;
}

export {redactClaim as redactStaffClaimScopeAfterDeniedRead};
