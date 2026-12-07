import {staffClaimCommandPending} from './staff-claim-command-session.js';
import{seedStaffClaimPolicyReceipt,reconcileStaffClaimPolicyReceipt,assertStaffClaimPolicyReceiptCurrent}from'./staff-claim-policy-receipt.js';
import{staffClaimWriteCapabilityAllowed}from'./staff-claim-write-capabilities.js';
import{assertStaffClaimReadCapability,assertStaffDocumentReadCapability}from'./read-access-denied.js';
import{loadStaffPortalRequestSource}from'./staff-portal-request-source.js';
import{loadStaffNoteSourceWithContext}from'./staff-notes-reader.js';
import{loadStaffCalendarSource}from'./staff-calendar-source.js';
import {staffClaimCustomValuesPending} from './staff-claim-custom-values-state.js';
import {staffTaskMutationPending} from './staff-task-mutation-state.js';
import {redactStaffClaimScopeAfterDeniedRead} from './staff-claim-edit.js';
import {staffNotesMutationPending} from './staff-notes-state.js';
import {hasPendingStaffMortgageMutation} from './staff-mortgage-context.js';
import {relationshipRestorePending} from './staff-relationship-restore-state.js';
const flags={staffClaimsCanWrite:'claims.write',staffClaimsCanReopen:'claims.reopen',staffClientCanRead:'clients.read',staffClientCanWrite:'clients.write',staffDocumentsRead:'documents.read',staffDocumentsWrite:'documents.write',staffDocumentsExtract:'documents.extract',staffDocumentsReviewExtraction:'documents.review_extraction',staffNotesRead:'notes.read',staffNotesWrite:'notes.write',staffCanAssign:'claims.assign',staffCanReadActivity:'activity.read',staffCanReadWorkflow:'claims.read',staffTasksRead:'tasks.read',staffTasksWrite:'tasks.write',staffTasksReopen:'tasks.reopen',staffCalendarRead:'calendar.read',staffCalendarWrite:'calendar.write'};
export function captureStaffReadIdentity(context) {
  return captureIdentity(context, false);
}
// The legacy portfolio loader has one explicit exception: a verified agency
// profile publication replaces its immutable snapshot without changing the
// membership identity. No other reader inherits that continuity.
export function captureStaffPortfolioReadIdentity(context) {
  return captureIdentity(context, true);
}
function captureIdentity(context, allowProfilePublication) {
  const session=context.staffAuthSession,auth=session.snapshot,selected=auth.selectedAgency;
  const agencyId=selected?.agencyId,actorId=selected?.membershipId,role=selected?.role??selected?.roleLabel,mode=auth.mode;
  if(mode!=='workspace-unavailable'||!agencyId||!actorId||!role)return null;
  if(typeof session.isCurrentIdentitySnapshot==='function'&&!session.isCurrentIdentitySnapshot(auth))return null;
  const sharesIdentity=typeof session.sharesCurrentIdentitySnapshot==='function'
    ? session.sharesCurrentIdentitySnapshot.bind(session)
    : (left,right)=>left===right;
  return {
    auth, agencyId, actorId, role, mode,
    current: () => {
      if (context.staffAuthSession !== session) return false;
      const latest = session.snapshot;
      const latestSelected = latest?.selectedAgency;
      const snapshotCurrent = latest===auth || allowProfilePublication&&sharesIdentity(auth,latest);
      const identityCurrent=typeof session.isCurrentIdentitySnapshot!=='function'||session.isCurrentIdentitySnapshot(latest);
      return snapshotCurrent && identityCurrent && latest?.mode === mode
        && latestSelected === selected
        && latestSelected?.agencyId === agencyId
        && latestSelected?.membershipId === actorId
        && (latestSelected?.role ?? latestSelected?.roleLabel) === role;
    },
  };
}
export function hasPendingStaffClaimWork(context,{ignoreCustomValues=false,ignoreTemplateArtifacts=false,ignoreDocumentCreation=false,ignoreFamilyReview=false}={}){return context.staffAuthGate?._claimMitigationDocuments?.blocked()||(!ignoreFamilyReview&&context.staffClaimDocumentPanel?.familyReviewBlocked)|| (!ignoreDocumentCreation&&context.staffClaimDocumentPanel?.metadataBlocked)||staffClaimCommandPending(context)||(!ignoreTemplateArtifacts&&context.staffClaimDocumentPanel?.artifactBlocked)||(!ignoreCustomValues&&staffClaimCustomValuesPending(context))|| staffTaskMutationPending(context)||context.staffClaimsSaving||context.staffClaimEditAttempt||context.staffClientSaving||context.staffClientUpdateAttempt||context.staffWorkflowMutation||context.staffClaimMutationRetry||staffNotesMutationPending(context)||hasPendingStaffMortgageMutation(context.staffMortgageRecords)||relationshipRestorePending(context)}
function disable(context){for(const key of Object.keys(flags))context[key]=false;context.staffCapabilitiesVerified=false;context.clearStaffNotes();context.staffClaimDocumentPanel?.dispose?.();context.staffClaimDocumentPanel=null;context.staffClaimDocumentPanelLoading=false;}
function scopedClient(client,current,role,context,scope){const stale=()=>Object.assign(Error('El expediente o la sesión cambió; vuelve a abrir el expediente.'),{name:'AbortError',status:401});return Object.freeze(Object.fromEntries(Object.keys(client).map(key=>[key,typeof client[key]==='function'?async(...args)=>{if(!current())throw stale();if(staffClaimCustomValuesPending(context)&&!key.startsWith('read')&&!['list','capabilities','accessPolicy','documentHistory','documentVersions','documentFamilyReviews'].includes(key))throw Object.assign(Error('La edición de campos sigue pendiente.'),{status:409});const snapshot=key==='capabilities'||key==='accessPolicy';const value=snapshot?await client.readCapabilitiesSnapshot():await client[key](...(['documentCreation','documentHistory','documentVersions','documentFamilyReviews'].includes(key)?[{current:()=>current()&&typeof args[0]?.current==='function'&&args[0].current()===true,...(key==='documentFamilyReviews'?{membershipId:context.staffAuthSession.snapshot.selectedAgency.membershipId,writable:()=>current()&&role==='agency_admin'&&!staffClaimCustomValuesPending(context)&&typeof args[0]?.writable==='function'&&args[0].writable()===true}:{}),...(key==='documentVersions'?{writable:()=>current()&&!staffClaimCustomValuesPending(context)&&staffClaimWriteCapabilityAllowed(context,'documents.write')&&typeof args[0]?.writable==='function'&&args[0].writable()===true}:{})}]:args));if(!current()||(snapshot||key==='readCapabilitiesSnapshot')&&value.role!==role)throw stale();if(snapshot||key==='readCapabilitiesSnapshot'){assertStaffClaimPolicyReceiptCurrent(scope,value);assertStaffClaimReadCapability(value);await reconcileStaffClaimPolicyReceipt(context,scope,value);if(!value.capabilities.includes('clients.read'))context.redactStaffClientDossierAfterDeniedRead('No se pudo verificar el acceso actual al cliente. Se retiraron sus datos privados.',{preserveClaimDocumentScope:true});if(!current())throw stale();}return snapshot?key==='capabilities'?value.capabilities:value.accessPolicy:value}:client[key]])))}
function invalidateDocuments(context,scope){
  context.invalidateLocalClaimLinkedReadModels({agencyId:scope.agencyId,clientId:scope.clientId,claimId:scope.claimId,kind:'documents'});
  context.staffClientRecordsGeneration++;context.staffClientRecordsLoading=false;context.staffClientRecordMoreLoading='';
  if(context.staffClientRecords)context.staffClientRecords={...context.staffClientRecords,policyDocuments:null,claimDocuments:null};
  context.staffClientRecordErrors={...context.staffClientRecordErrors,policyDocuments:'Los documentos cambiaron. Actualiza la lectura.',claimDocuments:'Los documentos cambiaron. Actualiza la lectura.'};
}
async function documents(context,client,scope,version,sourceDocumentId=null){
  const documentGeneration=context.staffDocumentReadGeneration??0,documentCurrent=()=>scope.current()&&(context.staffDocumentReadGeneration??0)===documentGeneration;
  context.staffClaimDocumentPanelLoading=true;context.staffClaimDocumentPanelError='';context.renderStaffAuthGate();
  let phase='record';
  try{
    const record=await client.readClaimDocumentContext(scope.claimId,scope.clientId);if(!documentCurrent()||!context.staffCapabilitiesVerified||!context.staffDocumentsRead)return;
    if(record.version!==version||context.staffClaimsDetail.version!==version){context.staffClaimDocumentPanelError='El expediente cambió mientras se preparaban documentos. Relee el expediente.';return;}
    phase='import';const module=await context.loadStaffClaimDocumentModule();if(!documentCurrent()||!context.staffCapabilitiesVerified||!context.staffDocumentsRead)return;
    if(context.staffClaimsDetail.version!==version){context.staffClaimDocumentPanelError='El expediente cambió mientras se preparaban documentos. Relee el expediente.';return;}
    let panel;const current=()=>documentCurrent()&&context.staffCapabilitiesVerified&&context.staffDocumentsRead&&context.staffClaimDocumentPanel===panel;
    const lease=scopedClient(client,current,scope.role,context,scope);
    panel=module.createStaffClaimDocumentPanel({client:lease,claimId:scope.claimId,clientId:scope.clientId,policyholderIds:record.policyholderIds,artifactContext:{getContext:()=>context.staffAuthSession.snapshot,getClaim:()=>context.staffClaimsDetail,current,getStorage:()=>globalThis.sessionStorage,familyPeerPending:()=>hasPendingStaffClaimWork(context,{ignoreFamilyReview:true}),creationPeerPending:()=>hasPendingStaffClaimWork(context,{ignoreDocumentCreation:true}),openCreationClaim:(id,clientId)=>current()?context.loadStaffClaimDetail(id,clientId):false,peerPending:()=>hasPendingStaffClaimWork(context,{ignoreTemplateArtifacts:true}),onStateChanged:()=>context.renderStaffAuthGate()},translate:value=>context.translatePortalPreviewText(value,context.uiLanguage),language:()=>context.uiLanguage,
      writeCapabilityAllowed:capability=>scope.current()&&staffClaimWriteCapabilityAllowed(context,capability),
      onDocumentsChanged:()=>{if(current())invalidateDocuments(context,scope)},
      onClaimUpdated:claim=>{if(!current()||claim.id!==scope.claimId||claim.clientId&&claim.clientId!==scope.clientId||!Number.isSafeInteger(claim.version)||claim.version<context.staffClaimsDetail.version)return;invalidateDocuments(context,scope);context.staffClaimsDetail={...context.staffClaimsDetail,...claim};context.staffClaimsPage={items:[],nextCursor:null,error:'El expediente cambió; actualiza la cartera.'};context.staffClaimsCursors=[null];context.staffWorkflowGeneration++;context.staffWorkflowState=null;context.staffWorkflowLoading=false;context.staffWorkflowError='El expediente cambió; relee el flujo.';context.refreshStaffActivity();context.renderStaffAuthGate()},
      onAuthError:async error=>{if(!current())return;if(error?.status===403&&error.claimReadDenied===true){context.staffCapabilitiesVerified=false;await redactStaffClaimScopeAfterDeniedRead(context,error,scope);return}if(error?.status===403&&error.documentsReadDenied===true){context.redactStaffDocumentsAfterDeniedRead(error.message);return}context.staffCapabilitiesVerified=false;await redactStaffClaimScopeAfterDeniedRead(context,error?.status===401?error:{status:401},scope)}
    });
    if(!documentCurrent()||!context.staffDocumentsRead){panel?.dispose?.();return;}context.staffClaimDocumentPanel=panel;
    if(sourceDocumentId){context.renderStaffAuthGate();if(current())await panel.openSource(sourceDocumentId);}
  }catch(error){if(documentCurrent()){if(phase==='record'&&[401,403,404].includes(error.status)){context.staffCapabilitiesVerified=false;await redactStaffClaimScopeAfterDeniedRead(context,error,scope);}else context.staffClaimDocumentPanelError=phase==='import'?'No se pudo cargar el módulo documental.':error.message;}}
  finally{if(documentCurrent()){context.staffClaimDocumentPanelLoading=false;context.renderStaffAuthGate()}}
}
// Rebuild only the retired document projection; Claim inputs and other sections
// retain their owner/version. Fresh permissions and exact context precede imports.
export async function reloadStaffClaimDocumentsWithContext(context){
 const scope=context.staffClaimDetailReadIdentity,version=context.staffClaimsDetail?.version;let epoch=context.staffDocumentReadGeneration??0;
 if(!scope?.current()||!context.staffCapabilitiesVerified||!Number.isSafeInteger(version)||context.staffClaimDocumentPanel||context.staffClaimDocumentPanelLoading||hasPendingStaffClaimWork(context))return false;
 const current=()=>scope.current()&&(context.staffDocumentReadGeneration??0)===epoch&&context.staffClaimsDetail?.version===version;
 context.staffClaimDocumentPanelLoading=true;context.staffClaimDocumentPanelError='';context.renderStaffAuthGate();
 try{
  const client=await context.staffClaimsClientForSession();if(!current())return false;
  const snapshot=await client.readCapabilitiesSnapshot();if(!current())return false;
  if(snapshot.role!==scope.role)throw Object.assign(Error('El expediente o la sesión cambió; vuelve a abrir el expediente.'),{status:401});
  assertStaffClaimPolicyReceiptCurrent(scope,snapshot);assertStaffClaimReadCapability(snapshot);
  if(!snapshot.capabilities.includes('clients.read'))context.redactStaffClientDossierAfterDeniedRead('No se pudo verificar el acceso actual al cliente. Se retiraron sus datos privados.',{preserveClaimDocumentScope:true});
  await reconcileStaffClaimPolicyReceipt(context,scope,snapshot);if(!scope.current()||context.staffClaimsDetail?.version!==version)return false;epoch=context.staffDocumentReadGeneration??0;if(!current())return false;assertStaffDocumentReadCapability(snapshot);context.staffDocumentsRead=true;
  await documents(context,client,scope,version);return current()&&Boolean(context.staffClaimDocumentPanel);
 }catch(error){
  if(!current())return false;
  if(error.status===401||error.claimReadDenied===true){context.staffCapabilitiesVerified=false;await redactStaffClaimScopeAfterDeniedRead(context,error,scope);return false;}
  if(error.status===403&&error.documentsReadDenied===true){context.redactStaffDocumentsAfterDeniedRead(error.message);return false;}
  context.staffClaimDocumentPanelError='No se pudieron verificar los documentos. Reintenta la lectura o vuelve a abrir el expediente.';return false;
 }finally{if(current()){context.staffClaimDocumentPanelLoading=false;context.renderStaffAuthGate()}}
}
export async function loadStaffClaimDetailWithContext(context,claimId,clientId,{sourceDocumentId=null,sourceCalendarEventId=null,sourceNoteId=null,sourcePortalRequestId=null}={}){
  if(sourceDocumentId!==null&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sourceDocumentId))throw new TypeError('A valid source document is required.');
  if(sourceCalendarEventId!==null&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sourceCalendarEventId))throw new TypeError('A valid Calendar source is required.');
  if(sourceNoteId!==null&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sourceNoteId))throw new TypeError('A valid note source is required.');
  if(sourcePortalRequestId!==null&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sourcePortalRequestId))throw new TypeError('A valid Portal request source is required.');
  const who=captureStaffReadIdentity(context);if(!who||!claimId||!clientId)return;
  if(context.staffClaimsRequestedClaimId===claimId&&context.staffClaimsSelectedClientId===clientId&&hasPendingStaffClaimWork(context)&&(!context.staffClaimDetailReadIdentity||context.staffClaimDetailReadIdentity.current()))return;
  const generation=context.beginStaffClaimDetailRead(claimId,clientId);
  const owner=()=>who.current()&&context.staffClaimsGeneration===generation&&context.staffClaimsRequestedClaimId===claimId&&context.staffClaimsSelectedClientId===clientId;
  const scope={...who,claimId,clientId,generation,pending:()=>hasPendingStaffClaimWork(context),current:()=>owner()&&(!context.staffClaimsDetail||context.staffClaimsDetail.id===claimId&&context.staffClaimsDetail.clientId===clientId)};
  context.staffClaimDetailReadIdentity=scope;
  try{
    const client=await context.staffClaimsClientForSession();if(!scope.current())return;
    const detail=await client.read(claimId,clientId);if(!scope.current())return;
    if(detail.id!==claimId||detail.clientId!==clientId)throw Error('El resumen no pertenece al expediente solicitado.');
    context.staffClaimsDetail=detail;
    let snapshot;
    try{snapshot=await client.readCapabilitiesSnapshot();if(!scope.current())return;}
    catch(error){if(!scope.current())return;if([401,403,404].includes(error.status)){context.staffCapabilitiesVerified=false;await redactStaffClaimScopeAfterDeniedRead(context,error,scope);return;}disable(context);context.staffClaimsEditMessage='No se pudo confirmar el permiso; el expediente permanece en solo lectura.';return;}
    if(snapshot.role!==who.role||!snapshot.capabilities.includes('claims.read')){context.staffCapabilitiesVerified=false;await redactStaffClaimScopeAfterDeniedRead(context,{status:snapshot.role!==who.role?401:403,message:'El permiso del expediente cambió; verifica la sesión.'},scope);return;}
    scope.mitigationDocumentsAllowed=['claims.read','documents.read','documents.publish','mitigation_shares.manage'].every(k=>snapshot.capabilities.includes(k));seedStaffClaimPolicyReceipt(scope,snapshot);scope.mitigationSharesAllowed=snapshot.capabilities.includes('mitigation_shares.manage');scope.mitigationRequestsAllowed=snapshot.capabilities.includes('mitigation_requests.read');
    for(const[key,capability]of Object.entries(flags))context[key]=snapshot.capabilities.includes(capability);
    context.staffNotesAccess=snapshot.accessPolicy.noteAccess;context.staffCapabilitiesVerified=true;context.staffClaimsLoading=false;context.renderStaffAuthGate();
    const fanout=[['staffCanReadWorkflow','loadStaffWorkflow'],['staffCanReadActivity','loadStaffActivity'],['staffCanReadActivity','loadStaffRelationshipHistory'],['staffCanAssign','loadStaffAssignees'],['staffTasksRead','loadStaffTasks'],['staffTasksWrite','loadStaffTaskAssignees'],['staffCalendarRead','loadStaffClaimCalendar'],['staffClientCanRead','loadStaffClientProfile']];
    let calendarReady=Promise.resolve();for(const[flag,method]of fanout){if(!scope.current()||!context.staffCapabilitiesVerified)break;if(context[flag]){const reading=Promise.resolve().then(()=>{if(scope.current()&&context.staffCapabilitiesVerified&&context[flag])return context[method]();}).catch(()=>{if(scope.current()){context.staffClaimsEditMessage='No se pudo completar una lectura del expediente. Reintenta la sección afectada.';context.renderStaffAuthGate();}});if(method==='loadStaffClaimCalendar')calendarReady=reading;}}
    if(context.staffDocumentsRead)await documents(context,client,scope,detail.version,sourceDocumentId);
    if(sourcePortalRequestId&&scope.current()&&context.staffCapabilitiesVerified)await loadStaffPortalRequestSource(context,sourcePortalRequestId);
    if(sourceNoteId&&scope.current()&&context.staffCapabilitiesVerified&&context.staffNotesRead)await loadStaffNoteSourceWithContext(context,sourceNoteId);
    if(sourceCalendarEventId){await calendarReady;if(scope.current()&&context.staffCapabilitiesVerified&&context.staffCalendarRead)await loadStaffCalendarSource(context,sourceCalendarEventId);}
  }catch(error){if(!scope.current())return;if([401,403,404].includes(error.status)){context.staffCapabilitiesVerified=false;await redactStaffClaimScopeAfterDeniedRead(context,error,scope);return;}context.staffClaimsError=error.message;}
  finally{if(owner()){context.staffClaimsLoading=false;context.renderStaffAuthGate()}}
}
