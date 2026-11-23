import {staffClaimCustomValuesPending} from './staff-claim-custom-values-state.js';
import {staffTaskMutationPending} from './staff-task-mutation-state.js';
import {captureStaffClaimMutationScope} from './staff-claim-assignment.js';
import {redactStaffClaimScopeAfterDeniedRead} from './staff-claim-edit.js';
import {staffNotesMutationPending} from './staff-notes-state.js';
import {hasPendingStaffMortgageMutation} from './staff-mortgage-context.js';
import {refreshRelationshipRestoreReads} from './staff-relationship-restore-refresh.js';
const idle = context => !(staffTaskMutationPending(context)||staffClaimCustomValuesPending(context)) && !context.staffClaimsSaving && !context.staffClaimEditAttempt && !context.staffClientSaving && !context.staffClientUpdateAttempt && !context.staffWorkflowMutation && !context.staffClaimMutationRetry && !staffNotesMutationPending(context) && !hasPendingStaffMortgageMutation(context.staffMortgageRecords);
const permitted = (context, scope) => scope.current() && context.staffCapabilitiesVerified && context.staffCanReadActivity && context.staffClaimsCanWrite;
function capture(context) {const base = captureStaffClaimMutationScope(context), clientId = context.staffClaimsSelectedClientId;return {...base, clientId, current: () => base.current() && context.staffClaimsRequestedClaimId === base.claimId && context.staffClaimsSelectedClientId === clientId && context.staffClaimsDetail?.clientId === clientId};}
function sameRow(a, b) {return a && b && ['id','relationType','sourceKey','previousPolicyId','nextPolicyId','changeKind','changedAt'].every(key => a[key] === b[key]);}
export function requestStaffRelationshipRestoreWithContext(context, historyItem) {
  const scope = capture(context), page = context.staffRelationshipHistoryPage;
  if (!permitted(context, scope) || !idle(context) || context.staffRelationshipHistoryLoading || context.staffRelationshipRestoreBusy || context.staffRelationshipRestoreConfirmation || context.staffRelationshipRestoreReadBlocked || page?.claimId !== scope.claimId || !page.items.some(row => sameRow(row, historyItem))) return;
  const intent = Object.freeze({claimId: scope.claimId, claimVersion: context.staffClaimsDetail.version, historyItem: Object.freeze({...historyItem}), idempotencyKey: crypto.randomUUID()});
  context.staffRelationshipRestoreConfirmation = {...intent, intent, scope, page, historyGeneration: context.staffRelationshipHistoryGeneration, ambiguous: false, error: ''};context.renderStaffAuthGate();
}
export function cancelStaffRelationshipRestoreWithContext(context, expected = context.staffRelationshipRestoreConfirmation) {
  if (!expected || context.staffRelationshipRestoreConfirmation !== expected || !expected.scope.current() || context.staffRelationshipRestoreBusy || expected.ambiguous) return;
  context.staffRelationshipRestoreConfirmation = null;context.renderStaffAuthGate();
}
function invalidate(context) {
  context.staffClaimsPage = {items: [], nextCursor: null, error: 'El expediente cambió; actualiza la cartera.'};context.staffClaimsCursors = [null];
  context.staffWorkflowGeneration++;context.staffWorkflowState = null;context.staffWorkflowLoading = false;context.staffWorkflowError = 'El vínculo cambió; relee el flujo.';
  context.staffAssigneeGeneration++;context.staffAssignees = [];context.staffAssignmentReadBlocked = true;
  context.clearStaffClientRecords();context.staffRelationshipHistoryGeneration++;context.staffRelationshipHistoryPage = null;context.staffRelationshipHistoryLoading = false;context.staffRelationshipHistoryRetryCursor = null;
  context.staffActivityGeneration++;context.staffActivityPage = null;context.staffActivityLoading = false;context.staffActivityRetryCursor = null;
}
export async function confirmStaffRelationshipRestoreWithContext(context, expected = context.staffRelationshipRestoreConfirmation) {
  const pending = context.staffRelationshipRestoreConfirmation;
  if (!pending || pending !== expected || !permitted(context, pending.scope) || !idle(context) || context.staffRelationshipRestoreBusy || context.staffRelationshipRestoreReadBlocked) return;
  const {intent, scope} = pending;
  const prepared = () => pending.ambiguous || context.staffClaimsDetail.version === intent.claimVersion && context.staffRelationshipHistoryGeneration === pending.historyGeneration && context.staffRelationshipHistoryPage === pending.page && pending.page.items.some(row => sameRow(row, intent.historyItem));
  if (!prepared()) {pending.error = 'El expediente o el historial cambió. Cancela y revisa una nueva confirmación.';context.renderStaffAuthGate();return;}
  const token = Symbol('Restore');context.staffRelationshipRestoreToken = token;context.staffRelationshipRestoreBusy = true;pending.error = '';context.renderStaffAuthGate();let dispatched = false;
  const owned = () => scope.current() && context.staffRelationshipRestoreToken === token;
  try {
    const client = await context.staffClaimsClientForSession();if (!owned() || !permitted(context, scope) || !idle(context)) return;
    if (!prepared()) {pending.error = 'El expediente o el historial cambió. Cancela y revisa una nueva confirmación.';return;}
    dispatched = true;const result = await client.restoreRelationship(intent.claimId, intent.historyItem.id, intent.claimVersion, intent.idempotencyKey);
    if (!owned() || !permitted(context, scope)) return;
    if (result.claimId !== intent.claimId || result.historyId !== intent.historyItem.id || !Number.isSafeInteger(result.claimVersion) || result.claimVersion < intent.claimVersion) throw Error('No se pudo verificar la confirmación de restauración.');
    const floor = Math.max(context.staffClaimsDetail.version, result.claimVersion);context.staffClaimsDetail = {...context.staffClaimsDetail, version: floor};
    context.staffRelationshipRestoreResult = {result, scope, floor};context.staffRelationshipRestoreConfirmation = null;context.staffRelationshipRestoreReadBlocked = true;context.staffRelationshipHistoryMessage = result.restored ? 'La asociación se restauró en este claim.' : 'La asociación ya estaba vinculada a este claim.';
    invalidate(context);context.staffRelationshipRestoreBusy = false;context.staffRelationshipRestoreToken = null;context.renderStaffAuthGate();
    await refreshRelationshipRestoreReads(context, {client, scope, floor});
  } catch (error) {
    if (!owned() || !permitted(context, scope)) return;
    pending.error = error.message;pending.ambiguous = dispatched && context.retryableMutationOutcome(error);
    if (error.status === 401) {context.staffCapabilitiesVerified = false;await redactStaffClaimScopeAfterDeniedRead(context, error, scope);return;}
    if (error.status === 403) {context.staffClaimsCanWrite = false;context.staffRelationshipRestoreConfirmation = null;}
    if (error.status === 404) {context.redactStaffActivityAfterDeniedRead(error.message);return;}
    if (error.status === 412) {
      context.staffRelationshipRestoreConfirmation = null;context.staffRelationshipRestoreReadBlocked = true;context.staffRelationshipRestoreResult = {scope, floor: intent.claimVersion + 1, result: null};invalidate(context);context.staffRelationshipRestoreBusy = false;context.staffRelationshipRestoreToken = null;
      try {const client = await context.staffClaimsClientForSession();if (scope.current() && context.staffCapabilitiesVerified && context.staffCanReadActivity) await refreshRelationshipRestoreReads(context, {client, scope, floor: intent.claimVersion + 1});} catch (readError) {if (scope.current()) {context.staffRelationshipHistoryError = readError.message;context.renderStaffAuthGate();}}
    }
  } finally {
    if (owned()) {
      if (!context.staffCapabilitiesVerified || !context.staffCanReadActivity) context.redactStaffActivityAfterDeniedRead('El acceso al historial debe verificarse de nuevo.');
      else if (!context.staffClaimsCanWrite) context.staffRelationshipRestoreConfirmation = null;
      context.staffRelationshipRestoreBusy = false;context.staffRelationshipRestoreToken = null;context.renderStaffAuthGate();
    }
  }
}
export async function retryStaffRelationshipRestoreReads(context, expected = context.staffRelationshipRestoreResult) {
  const proof = context.staffRelationshipRestoreResult;
  if (!proof || proof !== expected || !proof.scope.current() || !context.staffCapabilitiesVerified || !context.staffCanReadActivity || context.staffRelationshipRestoreBusy || context.staffRelationshipRestoreConfirmation) return;
  try {
    const client = await context.staffClaimsClientForSession();if (!proof.scope.current() || !context.staffCapabilitiesVerified || !context.staffCanReadActivity || context.staffRelationshipRestoreResult !== proof) return;
    await refreshRelationshipRestoreReads(context, {client, scope: proof.scope, floor: Math.max(proof.floor, context.staffClaimsDetail.version)});
  } catch (error) {if (proof.scope.current() && context.staffRelationshipRestoreResult === proof) {if (error.status === 401) {context.staffCapabilitiesVerified = false;await redactStaffClaimScopeAfterDeniedRead(context, error, proof.scope);} else {context.staffRelationshipHistoryError = error.message;context.renderStaffAuthGate();}}}
}
