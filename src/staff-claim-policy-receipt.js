import{assertStaffClaimReadCapability}from'./read-access-denied.js';
import{redactStaffClaimScopeAfterDeniedRead}from'./staff-claim-edit.js';
import{retireStaffAssignmentAccess}from'./staff-claim-assignment.js';
import{retireStaffClaimWriteCapabilities}from'./staff-claim-write-capabilities.js';
const fields=['clientScope','claimScope','taskScope','clientContactVisibility','mortgageVisibility','documentAccess','noteAccess'];
const stale=()=>Object.assign(Error('El expediente o la sesión cambió; vuelve a abrir el expediente.'),{name:'AbortError'});
const message='No se pudo verificar el acceso actual al cliente. Se retiraron sus datos privados.';
function receipt(snapshot){if(!Number.isSafeInteger(snapshot.accessPolicyVersion)||snapshot.accessPolicyVersion<0)throw stale();return Object.freeze({version:snapshot.accessPolicyVersion,policy:Object.freeze(Object.fromEntries(fields.map(key=>[key,snapshot.accessPolicy[key]])))})}
export function assertStaffClaimPolicyReceiptCurrent(scope,snapshot){const next=receipt(snapshot);if(!scope.policyReceipt||next.version<scope.policyReceipt.version)throw stale()}
export function seedStaffClaimPolicyReceipt(scope,snapshot){scope.policyReceipt=receipt(snapshot)}
function retireSectionReads(context,scope,snapshot){
 const caps=snapshot.capabilities;let retired=retireStaffClaimWriteCapabilities(context,scope,snapshot);
 if(!caps.includes('claims.assign')&&(context.staffCanAssign||context.staffAssignees?.length||context.staffAssigneeCursor||context.staffCurrentAssigneeId||context.staffAssignmentMessage||context.staffClaimMutationRetry?.kind==='assign'||scope.assignmentMutationToken)){
  retired=true;retireStaffAssignmentAccess(context,scope);
 }
 if(!caps.includes('activity.read')&&(context.staffCanReadActivity||context.staffActivityPage||context.staffActivityLoading||context.staffActivityRetryCursor||context.staffRelationshipHistoryPage||context.staffRelationshipHistoryLoading||context.staffRelationshipHistoryRetryCursor||context.staffRelationshipHistoryMessage||context.staffRelationshipRestoreConfirmation||context.staffRelationshipRestoreBusy||context.staffRelationshipRestoreResult||context.staffRelationshipRestoreReadBlocked||context.staffRelationshipRestoreToken)){
  retired=true;context.redactStaffActivityAfterDeniedRead('El permiso actual no permite leer la actividad. Se retiraron sus datos privados.');
 }
 if(!caps.includes('notes.read')&&(context.staffNotesRead||context.staffNotesPage||context.staffNotesDraft||context.staffNotesConfirmed||context.staffNotesEditingId||context.staffNotesLoading||context.staffNotesSaving||context.staffNotesQuery||scope.noteSource?.record||scope.noteSource?.loading)){
  retired=true;context.clearStaffNotes();
  if(scope.noteSource){scope.noteSource.record=null;scope.noteSource.loading=false;scope.noteSource.error='denied';scope.noteSource.access='unknown'}
 }
 if(!caps.includes('calendar.read')&&(context.staffCalendarRead||context.staffCalendarData||context.staffCalendarPagination||context.staffCalendarLoading||context.staffCalendarSaving||context.staffCalendarPendingMutation||context.staffCalendarFormDraft||context.staffCalendarEditing||context.staffCalendarFormOpen||scope.calendarSource)){
  retired=true;scope.calendarSource=null;context.redactStaffCalendarAfterDeniedRead('El permiso actual no permite leer el calendario. Se retiraron sus datos privados.');
 }
 if(!caps.includes('tasks.read')&&(context.staffTasksRead||context.staffTaskPage||context.staffTaskLoading||context.staffTaskSaving||context.staffTaskChecklist?.items?.length||context.staffTaskChecklist?.form||context.staffTaskChecklist?.editing||context.staffTaskChecklist?.busy||context.staffTaskAssignees?.length||context.staffTaskAssigneesLoading||context.staffTaskFormDraft||context.staffTaskMutationAttempt||context.staffTaskConfirmed||context.staffTaskRecovery||context.staffChecklistConfirmed||context.staffChecklistFormDraft||context.staffCalendarData?.tasks?.length||context.staffCalendarData?.taskCursor||context.staffCalendarPagination?.includeTasks)){
  retired=true;
  // Calendar embeds Tasks under their own read permission. Fence a combined
  // read while retaining independently authorized events and their editor.
  if(context.staffCalendarRead&&(context.staffTasksRead||context.staffCalendarLoading||context.staffCalendarData?.tasks?.length||context.staffCalendarData?.taskCursor||context.staffCalendarPagination?.includeTasks)){
   context.staffCalendarGeneration++;context.staffCalendarLoading=false;
   if(context.staffCalendarData)context.staffCalendarData={...context.staffCalendarData,tasks:[],taskCursor:null};
   if(context.staffCalendarPagination)context.staffCalendarPagination={...context.staffCalendarPagination,generation:context.staffCalendarGeneration,includeTasks:false,busy:{...context.staffCalendarPagination.busy,tasks:false},errors:{...context.staffCalendarPagination.errors,tasks:''}};
  }
  context.redactStaffTasksAfterDeniedRead('El permiso actual no permite leer tareas. Se retiraron sus datos privados.');
 }
 return retired;
}
export async function reconcileStaffClaimPolicyReceipt(context,scope,snapshot){
 if(!scope.current())throw stale();
 const next=receipt(snapshot),previous=scope.policyReceipt;
 if(!previous)throw stale();
 if(next.version<previous.version)throw stale();
 const changed=fields.filter(key=>next.policy[key]!==previous.policy[key]);
 if(next.version===previous.version&&!changed.length){if(retireSectionReads(context,scope,snapshot))context.renderStaffAuthGate();return;}
 scope.policyReceipt=next;
 const unknown=next.version===previous.version||next.version>previous.version+1;
 if(unknown||changed.includes('claimScope')){await redactStaffClaimScopeAfterDeniedRead(context,{status:409},scope);throw stale()}
 if(changed.some(key=>['clientScope','clientContactVisibility','mortgageVisibility','documentAccess'].includes(key)))context.redactStaffClientDossierAfterDeniedRead(message,{preserveClaimDocumentScope:true});
 if(changed.some(key=>['mortgageVisibility','documentAccess'].includes(key))){context.redactStaffDocumentsAfterDeniedRead('El acceso documental cambió. Verifica los permisos.');context.staffDocumentsRead=snapshot.capabilities.includes('documents.read');context.staffClaimDocumentPanelError='Los datos del cliente cambiaron. Vuelve a verificar los documentos del claim.'}
 if(changed.includes('noteAccess')){context.clearStaffNotes();context.staffNotesRead=snapshot.capabilities.includes('notes.read');context.staffNotesWrite=snapshot.capabilities.includes('notes.write');context.staffNotesAccess=snapshot.accessPolicy.noteAccess}
 if(changed.includes('taskScope')){context.redactStaffTasksAfterDeniedRead('El expediente cambió; actualiza la lectura de la cartera.');context.staffTasksRead=snapshot.capabilities.includes('tasks.read');context.staffTasksWrite=snapshot.capabilities.includes('tasks.write')}
 retireSectionReads(context,scope,snapshot);
 context.renderStaffAuthGate();
}

// Capture the exact Core owner; a late observer never discovers a replacement.
export function createStaffClaimPolicyObserver(context,{current,agencyId,clientId,claimId}){
 const core=context.staffClaimDetailReadIdentity,auth=context.staffAuthSession.snapshot;
 const coreCurrent=()=>Boolean(core&&context.staffClaimDetailReadIdentity===core&&core.current()&&context.staffAuthSession.snapshot===auth&&core.auth===auth&&core.agencyId===agencyId&&core.clientId===clientId&&core.claimId===claimId&&core.role===(auth.selectedAgency?.role??auth.selectedAgency?.roleLabel)&&core.actorId===auth.selectedAgency?.membershipId);
 const valid=()=>typeof current==='function'&&current()&&coreCurrent();
 if(!valid())throw stale();
 return async snapshot=>{
  if(!valid()||snapshot.role!==core.role)throw stale();
  assertStaffClaimPolicyReceiptCurrent(core,snapshot);
  try{assertStaffClaimReadCapability(snapshot)}catch(error){await redactStaffClaimScopeAfterDeniedRead(context,error,core);throw error}
  await reconcileStaffClaimPolicyReceipt(context,core,snapshot);
  if(!coreCurrent())throw stale();
  if(!snapshot.capabilities.includes('clients.read')&&(context.staffClientCanRead||context.staffClientProfile))context.redactStaffClientDossierAfterDeniedRead(message,{preserveClaimDocumentScope:true});
  if(!snapshot.capabilities.includes('documents.read')&&(context.staffDocumentsRead||context.staffClaimDocumentPanel||context.staffClaimDocumentPanelLoading||Object.keys(context.staffPolicyDrafts??{}).length||context.staffClientRecords?.policyDocuments||context.staffClientRecords?.claimDocuments))context.redactStaffDocumentsAfterDeniedRead('El permiso actual no permite leer documentos. Se retiraron sus datos privados.');
 };
}
