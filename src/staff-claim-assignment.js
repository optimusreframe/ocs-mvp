import {staffClaimCustomValuesPending} from './staff-claim-custom-values-state.js';
import {staffTaskMutationPending} from './staff-task-mutation-state.js';
import {relationshipRestorePending} from './staff-relationship-restore-state.js';
import {staffNotesMutationPending} from './staff-notes-state.js';
import {hasPendingStaffMortgageMutation} from './staff-mortgage-context.js';
import { readAccessDenied } from './read-access-denied.js';
import { refreshConfirmedClaimTransition } from './staff-transition-projection-refresh.js';

export function captureStaffClaimMutationScope(context) {
  const auth = context.staffAuthSession.snapshot;
  const agency = auth.selectedAgency;
  const claimId = context.staffClaimsDetail?.id;
  const generation = context.staffClaimsGeneration;
  const agencyId = agency?.agencyId, actorId = agency?.membershipId, role = agency?.role ?? agency?.roleLabel ?? '';
  const mode = auth.mode;
  return { auth, claimId, generation, agencyId, actorId, role,
    current: () => Boolean(claimId && agencyId && actorId && context.staffAuthSession.snapshot === auth
      && auth.mode === mode && context.staffClaimsGeneration === generation && context.staffClaimsDetail?.id === claimId
      && auth.selectedAgency?.agencyId === agencyId && auth.selectedAgency?.membershipId === actorId
      && (auth.selectedAgency?.role ?? auth.selectedAgency?.roleLabel ?? '') === role) };
}

function hideAssignees(context, { selected = true } = {}) {
  context.staffAssignees = [];
  context.staffAssigneeCursor = null;
  context.staffAssignmentReadBlocked = true;
  if (selected) context.staffCurrentAssigneeId = null;
}

function captureAssignmentOwner(context) {
  const scope = context.staffAuthSession?.snapshot ? captureStaffClaimMutationScope(context) : null, core = context.staffClaimDetailReadIdentity;
  const epoch = core?.assignmentAccessEpoch ?? 0;
  return {core, current: () => Boolean(scope?.current()) && context.staffClaimDetailReadIdentity === core && (core?.assignmentAccessEpoch ?? 0) === epoch};
}

export function retireStaffAssignmentAccess(context, core) {
  core.assignmentAccessEpoch = (core.assignmentAccessEpoch ?? 0) + 1;
  if (core.assignmentMutationToken) context.staffWorkflowMutation = false;
  core.assignmentMutationToken = null;
  context.staffCanAssign = false;
  context.staffAssigneeGeneration++;
  hideAssignees(context);
  if (context.staffClaimMutationRetry?.kind === 'assign') context.staffClaimMutationRetry = null;
  context.staffAssignmentMessage = '';
  context.staffAssignmentError = 'El permiso actual no permite asignar el expediente. Verifica el acceso de nuevo.';
}

export function guardStaffAssignmentAction(context, node, action) {
  const owner = captureAssignmentOwner(context), generation = context.staffAssigneeGeneration;
  const version = context.staffClaimsDetail?.version, page = context.staffAssignees;
  return (...args) => {
    if (node.isConnected !== false && !node.disabled && owner.current() && context.staffCapabilitiesVerified && context.staffCanAssign && !context.staffWorkflowMutation && context.staffAssigneeGeneration === generation && context.staffClaimsDetail?.version === version && context.staffAssignees === page) return action(...args);
  };
}

export async function loadStaffAssigneesWithContext(context, cursor = null, options = {}) {
  if (!context.staffCapabilitiesVerified || !context.staffCanAssign || !context.staffClaimsDetail) return false;
  const scope = captureStaffClaimMutationScope(context), generation = ++context.staffAssigneeGeneration;
  const current = () => scope.current() && generation === context.staffAssigneeGeneration;
  const allowed = () => current() && context.staffCapabilitiesVerified && context.staffCanAssign;
  try {
    const client = await context.staffClaimsClientForSession();
    if (!allowed()) return false;
    const result = await client.readAssignees(scope.claimId, { cursor });
    if (!allowed()) return false;
    if (Object.hasOwn(options, 'expectedAssigneeId') && result.assigneeMembershipId !== options.expectedAssigneeId) {
      hideAssignees(context);
      context.staffAssignmentError = 'El responsable leído cambió después de la confirmación. Relee el expediente antes de asignar de nuevo.';
      return false;
    }
    context.staffAssignees = cursor
      ? [...context.staffAssignees, ...result.items.filter(item => !context.staffAssignees.some(old => old.membershipId === item.membershipId))]
      : result.items;
    context.staffAssigneeCursor = result.nextCursor;
    context.staffCurrentAssigneeId = result.assigneeMembershipId;
    context.staffAssignmentReadBlocked = false;
    context.staffAssignmentError = '';
    return true;
  } catch (error) {
    if (!current()) return false;
    hideAssignees(context, { selected: readAccessDenied(error) });
    context.staffAssignmentError = error.message;
    if (error.status === 403 || error.status === 404) context.staffCanAssign = false;
    if (error.status === 401) {
      context.staffCapabilitiesVerified = false;
      context.renderStaffAuthGate();
      await (options.onAuthDenied?options.onAuthDenied(error):context.handleStaffWorkflowReadDenied(error, scope.generation, scope.claimId));
    }
    return false;
  } finally {
    if (current()) {
      if (!context.staffCanAssign || !context.staffCapabilitiesVerified) hideAssignees(context);
      context.renderStaffAuthGate();
    }
  }
}

export async function assignStaffClaimWithContext(context, membershipId) {
  if (!context.staffCapabilitiesVerified || !context.staffCanAssign || context.staffWorkflowMutation || context.staffClaimsSaving || context.staffClaimEditAttempt || context.staffClientSaving || context.staffClientUpdateAttempt || !context.staffClaimsDetail || !membershipId || hasPendingStaffMortgageMutation(context.staffMortgageRecords)||staffNotesMutationPending(context)||(relationshipRestorePending(context)||(staffTaskMutationPending(context)||staffClaimCustomValuesPending(context)))) return;
  const scope = captureStaffClaimMutationScope(context);
  if (!scope.current()) return;
  const { claimId, generation, agencyId, actorId, role, auth } = scope;
  const claimVersion = context.staffClaimsDetail.version;
  const owner = captureAssignmentOwner(context);
  const current = () => owner.current() && context.staffCapabilitiesVerified && context.staffCanAssign;
  const pending = context.staffClaimMutationRetry;
  const pendingScope = pending?.kind === 'assign' && pending.auth === auth && pending.claimId === claimId
    && pending.claimVersion === claimVersion && pending.generation === generation && pending.agencyId === agencyId && pending.actorId === actorId && pending.role === role;
  const retryMatches = pendingScope && pending.assigneeMembershipId === membershipId;
  if (pending && !retryMatches) {
    if ((pending.kind !== 'assign' || pendingScope) && pending.claimId === claimId && pending.claimVersion === claimVersion && pending.generation === generation) {
      context.staffAssignmentError = 'Resuelve primero la operación pendiente usando su botón de reintento.';
      context.renderStaffAuthGate(); return;
    }
    context.staffClaimMutationRetry = null;
  }
  if (context.staffAssignmentReadBlocked && !retryMatches) return;
  const idempotencyKey = retryMatches ? pending.idempotencyKey : globalThis.crypto.randomUUID();
  let confirmed = false, workflowGeneration = null;
  const token = Symbol('Assignment');
  if (owner.core) owner.core.assignmentMutationToken = token;
  context.staffWorkflowMutation = true;
  context.staffAssignmentError = '';
  context.staffAssignmentMessage = 'Guardando responsable…';
  context.renderStaffAuthGate();
  try {
    const client = await context.staffClaimsClientForSession();
    if (!current()) return;
    const changed = await client.assign(claimId, claimVersion, membershipId, idempotencyKey);
    confirmed = true;
    if (!current()) return;
    if (context.staffClaimMutationRetry?.idempotencyKey === idempotencyKey) context.staffClaimMutationRetry = null;
    context.staffClaimsDetail = { ...context.staffClaimsDetail, ...changed };
    context.staffCurrentAssigneeId = changed.assigneeMembershipId;
    hideAssignees(context, { selected: false });
    context.staffAssigneeGeneration++;
    workflowGeneration = ++context.staffWorkflowGeneration;
    context.staffWorkflowState = null;
    context.staffWorkflowError = '';
    context.staffWorkflowLoading = context.staffCanReadWorkflow && !context.staffWorkflowReadDenied;
    context.staffClaimsCursors = [null];
    context.staffClaimsPage = { items: [], nextCursor: null, error: 'La cartera cambió; actualiza la lectura.' };
    context.staffAssignmentMessage = 'La asignación se confirmó; actualizando las lecturas…';
    context.renderStaffAuthGate();
    const reads = await Promise.allSettled([
      refreshConfirmedClaimTransition(context, { client, claimId, kind: 'assignment',
        isCurrent: () => owner.current() && context.staffCapabilitiesVerified && workflowGeneration === context.staffWorkflowGeneration,
        handleReadDenied: error => context.handleStaffWorkflowReadDenied(error, generation, claimId), refreshActivity: context.refreshStaffActivity }),
      loadStaffAssigneesWithContext(context, null, { expectedAssigneeId: changed.assigneeMembershipId })
    ]);
    if (!owner.current()) return;
    if (reads.some(result => result.status === 'rejected') || context.staffAssignmentReadBlocked || context.staffClaimsPage?.error
      || context.staffAssignmentMessage === 'La asignación se confirmó; actualizando las lecturas…') {
      context.staffAssignmentMessage = 'La asignación se confirmó, pero no se pudo actualizar toda la vista. Relee el expediente; no repitas la asignación.';
    }
  } catch (error) {
    if (!current()) return;
    context.staffAssignmentError = error.message;
    if (confirmed) {
      context.staffAssignmentMessage = 'La asignación se confirmó, pero no se pudo actualizar toda la vista. Relee el expediente; no repitas la asignación.';
      return;
    }
    if (context.retryableMutationOutcome(error)) context.staffClaimMutationRetry = { kind: 'assign', auth, claimId, claimVersion, generation, agencyId, actorId, role, assigneeMembershipId: membershipId, idempotencyKey };
    else if (context.staffClaimMutationRetry?.idempotencyKey === idempotencyKey) context.staffClaimMutationRetry = null;
    if (error.status === 412) {
      hideAssignees(context);
      try {
        const detail = await (await context.staffClaimsClientForSession()).read(claimId);
        if (!current()) return;
        context.staffClaimsDetail = detail;
        context.staffWorkflowGeneration++;
        context.staffWorkflowLoading = false;
        context.staffWorkflowState = null;
        context.staffWorkflowError = 'El flujo y el detalle tienen versiones diferentes. Vuelve a abrir el expediente.';
        context.staffClaimsPage = { items: [], nextCursor: null, error: 'La cartera cambió; actualiza la lectura.' };
        context.staffClaimsCursors = [null];
        await loadStaffAssigneesWithContext(context);
        if (owner.current()) context.staffAssignmentMessage = 'El claim se actualizó en otra sesión; revisa la versión vigente.';
      } catch (refreshError) { if (current()) { context.staffAssignmentError = refreshError.message; if (readAccessDenied(refreshError)) await context.handleStaffWorkflowReadDenied(refreshError, generation, claimId); } }
    }
    if (error.status === 422) {
      const ok = await loadStaffAssigneesWithContext(context);
      if (!owner.current()) return;
      if (ok) { context.staffAssignmentError = error.message; context.staffAssignmentMessage = 'La disponibilidad cambió; revisa la lista actualizada de responsables.'; }
      else if (context.staffCanAssign) context.staffAssignmentError = 'La asignación fue rechazada; no se pudieron actualizar los responsables. Vuelve a cargar el claim.';
    }
    if (error.status === 403 || error.status === 404) { context.staffCanAssign = false; hideAssignees(context); }
    if (error.status === 401) {
      context.staffCapabilitiesVerified = false;
      hideAssignees(context); context.renderStaffAuthGate();
      await context.handleStaffWorkflowReadDenied(error, generation, claimId);
    }
  } finally {
    if (owner.current()) {
      if (owner.core?.assignmentMutationToken === token) owner.core.assignmentMutationToken = null;
      if (!context.staffCanAssign || !context.staffCapabilitiesVerified) hideAssignees(context);
      if (workflowGeneration === context.staffWorkflowGeneration) context.staffWorkflowLoading = false;
      context.staffWorkflowMutation = false;
      context.renderStaffAuthGate();
    }
  }
}
