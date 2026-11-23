import {createClientUpdateFlow} from './client-update-flow.js';
import {createClientUpdateJournal} from './client-update-journal.js';
import {staffClaimCustomValuesPending} from './staff-claim-custom-values-state.js';
import {staffTaskMutationPending} from './staff-task-mutation-state.js';
import {relationshipRestorePending} from './staff-relationship-restore-state.js';
import {staffNotesMutationPending} from './staff-notes-state.js';
import {hasPendingStaffMortgageMutation} from './staff-mortgage-context.js';
import {captureStaffClaimMutationScope} from './staff-claim-assignment.js';
import {redactStaffClaimScopeAfterDeniedRead} from './staff-claim-edit.js';
import {prepareClientProfileUpdateAttempt} from './client-profile-update-attempt.js';
import {readAccessDenied} from './read-access-denied.js';
const forms=new WeakMap();
const updateOptions=context=>({...context.clientUpdateOptions,getContext:()=>context.staffAuthSession.snapshot});
const updatePending=context=>createClientUpdateJournal(updateOptions(context)).pending();
const partial='El perfil se guardó, pero no se pudo actualizar toda la vista. Relee el expediente; no repitas el guardado.';
const stale='El perfil o la sesión cambió. Relee el expediente antes de guardar.';
const pageError=()=>({items:[],nextCursor:null,error:'El nombre del cliente cambió; actualiza la lectura de la cartera.'});
function invalidateNames(context){context.staffClientRecordsGeneration++;context.staffClientRecordsLoading=false;context.staffClientRecordMoreLoading='';context.staffClaimsPage=pageError();context.staffClaimsCursors=[null];if(context.staffClientRecords?.claims)context.staffClientRecords={...context.staffClientRecords,claims:null};if(context.staffClientRecordErrors)context.staffClientRecordErrors={...context.staffClientRecordErrors,claims:'Actualiza los claims del cliente para consultar el nombre vigente.'}}
function scopeFor(context,clientId){const base=captureStaffClaimMutationScope(context),token={generation:context.staffClientGeneration};return{...base,clientId,token,current:()=>base.current()&&context.staffClaimsDetail?.clientId===clientId&&context.staffClientGeneration===token.generation}}
function sameAttempt(attempt,scope,version){return attempt&&attempt.auth===scope.auth&&attempt.claimId===scope.claimId&&attempt.claimGeneration===scope.generation&&attempt.clientId===scope.clientId&&attempt.clientGeneration===scope.token.generation&&attempt.version===version&&attempt.agencyId===scope.agencyId&&attempt.actorId===scope.actorId&&attempt.role===scope.role}
function hideProfile(context,error,scope){if(!scope.current())return;context.staffClientGeneration++;scope.token.generation=context.staffClientGeneration;context.clearStaffClientRecords();context.staffClientProfile=null;context.staffClientCanRead=false;context.staffClientCanWrite=false;context.staffClientLoading=false;context.staffClientReadBlocked=true;context.staffClientProfileDraft=null;context.staffClientError=error.message;context.renderStaffAuthGate()}
function readName(form){const name=String(form.elements.namedItem('displayName')?.value||'').trim();if(!name||name.length>200)throw new TypeError('El nombre del cliente debe tener entre 1 y 200 caracteres.');return name}
async function refresh(context,client,scope,version,{conflict=false}={}){
 const current=()=>scope.current()&&context.staffCapabilitiesVerified;
 if(!current())return;
 const claimVersion=context.staffClaimsDetail.version,filters={q:context.staffClaimsQuery,status:context.staffClaimsStatus,sort:context.staffClaimsSort};
 const load=(job,kind)=>Promise.resolve().then(()=>{if(!current())throw Error(stale);return job()}).catch(async error=>{if(current()&&readAccessDenied(error)){if(kind==='profile'&&error.status!==401)hideProfile(context,error,scope);else await redactStaffClaimScopeAfterDeniedRead(context,error,scope)}throw error});
 const [profile,detail,page]=await Promise.allSettled([load(()=>client.readClient(scope.clientId),'profile'),load(()=>client.read(scope.claimId),'claim'),load(()=>client.list({cursor:null,...filters}),'claims')]);
 if(!current())return;
 const failures=[];const nameBeforeRead=context.staffClaimsDetail.clientName;
 const validProfile=context.staffClientCanRead&&profile.status==='fulfilled'&&profile.value?.id===scope.clientId&&profile.value.version>=(conflict?version+1:version)&&Number.isSafeInteger(profile.value.version)&&(conflict||profile.value.version>version||profile.value.displayName===context.staffClientProfile?.displayName);
 if(validProfile){context.staffClientProfile=profile.value;context.staffClientError='';context.staffClaimsDetail={...context.staffClaimsDetail,clientName:profile.value.displayName}}else failures.push('profile');
 const expectedName=validProfile?profile.value.displayName:nameBeforeRead;
 const validDetail=(!conflict||validProfile)&&detail.status==='fulfilled'&&detail.value?.id===scope.claimId&&detail.value.clientId===scope.clientId&&detail.value.version>=claimVersion&&detail.value.clientName===expectedName;
 if(validDetail)context.staffClaimsDetail=detail.value;else failures.push('claim');
 const sameFilters=filters.q===context.staffClaimsQuery&&filters.status===context.staffClaimsStatus&&filters.sort===context.staffClaimsSort;
 if(sameFilters){const validPage=(!conflict||validProfile)&&page.status==='fulfilled'&&Array.isArray(page.value?.items)&&page.value.items.every(item=>item.clientId!==scope.clientId||item.clientName===expectedName);context.staffClaimsPage=validPage?page.value:pageError();if(!validPage)failures.push('page')}else failures.push('filters');
 context.staffClientReadBlocked=failures.length>0;context.staffClientMessage=conflict?validProfile?'El perfil cambió en otra sesión. Se cargó la versión actual; revisa el nombre antes de guardar.':'El perfil cambió; no se pudo verificar la versión actual. Relee el expediente.':failures.length?partial:'Perfil confirmado. El Claim y la cartera muestran el nombre vigente.';
 if(validProfile&&conflict)context.staffClientProfileDraft=null;
}
export async function saveStaffClientProfileWithContext(context,form){
 const bound=forms.get(form);
 if(!bound||form.isConnected===false||!bound.scope.current()||!context.staffCapabilitiesVerified||!context.staffClientCanRead||!context.staffClientCanWrite||!context.staffClientProfile||context.staffClientSaving||context.staffClientReadBlocked||context.staffClaimsSaving||context.staffClaimEditAttempt||context.staffWorkflowMutation||context.staffClaimMutationRetry||hasPendingStaffMortgageMutation(context.staffMortgageRecords)||staffNotesMutationPending(context)||(relationshipRestorePending(context)||(staffTaskMutationPending(context)||staffClaimCustomValuesPending(context))))return;
 const scope=scopeFor(context,context.staffClientProfile.id),version=context.staffClientProfile.version;
 if(!scope.current()||bound.version!==version){context.staffClientMessage=stale;context.renderStaffAuthGate();return}
 let attempt=context.staffClientUpdateAttempt;
 if(attempt&&!sameAttempt(attempt,scope,version)){context.staffClientUpdateAttempt=null;context.staffClientMessage=stale;context.renderStaffAuthGate();return}
 if(!attempt&&updatePending(context)){context.staffClientMessage='Resuelve la actualización pendiente del cliente antes de editar.';context.renderStaffAuthGate();return}
 if(!attempt){try{if(!form.reportValidity())return;const fields=Object.freeze({displayName:readName(form)}),key=prepareClientProfileUpdateAttempt(null,{agencyId:scope.agencyId,actorId:scope.actorId,role:scope.role,clientId:scope.clientId,version,fields});attempt={...key,auth:scope.auth,claimId:scope.claimId,claimGeneration:scope.generation,clientGeneration:scope.token.generation,fields};context.staffClientUpdateAttempt=attempt}catch(error){context.staffClientMessage=error.message;context.renderStaffAuthGate();return}}
 const current=()=>scope.current()&&context.staffCapabilitiesVerified&&context.staffClientCanWrite&&context.staffClientCanRead;
 let dispatched=false,confirmed=false,client;
 context.staffClientSaving=true;context.staffClientError='';context.staffClientMessage='Guardando nombre del cliente…';context.renderStaffAuthGate();
 try{
  client=await context.staffClaimsClientForSession();if(!current())return;if(context.staffClientProfile?.version!==version){context.staffClientReadBlocked=true;context.staffClientMessage=stale;return}
  attempt.flow??=createClientUpdateFlow({...updateOptions(context),current});
  dispatched=true;const changed=await attempt.flow.write(client,{clientId:scope.clientId,version,fields:attempt.fields,key:attempt.idempotencyKey});confirmed=true;attempt.flow.dispose();
  if(context.staffClientUpdateAttempt===attempt)context.staffClientUpdateAttempt=null;
  if(!scope.current()||!context.staffCapabilitiesVerified)return;
  context.staffClientGeneration++;scope.token.generation=context.staffClientGeneration;context.staffClientLoading=false;context.staffClientProfile=changed;context.staffClientProfileDraft=null;context.staffClientReadBlocked=true;
  context.staffClaimsDetail={...context.staffClaimsDetail,clientName:changed.displayName};invalidateNames(context);
  context.staffClientMessage='El perfil se guardó; actualizando las lecturas…';context.renderStaffAuthGate();
  await refresh(context,client,scope,changed.version);
 }catch(error){
  if(!scope.current())return;
  if(confirmed){context.staffClientMessage=partial;return}
  const ambiguous=dispatched&&context.retryableMutationOutcome(error);
  if(!ambiguous&&context.staffClientUpdateAttempt===attempt)context.staffClientUpdateAttempt=null;
  context.staffClientMessage=ambiguous?'La respuesta del perfil pudo perderse. Reintenta la misma operación sin cambiar el nombre.':error.message;
  if(error.status===401){await redactStaffClaimScopeAfterDeniedRead(context,error,scope);return}
  if(error.status===403){context.staffClientCanWrite=false;return}
  if(error.status===404){hideProfile(context,error,scope);return}
  if(error.status===412){context.staffClientReadBlocked=true;invalidateNames(context);context.staffClientMessage='El perfil cambió; actualizando la lectura…';context.renderStaffAuthGate();await refresh(context,client,scope,version,{conflict:true})}
 }finally{if(!dispatched&&context.staffClientUpdateAttempt===attempt)context.staffClientUpdateAttempt=null;if(scope.current()){context.staffClientSaving=false;context.renderStaffAuthGate()}}
}
export async function loadStaffClientProfileWithContext(context){
 const clientId=context.staffClaimsSelectedClientId;
 if(!context.staffCapabilitiesVerified||!context.staffClientCanRead||!clientId||context.staffClientSaving||context.staffClientUpdateAttempt||context.staffClaimsDetail?.clientId!==clientId||hasPendingStaffMortgageMutation(context.staffMortgageRecords)||staffNotesMutationPending(context)||(relationshipRestorePending(context)||(staffTaskMutationPending(context)||staffClaimCustomValuesPending(context))))return;
 context.staffClientGeneration++;const scope=scopeFor(context,clientId),previous=context.staffClientProfile?.id===clientId?context.staffClientProfile:null;
 context.staffClientLoading=true;context.staffClientError='';context.renderStaffAuthGate();
 const current=()=>scope.current()&&context.staffCapabilitiesVerified&&context.staffClientCanRead;
 try{const client=await context.staffClaimsClientForSession();if(!current())return;const profile=await client.readClient(clientId);if(!current())return;if(previous&&profile.version<previous.version)throw Error('El perfil leído tiene una versión anterior. Relee el expediente.');context.staffClientProfile=profile;context.staffClientLoading=false;context.staffClientUpdateAttempt=null;context.staffClientProfileDraft=null;if(context.staffClaimsDetail.clientName!==profile.displayName){context.staffClaimsDetail={...context.staffClaimsDetail,clientName:profile.displayName};invalidateNames(context)}if(!context.staffClientReadBlocked)context.staffClientMessage='';}
 catch(error){if(!scope.current())return;if(readAccessDenied(error)){if(error.status===401)await redactStaffClaimScopeAfterDeniedRead(context,error,scope);else hideProfile(context,error,scope)}else{context.staffClientProfile=previous;context.staffClientError=error.message}}
 finally{if(scope.current()){context.staffClientLoading=false;context.renderStaffAuthGate()}}
}
export function renderStaffClientProfileEdit(context){
 const root=document.createElement('section'),note=text=>{const p=document.createElement('p');p.className='ocs-staff-auth-note';p.setAttribute('role','status');p.textContent=text;root.append(p)};
 if(!context.staffCapabilitiesVerified||!context.staffClientCanRead||!context.staffClientCanWrite){note(context.staffClientMessage||'Tu rol puede consultar este perfil, pero no editarlo.');return root}
 const scope=scopeFor(context,context.staffClientProfile.id),version=context.staffClientProfile.version;
 if(!scope.current()){note(stale);return root}
 const pending=sameAttempt(context.staffClientUpdateAttempt,scope,version)?context.staffClientUpdateAttempt:null,draft=context.staffClientProfileDraft;
 const sameDraft=draft&&draft.auth===scope.auth&&draft.claimId===scope.claimId&&draft.clientId===scope.clientId&&draft.claimGeneration===scope.generation&&draft.clientGeneration===scope.token.generation;
 const outdated=sameDraft&&draft.version!==version;
 const durableBlocked=!pending&&updatePending(context);
 const form=document.createElement('form');form.className='ocs-staff-client-edit';forms.set(form,{scope,version:outdated?draft.version:version});const label=document.createElement('label');label.textContent='Nombre del cliente';const input=document.createElement('input');input.type='text';input.name='displayName';input.required=true;input.maxLength=200;input.value=pending?.fields.displayName||(sameDraft?draft.value:context.staffClientProfile.displayName);input.disabled=Boolean(durableBlocked||pending||outdated||context.staffClientSaving||context.staffClientReadBlocked||context.staffClaimsSaving||context.staffClaimEditAttempt||context.staffWorkflowMutation||context.staffClaimMutationRetry||hasPendingStaffMortgageMutation(context.staffMortgageRecords)||staffNotesMutationPending(context)||(relationshipRestorePending(context)||(staffTaskMutationPending(context)||staffClaimCustomValuesPending(context))));label.append(input);
 const save=document.createElement('button');save.type='submit';save.className='btn primary';save.disabled=Boolean(durableBlocked||outdated||context.staffClientSaving||context.staffClientReadBlocked||context.staffClaimsSaving||context.staffClaimEditAttempt||context.staffWorkflowMutation||context.staffClaimMutationRetry||hasPendingStaffMortgageMutation(context.staffMortgageRecords)||staffNotesMutationPending(context)||(relationshipRestorePending(context)||(staffTaskMutationPending(context)||staffClaimCustomValuesPending(context))));save.textContent=context.staffClientSaving?'Guardando…':pending?'Reintentar guardado del perfil':'Guardar nombre';form.append(label,save);form.addEventListener('input',()=>{if(!scope.current()||pending||outdated||context.staffClientSaving||context.staffClientProfile?.version!==version)return;context.staffClientProfileDraft={auth:scope.auth,claimId:scope.claimId,clientId:scope.clientId,claimGeneration:scope.generation,clientGeneration:scope.token.generation,version,value:input.value}});form.addEventListener('submit',event=>{event.preventDefault();void context.saveStaffClientProfile(form)});root.append(form);
 if(durableBlocked)note('Resuelve la actualización pendiente del cliente antes de editar.');if(outdated)note(stale);if(context.staffClientMessage)note(context.staffClientMessage);if(context.staffClientError)note(context.staffClientError);
 if(!context.staffClientSaving&&!hasPendingStaffMortgageMutation(context.staffMortgageRecords)&&!staffNotesMutationPending(context)&&!(relationshipRestorePending(context)||(staffTaskMutationPending(context)||staffClaimCustomValuesPending(context)))){const read=document.createElement('button');read.type='button';read.className='btn';read.textContent='Releer expediente';read.addEventListener('click',()=>void context.loadStaffClaimDetail(scope.claimId,scope.clientId));root.append(read)}return root;
}
