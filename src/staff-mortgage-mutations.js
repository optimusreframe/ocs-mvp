import {staffClaimCustomValuesPending} from './staff-claim-custom-values-state.js';
import {staffTaskMutationPending} from './staff-task-mutation-state.js';
import {relationshipRestorePending} from './staff-relationship-restore-state.js';
import {staffNotesMutationPending} from './staff-notes-state.js';
const forms = new WeakMap();
const value = (context, propertyId) => context.staffMortgageRecords[propertyId];
const set = (context, propertyId, patch) => { context.staffMortgageRecords = {...context.staffMortgageRecords, [propertyId]: {...value(context, propertyId), ...patch}}; };
function idle(context) { return !(relationshipRestorePending(context)||(staffTaskMutationPending(context)||staffClaimCustomValuesPending(context))) && !staffNotesMutationPending(context) && !context.staffClaimsSaving && !context.staffClaimEditAttempt && !context.staffClientSaving && !context.staffClientUpdateAttempt && !context.staffWorkflowMutation && !context.staffClaimMutationRetry; }
function canWrite(context, propertyId) { return Boolean(context.staffClientCanWrite && context.currentStaffMortgageContext(propertyId) && idle(context)); }
function otherPending(context, propertyId) { return Object.entries(context.staffMortgageRecords).some(([id, record]) => id !== propertyId && (record.saving || record.attempt)); }
function current(context, scope) { return context.staffMortgageContextCurrent(scope); }
export function guardStaffMortgageAction(context, propertyId, action) {
  const scope = context.currentStaffMortgageContext(propertyId);
  return () => {if (scope && current(context, scope)) return action();};
}
export function bindStaffMortgageForm(context, propertyId, form) {
  const scope = context.currentStaffMortgageContext(propertyId), draft = value(context, propertyId)?.form;
  if (scope && draft) forms.set(form, {scope, draft});
}
export function openStaffMortgageFormWithContext(context, propertyId, mortgage = null) {
  const record = value(context, propertyId);
  if (!canWrite(context, propertyId) || otherPending(context, propertyId) || record?.saving || record?.attempt || record?.loading || record?.readBlocked) return;
  if (mortgage && !record?.items.some(item => item.id === mortgage.id && item.version === mortgage.version)) return;
  set(context, propertyId, {form: {id: mortgage?.id || '', version: mortgage?.version || 0, lenderName: mortgage?.lenderName || '', loanStatus: mortgage?.loanStatus || 'unknown', escrowStatus: mortgage?.escrowStatus || 'unknown', lastVerifiedOn: mortgage?.lastVerifiedOn || ''}, formError: '', message: ''});
  context.renderStaffAuthGate();
}
export function closeStaffMortgageForm(context, propertyId) {
  const record = value(context, propertyId);
  if (!context.currentStaffMortgageContext(propertyId) || record?.saving || record?.attempt) return;
  set(context, propertyId, {form: null, formError: ''});context.renderStaffAuthGate();
}
export function captureStaffMortgageDraft(context, propertyId, form) {
  const bound = forms.get(form), record = value(context, propertyId);
  if (!bound || !current(context, bound.scope) || record?.form !== bound.draft || record.saving || record.attempt || record.readBlocked || !canWrite(context, propertyId)) return;
  const fields = new FormData(form);
  for (const name of ['lenderName', 'loanStatus', 'escrowStatus', 'lastVerifiedOn']) bound.draft[name] = String(fields.get(name) || '');
}
export async function saveStaffMortgageWithContext(context, propertyId, form) {
  const bound = forms.get(form), record = value(context, propertyId);
  if (!bound || form.isConnected === false || !current(context, bound.scope) || record?.form !== bound.draft || !canWrite(context, propertyId) || otherPending(context, propertyId) || record.saving || record.loading || record.readBlocked) return;
  let attempt = record.attempt;
  if (attempt && (attempt.kind !== 'save' || !current(context, attempt.scope))) return;
  if (!attempt) {
    if (bound.draft.id && !record.items.some(item => item.id === bound.draft.id && item.version === bound.draft.version)) return;
    if (!form.reportValidity()) return;
    const values = new FormData(form), fields = Object.freeze({lenderName: String(values.get('lenderName') || '').trim(), loanStatus: String(values.get('loanStatus') || 'unknown'), escrowStatus: String(values.get('escrowStatus') || 'unknown'), lastVerifiedOn: String(values.get('lastVerifiedOn') || '') || null});
    const draft = Object.freeze({...bound.draft, ...fields});
    attempt = Object.freeze({kind: 'save', scope: bound.scope, id: bound.draft.id, version: bound.draft.version, fields, draft, key: crypto.randomUUID()});
  }
  await persist(context, propertyId, attempt);
}
export async function changeStaffMortgageStatusWithContext(context, propertyId, mortgage) {
  const record = value(context, propertyId);
  if (!canWrite(context, propertyId) || otherPending(context, propertyId) || !record || record.saving || record.loading || record.readBlocked || record.form || record.attempt) return;
  if (!record.items.some(item => item.id === mortgage.id && item.version === mortgage.version && item.status === mortgage.status)) return;
  const scope = context.currentStaffMortgageContext(propertyId), restore = mortgage.status === 'archived';
  if (!window.confirm(restore ? '¿Restaurar esta hipoteca?' : '¿Archivar esta hipoteca? Se conserva en el historial.')) return;
  if (!current(context, scope) || !canWrite(context, propertyId)) return;
  const attempt = Object.freeze({kind: 'status', scope, id: mortgage.id, version: mortgage.version, fields: Object.freeze({status: restore ? 'active' : 'archived'}), key: crypto.randomUUID()});
  await persist(context, propertyId, attempt);
}
export async function retryStaffMortgageMutation(context, propertyId) {
  const record = value(context, propertyId), attempt = record?.attempt;
  if (!attempt || !current(context, attempt.scope) || !canWrite(context, propertyId) || otherPending(context, propertyId) || record.saving || record.loading) return;
  await persist(context, propertyId, attempt);
}
async function persist(context, propertyId, attempt) {
  const scope = attempt.scope, token = Symbol('Mortgage mutation');let dispatched = false, confirmed = false;
  set(context, propertyId, {attempt, mutationToken: token, saving: true, form: attempt.draft || null, formError: '', error: '', message: ''});context.renderStaffAuthGate();
  const active = () => current(context, scope) && value(context, propertyId)?.mutationToken === token;
  try {
    const client = await context.staffClaimsClientForSession();
    if (!active() || !canWrite(context, propertyId)) return;
    if (attempt.id && !value(context, propertyId).items.some(item => item.id === attempt.id && item.version === attempt.version)) {set(context, propertyId, {readBlocked: true, error: 'La versión hipotecaria cambió; relee antes de editar.'});return;}
    dispatched = true;
    const changed = attempt.id ? await client.updateMortgage(propertyId, attempt.id, attempt.version, attempt.fields, attempt.key) : await client.createMortgage(propertyId, attempt.fields, attempt.key);
    if (!changed?.id || !Number.isSafeInteger(changed.version) || changed.version < 1) throw Error('No se pudo verificar la confirmación hipotecaria.');
    confirmed = true;if (!active()) return;
    const status = changed.status || value(context, propertyId).status || 'active';
    set(context, propertyId, {attempt: null, saving: false, form: null, confirmed: changed, readBlocked: true, status, nextCursor: null, items: [changed, ...value(context, propertyId).items.filter(item => item.id !== changed.id && item.status === status)], message: attempt.kind === 'status' ? 'El cambio de estado hipotecario se confirmó.' : attempt.id ? 'Hipoteca actualizada.' : 'Hipoteca creada.'});
    context.renderStaffAuthGate();
    try { await context.loadStaffPropertyMortgages(propertyId, {status}); }
    catch { if (active()) set(context, propertyId, {error: 'El guardado se confirmó; no se pudo actualizar la lectura.', readBlocked: true}); }
  } catch (error) {
    if (!active()) return;
    if (confirmed) {set(context, propertyId, {error: 'El guardado se confirmó; no se pudo actualizar la lectura.', readBlocked: true});return;}
    const ambiguous = dispatched && context.retryableMutationOutcome(error);
    set(context, propertyId, {attempt: ambiguous ? attempt : null, form: attempt.draft || null, formError: attempt.kind === 'save' ? error.message : '', error: attempt.kind === 'status' ? error.message : '', message: ambiguous ? 'La respuesta pudo perderse. Reintenta la misma operación; los datos están bloqueados.' : ''});
    if (error.status === 401) {context.staffCapabilitiesVerified = false;context.clearStaffClaimsWorkspace();context.renderStaffAuthGate();try {await context.staffAuthSession.inspect();} catch {}return;}
    if (error.status === 403) {context.staffClientCanWrite = false;return;}
    if (error.status === 404) {set(context, propertyId, {items: [], nextCursor: null, form: null, confirmed: null, readBlocked: true, error: 'No se pudo verificar esta propiedad hipotecaria.'});return;}
    if (error.status === 412) {set(context, propertyId, {saving: false, form: null, readBlocked: true, confirmed: null, message: 'La hipoteca cambió; relee y revisa la versión actual antes de editar.'});await context.loadStaffPropertyMortgages(propertyId, {status: value(context, propertyId).status});}
  } finally {
    const auth = context.staffAuthSession.snapshot, selected = auth.selectedAgency;
    const owned = value(context, propertyId)?.mutationToken === token && auth === scope.auth && auth.mode === scope.mode
      && selected?.membershipId === scope.membershipId && selected?.role === scope.role && selected?.agencyId === scope.agencyId
      && context.staffClaimsRequestedClaimId === scope.claimId && context.staffClaimsGeneration === scope.claimGeneration
      && context.staffClientProfile?.id === scope.clientId && context.staffClientGeneration === scope.clientGeneration && context.staffClientRecordsGeneration === scope.recordsGeneration;
    if (owned) {
      if (!current(context, scope)) set(context, propertyId, {attempt: null, form: null, confirmed: null, items: [], nextCursor: null, readBlocked: true, error: 'El acceso hipotecario debe verificarse de nuevo.'});
      else if (!dispatched) set(context, propertyId, {attempt: null});
      set(context, propertyId, {saving: false, mutationToken: null});context.renderStaffAuthGate();
    }
  }
}
