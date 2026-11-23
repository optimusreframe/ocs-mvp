import{requestStaffNoteWriteFocus}from'./staff-note-write-focus.js';
import{readStaffNoteWriteJournal,staffNoteWriteMatches,staffNoteWriteDigest,retainStaffNoteWriteJournal,retireStaffNoteWriteJournal}from'./staff-note-write-journal.js';
import{createStaffClaimPolicyObserver}from'./staff-claim-policy-receipt.js';
import {staffClaimCustomValuesPending} from './staff-claim-custom-values-state.js';
import {staffTaskMutationPending} from './staff-task-mutation-state.js';
import {relationshipRestorePending} from './staff-relationship-restore-state.js';
import {captureStaffNotesScope,loadStaffNotesWithContext,staffNotesClassificationMismatch,currentStaffNoteSource} from './staff-notes-reader.js';
import {redactStaffClaimScopeAfterDeniedRead} from './staff-claim-edit.js';
import {staffNotesMutationPending,visibleStaffNoteConfirmation} from './staff-notes-state.js';
import {hasPendingStaffMortgageMutation} from './staff-mortgage-context.js';
function captureStaffNoteWriteScope(context){const base=captureStaffNotesScope(context),core=context.staffClaimDetailReadIdentity,valid=()=>context.staffClaimDetailReadIdentity===core&&(!core||typeof core.current==='function'&&core.current());return{...base,identity:()=>valid()&&base.identity(),owner:()=>valid()&&base.owner(),permitted:()=>valid()&&base.permitted(),current:()=>valid()&&base.current()}}
const forms = new WeakMap();
const field = (form, name) => String(form.elements.namedItem(name)?.value || '');
const idle = context => !(relationshipRestorePending(context)||(staffTaskMutationPending(context)||staffClaimCustomValuesPending(context))) && !context.staffClaimsSaving && !context.staffClaimEditAttempt && !context.staffClientSaving && !context.staffClientUpdateAttempt && !context.staffWorkflowMutation && !context.staffClaimMutationRetry && !hasPendingStaffMortgageMutation(context.staffMortgageRecords);
const journalPermits=context=>{const j=readStaffNoteWriteJournal(context);return!j.error&&(!j.marker||context.staffNotesDraft?.retryRequired&&context.staffNotesDraft.attemptKey===j.marker.key)};
export const staffNotesWritable = context => journalPermits(context)&&context.staffNotesWrite && !context.staffNotesLoading && !context.staffNotesReadBlocked && idle(context) && !staffNotesClassificationMismatch(context);
export const staffNoteForEditing = (context,id) => rowFor(context,id);
const rowFor = (context, id) => (currentStaffNoteSource(context)?.record?.id===id?currentStaffNoteSource(context).record:null) || context.staffNotesPage?.items.find(note => note.id === id) || (visibleStaffNoteConfirmation(context)?.id === id ? visibleStaffNoteConfirmation(context) : null);
const visible = (context, note) => note && (context.staffNotesAccess === 'all' || context.staffNotesAccess === 'standard_only' && note.classification === 'internal');
function draftFor(attempt) {return {claimId: attempt.claimId, noteId: attempt.noteId, version: attempt.version, fields: {...attempt.fields}, retryRequired: false};}
export function bindStaffNoteForm(context, form, note = null) {
  forms.set(form, {scope: captureStaffNoteWriteScope(context), draft: context.staffNotesDraft, noteId: note?.id || '', version: note?.version || 0});
}
export function captureStaffNoteDraft(context, form) {
  const bound = forms.get(form);
  if (!bound || !bound.scope.permitted() || !staffNotesWritable(context) || staffNotesMutationPending(context) || context.staffNotesDraft !== bound.draft) return;
  const fields = {title: field(form, 'title'), body: field(form, 'body')};
  if (context.staffNotesAccess === 'all') fields.classification = field(form, 'classification') || 'internal';
  const draft = {claimId: bound.scope.claimId, noteId: bound.noteId, version: bound.version, fields};context.staffNotesDraft = draft;bound.draft = draft;
}
export function beginStaffNoteEdit(context, note = null) {
  const scope = captureStaffNoteWriteScope(context);
  if (!scope.permitted() || !staffNotesWritable(context) || staffNotesMutationPending(context)) return;
  if (note && (!visible(context, note) || rowFor(context, note.id)?.version !== note.version)) return;
  context.staffNotesEditingId = note?.id || '';context.staffNotesDraft = note ? {claimId: scope.claimId, noteId: note.id, version: note.version, fields: {title: note.title, body: note.body, ...(context.staffNotesAccess === 'all' ? {classification: note.classification} : {})}} : null;context.renderStaffAuthGate();
}
export async function saveStaffNoteWithContext(context, form) {
  const bound = forms.get(form);
  if (!bound || form.isConnected === false || !bound.scope.permitted() || !staffNotesWritable(context) || context.staffNotesSaving || context.staffNotesDraft !== bound.draft) return;
  let attempt = context.staffNotesDraft?.retryRequired ? context.staffNotesDraft : null;
  if (attempt && (attempt.kind !== 'save' || !attempt.scope.permitted())) return;
  if (!attempt) {
    if (bound.noteId && (!visible(context, rowFor(context, bound.noteId)) || rowFor(context, bound.noteId)?.version !== bound.version)) return;
    if (!form.reportValidity()) return;
    const fields = {title: field(form, 'title').trim(), body: field(form, 'body').trim()};
    if (context.staffNotesAccess === 'all') fields.classification = field(form, 'classification') || 'internal';
    if (!fields.title || !fields.body) return;
    context.staffNotesGeneration++;const scope = captureStaffNoteWriteScope(context);
    attempt = Object.freeze({kind: 'save', claimId: scope.claimId, noteId: bound.noteId, version: bound.version, fields: Object.freeze(fields), attemptKey: crypto.randomUUID(), retryRequired: true, scope});
  }
  if(context.staffNotesDraft?.retryRequired)return recoverStaffNoteWrite(context,'retry');
  context.staffNotesDraft=Object.freeze({...attempt,retryRequired:false,reviewRequired:true});context.staffNotesMessage='note-recovery:review';requestStaffNoteWriteFocus(context,'confirm');context.renderStaffAuthGate();
}
export async function changeStaffNoteStatus(context, note, restore = false) {
  const before = captureStaffNoteWriteScope(context);
  if (!before.permitted() || !staffNotesWritable(context) || staffNotesMutationPending(context) || !visible(context, note) || note.status !== (restore ? 'archived' : 'active') || rowFor(context, note.id)?.version !== note.version) return;
  if (!before.permitted() || !staffNotesWritable(context) || staffNotesMutationPending(context) || rowFor(context, note.id)?.version !== note.version) return;
  context.staffNotesGeneration++;const scope = captureStaffNoteWriteScope(context);
  context.staffNotesDraft=Object.freeze({kind:restore?'restore':'archive',claimId:scope.claimId,noteId:note.id,version:note.version,previousNote:note,fields:Object.freeze({status:restore?'active':'archived'}),attemptKey:crypto.randomUUID(),retryRequired:false,reviewRequired:true,scope});context.staffNotesMessage='note-recovery:review';requestStaffNoteWriteFocus(context,'confirm');context.renderStaffAuthGate();
}
export async function confirmStaffNoteReview(context){
 const review=context.staffNotesDraft;if(!review?.reviewRequired||!review.scope.permitted()||!staffNotesWritable(context)||context.staffNotesSaving)return false;
 const j=readStaffNoteWriteJournal(context);if(j.error||j.marker)return false;
 requestStaffNoteWriteFocus(context,'result');return persist(context,Object.freeze({...review,reviewRequired:false,retryRequired:true}));
}
export function discardStaffNoteReview(context){const review=context.staffNotesDraft;if(!review?.reviewRequired||!review.scope.permitted()||context.staffNotesSaving||readStaffNoteWriteJournal(context).marker)return false;context.staffNotesDraft=review.kind==='save'?draftFor(review):null;context.staffNotesMessage='';context.renderStaffAuthGate();return true}
export async function retryStaffNoteMutation(context){return recoverStaffNoteWrite(context,'retry')}
async function noteAuthority(context,scope,client,write){
 const core=context.staffClaimDetailReadIdentity;
 const snapshot=await client.readCapabilitiesSnapshot();if(!scope.permitted())return false;
 if(core){if(context.staffClaimDetailReadIdentity!==core||!core.current())return false;await createStaffClaimPolicyObserver(context,{current:()=>scope.permitted(),agencyId:scope.agencyId,clientId:scope.clientId,claimId:scope.claimId})(snapshot);if(!scope.permitted())return false}
 if(snapshot.role!==scope.role)throw Object.assign(Error('Note session changed.'),{status:401});
 if(!['claims.read','notes.read',...(write?['notes.write']:[])].every(k=>snapshot.capabilities.includes(k)))throw Object.assign(Error('Note access changed.'),{status:403});
 if(!['all','standard_only'].includes(snapshot.accessPolicy?.noteAccess)||snapshot.accessPolicy.noteAccess!==context.staffNotesAccess)throw Object.assign(Error('Note classification changed.'),{status:403});
 if(write&&!context.staffNotesWrite)return false;return true;
}
export async function recoverStaffNoteWrite(context,mode='read',expectedMarker=null){
 const journal=readStaffNoteWriteJournal(context),marker=journal.marker;
 if(!['read','fence','retry'].includes(mode)||journal.error||!marker||expectedMarker&&!staffNoteWriteMatches(context,expectedMarker)||context.staffNotesSaving||context.staffNotesLoading)return false;
 const scope=captureStaffNoteWriteScope(context);if(!scope.permitted())return false;requestStaffNoteWriteFocus(context,'result');
 const attempt=context.staffNotesDraft,token=Symbol('Note recovery');context.staffNotesMutationToken=token;context.staffNotesSaving=true;context.staffNotesError='';
 const own=()=>scope.permitted()&&context.staffNotesMutationToken===token&&staffNoteWriteMatches(context,marker);
 context.renderStaffAuthGate();let rerun=null,refresh=false;
 try{
  const client=await context.staffClaimsClientForSession();if(!own()||!await noteAuthority(context,scope,client,mode!=='read')||!own())return false;
  const result=await client[mode==='fence'?'cancelNoteWriteIntent':'readNoteWriteIntent'](scope.claimId,marker.kind,marker.noteId,marker.version,marker.key);if(!own())return false;
  if(result.state==='committed'){
   const row=await client.readNote(scope.claimId,result.recordId);if(!own())return false;
   if(row.claimId!==scope.claimId||row.id!==result.recordId||marker.kind==='update'&&row.id!==marker.noteId||!visible(context,row))throw Object.assign(Error('Note result changed.'),{status:404});
   context.staffNotesConfirmed={note:row,belongsTo:scope.identity};context.staffNotesDraft=null;context.staffNotesEditingId='';context.staffNotesReadBlocked=true;context.staffNotesCursors=[null];context.staffNotesMessage='note-recovery:saved';try{retireStaffNoteWriteJournal(context,marker)}catch{context.staffNotesMessage='note-recovery:storage'}refresh=true;
   context.invalidateCustomerClaimNotesAfterStaffWrite({agencyId:scope.agencyId,clientId:scope.clientId,claimId:scope.claimId});
  }else if(result.state==='cancelled'){
   context.staffNotesDraft=null;context.staffNotesEditingId='';context.staffNotesMessage='note-recovery:fenced';try{retireStaffNoteWriteJournal(context,marker)}catch{context.staffNotesMessage='note-recovery:storage'}
  }else if(mode==='retry'&&attempt?.retryRequired&&attempt.attemptKey===marker.key&&attempt.scope.permitted()){
   const digest=await staffNoteWriteDigest(attempt);if(!own()||context.staffNotesDraft!==attempt||digest!==marker.digest)return false;rerun=attempt;
  }else context.staffNotesMessage='note-recovery:'+result.state;
 }catch(error){if(!scope.owner())return false;context.staffNotesMessage='note-recovery:'+([401,403,404].includes(error.status)?'denied':error.message==='storage'?'storage':'uncertain');if([401,403,404].includes(error.status)){context.staffNotesDraft=null;context.staffNotesEditingId='';if(error.status===401){context.staffCapabilitiesVerified=false;await redactStaffClaimScopeAfterDeniedRead(context,error,{...scope,current:scope.owner})}else if(error.status===404)context.clearStaffNotes()}return false}
 finally{if(scope.owner()&&context.staffNotesMutationToken===token){context.staffNotesSaving=false;context.staffNotesMutationToken=null;context.renderStaffAuthGate()}}
 if(rerun)return persist(context,rerun);if(refresh)await loadStaffNotesWithContext(context);return Boolean(refresh||!readStaffNoteWriteJournal(context).marker);
}

async function persist(context, attempt) {
  const scope = attempt.scope, token = Symbol('Notes mutation');let dispatched = false,committed=false;
  context.staffNotesMutationToken = token;context.staffNotesSaving = true;context.staffNotesDraft = attempt;context.staffNotesConfirmed = null;context.staffNotesError = '';context.staffNotesMessage = 'Guardando nota interna…';context.renderStaffAuthGate();
  const owned = () => scope.owner() && context.staffNotesMutationToken === token;
  try {
    const client = await context.staffClaimsClientForSession();if (!owned() || !scope.permitted() || !staffNotesWritable(context)) return;
    if(!await noteAuthority(context,scope,client,true)||!owned()||!scope.permitted()||!staffNotesWritable(context))return;
    if (attempt.noteId && rowFor(context, attempt.noteId)?.version !== attempt.version) {context.staffNotesDraft = draftFor(attempt);context.staffNotesReadBlocked = true;context.staffNotesError = 'La nota cambió; relee su versión antes de guardar.';return;}
    const digest=await staffNoteWriteDigest(attempt);if(!owned()||!scope.permitted()||!staffNotesWritable(context))return;
    const marker=retainStaffNoteWriteJournal(context,{key:attempt.attemptKey,kind:attempt.noteId?'update':'create',noteId:attempt.noteId||null,version:attempt.noteId?attempt.version:null,digest});
    if(!owned()||!scope.permitted())return;
    dispatched = true;const changed = attempt.noteId ? await client.updateNote(scope.claimId, attempt.noteId, attempt.version, attempt.fields, attempt.attemptKey) : await client.createNote(scope.claimId, attempt.fields, attempt.attemptKey);
    if (!owned() || !scope.permitted()) return;
    if (!changed?.id || changed.claimId !== scope.claimId || !Number.isSafeInteger(changed.version) || changed.version <= attempt.version) throw Error('No se pudo verificar la confirmación de la nota.');
    if (!visible(context, changed)) {context.clearStaffNotes();context.staffNotesError = 'La clasificación de notas debe verificarse de nuevo.';context.renderStaffAuthGate();return;}
    context.staffNotesConfirmed = {note: changed, belongsTo: scope.identity};context.staffNotesDraft = null;committed=true;
    let retired=true;try{retireStaffNoteWriteJournal(context,marker)}catch{retired=false}context.staffNotesEditingId = '';context.staffNotesReadBlocked = true;context.staffNotesCursors = [null];
    if (context.staffNotesPage) context.staffNotesPage = {...context.staffNotesPage, items: context.staffNotesPage.items.filter(note => note.id !== changed.id), nextCursor: null};
    context.staffNotesSaving = false;context.staffNotesMutationToken = null;context.staffNotesMessage = retired?'note-recovery:saved':'note-recovery:storage';context.renderStaffAuthGate();
    context.invalidateCustomerClaimNotesAfterStaffWrite({agencyId: scope.agencyId, clientId: scope.clientId, claimId: scope.claimId});
    await loadStaffNotesWithContext(context);if(!retired&&scope.identity()){context.staffNotesMessage='note-recovery:storage';context.renderStaffAuthGate()}
  } catch (error) {
    if (!owned() || !scope.permitted()) return;
    if(committed){context.staffNotesDraft=null;context.staffNotesReadBlocked=true;context.staffNotesError='El guardado se confirmó. Relee las notas actuales sin volver a enviar.';context.staffNotesMessage='note-recovery:saved';return;}
    const ambiguous = dispatched && context.retryableMutationOutcome(error);context.staffNotesDraft = ambiguous ? attempt : attempt.kind === 'save' ? draftFor(attempt) : null;context.staffNotesError = error.message;context.staffNotesMessage = ambiguous ? 'La respuesta pudo perderse. Reintenta la misma operación; los datos están bloqueados.' : '';
    if (error.status === 401) {context.staffCapabilitiesVerified = false;await redactStaffClaimScopeAfterDeniedRead(context, error, {...scope, current: scope.owner});return;}
    if (error.status === 403) {context.staffNotesWrite = false;context.staffNotesDraft = null;context.staffNotesEditingId = '';return;}
    if (error.status === 404) {context.clearStaffNotes();context.staffNotesError = error.message;return;}
    if (error.status === 412) {context.staffNotesDraft = null;context.staffNotesEditingId = '';context.staffNotesReadBlocked = true;context.staffNotesSaving = false;context.staffNotesMutationToken = null;context.staffNotesMessage = 'La nota cambió; revisa la versión actual antes de editar.';await loadStaffNotesWithContext(context);}
  } finally {
    if (owned()) {
      if (!scope.permitted()) {context.clearStaffNotes();context.staffNotesError = 'El acceso a las notas debe verificarse de nuevo.';}
      else {if (!dispatched&&!readStaffNoteWriteJournal(context).marker) context.staffNotesDraft = attempt.kind === 'save' ? draftFor(attempt) : null;context.staffNotesSaving = false;context.staffNotesMutationToken = null;}
      context.renderStaffAuthGate();
    }
  }
}
