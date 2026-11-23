import {staffNotesMutationPending,visibleStaffNoteConfirmation} from './staff-notes-state.js';
import {captureStaffClaimMutationScope} from './staff-claim-assignment.js';
import {redactStaffClaimScopeAfterDeniedRead} from './staff-claim-edit.js';
import{createStaffClaimCapabilityClient}from'./staff-claim-capability-client.js';
import{createStaffClaimPolicyObserver}from'./staff-claim-policy-receipt.js';
const knownAccess = context => ['standard_only', 'all'].includes(context.staffNotesAccess);
const allowed = context => context.staffCapabilitiesVerified && context.staffNotesRead && knownAccess(context);
const pending = staffNotesMutationPending;
export function captureStaffNotesScope(context) {
  const base = captureStaffClaimMutationScope(context), claimId = base.claimId, clientId = context.staffClaimsSelectedClientId;
  const generation = context.staffNotesGeneration, version = context.staffClaimsDetail?.version;
  const filters = Object.freeze({classification: context.staffNotesClassification, status: context.staffNotesStatus, q: context.staffNotesQuery, cursor: context.staffNotesCursors.at(-1) ?? null});
  const access = context.staffNotesAccess;
  const identity = () => base.current() && context.staffClaimsRequestedClaimId === claimId && context.staffClaimsSelectedClientId === clientId && context.staffClaimsDetail?.clientId === clientId;
  const owner = () => identity() && context.staffNotesGeneration === generation;
  const matches = () => context.staffClaimsDetail?.version === version && context.staffNotesClassification === filters.classification && context.staffNotesStatus === filters.status && context.staffNotesQuery === filters.q && (context.staffNotesCursors.at(-1) ?? null) === filters.cursor;
  const permitted = () => owner() && matches() && allowed(context) && context.staffNotesAccess === access;
  return {...base, clientId, filters, access, identity, owner, matches, permitted, current: () => permitted() && !pending(context)};
}
export function staffNotesClassificationMismatch(context) {
  return context.staffNotesAccess === 'standard_only' && (context.staffNotesPage?.items.some(note => note.classification !== 'internal') || context.staffNotesDraft?.fields?.classification === 'restricted');
}
export function guardStaffNotesAction(context, action) {
  const scope = captureStaffNotesScope(context), page = context.staffNotesPage;
  return (...args) => {if (scope.current() && !context.staffNotesLoading && context.staffNotesPage === page) return action(...args);};
}
function hideNotes(context, message) {
  context.clearStaffNotes();context.staffNotesError = message;context.renderStaffAuthGate();
}
export async function loadStaffNotesWithContext(context, cursor = null) {
  if (!allowed(context) || !context.staffClaimsDetail || context.staffNotesLoading || pending(context)) return;
  if (cursor !== (context.staffNotesCursors.at(-1) ?? null)) return;
  if (context.staffNotesAccess !== 'all' && context.staffNotesClassification === 'restricted') {hideNotes(context, 'La clasificación de notas debe verificarse de nuevo.');return;}
  const previous = captureStaffNotesScope(context);if (!previous.current()) return;
  if (staffNotesClassificationMismatch(context)) {context.staffNotesPage = null;context.staffNotesEditingId = '';context.staffNotesDraft = null;}
  const sourceId=currentStaffNoteSource(context)?.id;let pageVerified=false;
  context.staffNotesGeneration++;const scope = captureStaffNotesScope(context);
  context.staffNotesLoading = true;context.staffNotesError = '';context.staffNotesMessage = visibleStaffNoteConfirmation(context) ? 'El guardado de la nota se confirmó.' : '';context.renderStaffAuthGate();
  try {
    const client = await context.staffClaimsClientForSession();if (!scope.current()) return;
    const page = await client.readNotes(scope.claimId, scope.filters);if (!scope.current()) return;
    if (scope.access !== 'all' && page.items.some(note => note.classification !== 'internal')) {hideNotes(context, 'No se pudo verificar la clasificación de las notas recibidas.');return;}
    if (page.items.some(note => note.claimId !== scope.claimId || note.status !== scope.filters.status || scope.filters.classification && note.classification !== scope.filters.classification)) throw Error('La respuesta de notas no coincide con el expediente o los filtros solicitados.');
    const confirmed = visibleStaffNoteConfirmation(context), row = confirmed && page.items.find(note => note.id === confirmed.id);
    if (row && row.version < confirmed.version) throw Error('La lectura de notas no confirmó la versión guardada.');
    context.staffNotesPage = page;context.staffNotesError = '';context.staffNotesReadBlocked = false;pageVerified=true;
  } catch (error) {
    if (!scope.current()) return;
    if (error.status === 401) {context.staffCapabilitiesVerified = false;await redactStaffClaimScopeAfterDeniedRead(context, error, {...scope, current: scope.owner});return;}
    if ([403, 404].includes(error.status)) {hideNotes(context, error.message);return;}
    context.staffNotesError = error.message;
  } finally {
    if (scope.owner()) {
      if (!allowed(context) || context.staffNotesAccess !== scope.access) {hideNotes(context, 'El acceso a las notas debe verificarse de nuevo.');}
      else {
        if (!scope.matches()) {context.staffNotesPage = null;context.staffNotesEditingId = '';context.staffNotesDraft = null;context.staffNotesError = 'El expediente o los filtros cambiaron. Relee las notas.';}
        context.staffNotesLoading = false;context.renderStaffAuthGate();
      }
    }
  }
  if(pageVerified&&scope.current()&&sourceId)await loadStaffNoteSourceWithContext(context,sourceId);
}

// The exact source belongs to the Core read lease, independently of the paged filters.
const noteSourceOwners=new WeakMap(),noteSourceId=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function noteSourceIdentity(context,scope){return Boolean(scope&&context.staffClaimDetailReadIdentity===scope&&scope.current?.()&&context.staffClaimsView==='detail'&&context.staffClaimsDetail?.id===scope.claimId&&context.staffClaimsDetail?.clientId===scope.clientId)}
export function currentStaffNoteSource(context){
 const scope=context.staffClaimDetailReadIdentity,state=scope?.noteSource;
 if(!noteSourceIdentity(context,scope)||state&&noteSourceOwners.get(state)!==scope){if(scope)scope.noteSource=null;return null}
 if(state&&(!allowed(context)||state.access!==context.staffNotesAccess||state.epoch!==context.staffNotesGeneration||state.receipt&&state.receipt!==scope.policyReceipt)){state.record=null;state.error=allowed(context)?'changed':'denied'}
 return state??null;
}
function invalidateNoteCache(context){context.staffNotesGeneration++;context.staffNotesPage=null;context.staffNotesConfirmed=null;context.staffNotesEditingId='';context.staffNotesDraft=null;context.staffNotesLoading=false;context.staffNotesReadBlocked=true;context.staffNotesError='';context.staffNotesMessage='';}
export async function loadStaffNoteSourceWithContext(context,noteId){
 if(!noteSourceId.test(noteId||''))throw new TypeError('A valid note source is required.');
 const scope=context.staffClaimDetailReadIdentity;if(!noteSourceIdentity(context,scope)||!context.staffCapabilitiesVerified||pending(context))return false;
 const state={id:noteId,record:null,error:'',loading:true,access:context.staffNotesAccess,epoch:context.staffNotesGeneration,receipt:null};noteSourceOwners.set(state,scope);scope.noteSource=state;
 const identity=()=>noteSourceIdentity(context,scope)&&scope.noteSource===state,own=()=>identity()&&context.staffCapabilitiesVerified&&context.staffNotesGeneration===state.epoch&&(!state.receipt||state.receipt===scope.policyReceipt)&&!pending(context);
 context.renderStaffAuthGate();
 let phase='metadata';
 try{
  const client=await context.staffClaimsClientForSession();if(!own())return false;
  const lease=createStaffClaimCapabilityClient(client,{current:own,role:scope.role,observeSnapshot:createStaffClaimPolicyObserver(context,{current:own,agencyId:scope.agencyId,clientId:scope.clientId,claimId:scope.claimId})});
  const snapshot=await lease.readCapabilitiesSnapshot();if(!own())return false;state.receipt=scope.policyReceipt;
  if(snapshot.role!==scope.role||!snapshot.capabilities.includes('claims.read')){throw Object.assign(Error('Note session changed.'),{status:401})}
  const read=snapshot.capabilities.includes('notes.read'),write=snapshot.capabilities.includes('notes.write'),access=snapshot.accessPolicy.noteAccess;
  if(!['all','standard_only'].includes(access))throw Object.assign(Error('Note policy could not be verified.'),{status:403});
  if(read!==context.staffNotesRead||access!==context.staffNotesAccess){invalidateNoteCache(context);state.epoch=context.staffNotesGeneration;if(access!=='all')context.staffNotesClassification='';}
  context.staffNotesRead=read;context.staffNotesWrite=write;context.staffNotesAccess=state.access=access;
  if(!read)throw Object.assign(Error('Note access changed.'),{status:403});
  phase='source';const record=await client.readNote(scope.claimId,noteId);if(!own()||context.staffNotesAccess!==access)return false;
  if(record.id!==noteId||record.claimId!==scope.claimId)throw Object.assign(Error('Note source changed.'),{status:409});
  if(access!=='all'&&record.classification!=='internal')throw Object.assign(Error('Note classification changed.'),{status:403});
  const confirmed=visibleStaffNoteConfirmation(context);if(confirmed?.id===noteId&&record.version<confirmed.version)throw Error('The source did not confirm the saved note version.');
  state.record=record;context.staffNotesReadBlocked=false;return true;
 }catch(error){
  if(!own())return false;state.record=null;
  if(error.status===401){state.error='denied';context.staffCapabilitiesVerified=false;await redactStaffClaimScopeAfterDeniedRead(context,error,{...scope,current:identity});}
  else if([403,404,409].includes(error.status)&&(phase==='source'||phase==='metadata'&&error.status===403&&state.receipt)){invalidateNoteCache(context);state.epoch=context.staffNotesGeneration;state.error=error.status===403?'denied':'changed';if(error.status===403){context.staffNotesRead=false;context.staffNotesWrite=false;context.staffNotesAccess=state.access='unknown';}}
  else state.error='readError';
  return false;
 }finally{if(identity()){state.loading=false;context.renderStaffAuthGate();}}
}
