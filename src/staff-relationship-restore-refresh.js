import {redactStaffClaimScopeAfterDeniedRead} from './staff-claim-edit.js';
import {loadStaffClientRecordsWithContext} from './staff-client-dossier.js';
import {loadStaffRelationshipHistoryWithContext} from './staff-relationship-history-reader.js';
import {refreshStaffActivityWithContext} from './staff-activity-reader.js';
export async function refreshRelationshipRestoreReads(context, {client, scope, floor}) {
  const current = () => scope.current() && context.staffCapabilitiesVerified;
  if (!current()) return;
  const filters = {q: context.staffClaimsQuery, status: context.staffClaimsStatus, sort: context.staffClaimsSort};
  const sameFilters = () => filters.q === context.staffClaimsQuery && filters.status === context.staffClaimsStatus && filters.sort === context.staffClaimsSort;
  const confirmed = Boolean(context.staffRelationshipRestoreResult?.result);
  const failures = [], requestedWorkflow = context.staffCanReadWorkflow && !context.staffWorkflowReadDenied, requestedOptions = context.staffCanAssign, requestedDossier = context.staffClientCanRead && Boolean(context.staffClientProfile);
  const read = async (kind, run) => {
    if (!current()) return {skipped: true};
    try {const value = await run();return {value};}
    catch (error) {
      if (!current()) return {skipped: true};
      if (error.status === 401 || ['summary', 'list'].includes(kind) && [403, 404].includes(error.status)) await redactStaffClaimScopeAfterDeniedRead(context, error, scope);
      else if (kind === 'workflow' && [403, 404].includes(error.status)) await context.handleStaffWorkflowReadDenied(error, scope.generation, scope.claimId);
      else if (kind === 'options' && [403, 404].includes(error.status)) {context.staffCanAssign = false;context.staffAssignees = [];context.staffCurrentAssigneeId = null;context.staffAssignmentReadBlocked = true;}
      return {error};
    }
  };
  const summaryPromise = read('summary', () => client.read(scope.claimId, scope.clientId));
  const listPromise = read('list', () => client.list({cursor: null, ...filters}));
  const workflowPromise = requestedWorkflow ? read('workflow', () => client.readWorkflow(scope.claimId)) : Promise.resolve({skipped: true});
  const optionsPromise = requestedOptions ? read('options', () => client.readAssignees(scope.claimId)) : Promise.resolve({skipped: true});
  const historyPromise = loadStaffRelationshipHistoryWithContext(context);
  const activityPromise = refreshStaffActivityWithContext(context);
  const summary = await summaryPromise;if (!current()) {await Promise.allSettled([listPromise, workflowPromise, optionsPromise, historyPromise, activityPromise]);return;}
  const validSummary = summary.value?.id === scope.claimId && summary.value?.clientId === scope.clientId && Number.isSafeInteger(summary.value.version) && summary.value.version >= floor && summary.value.version >= context.staffClaimsDetail.version;
  if (validSummary) context.staffClaimsDetail = summary.value;else failures.push('detalle');
  const dossierPromise = context.staffClientCanRead && context.staffClientProfile ? loadStaffClientRecordsWithContext(context) : Promise.resolve();
  const [page, workflow, options] = await Promise.all([listPromise, workflowPromise, optionsPromise]);await Promise.allSettled([historyPromise, activityPromise, dossierPromise]);if (!current()) return;
  if (sameFilters()) {
    const row = page.value?.items?.find(item => item.id === scope.claimId), detail = context.staffClaimsDetail;
    if (page.value && (!row || row.stage === detail.stage && row.status === detail.status && row.clientName === detail.clientName)) context.staffClaimsPage = page.value;
    else {failures.push('cartera');context.staffClaimsPage = {items: [], nextCursor: null, error: confirmed ? 'El vínculo se confirmó; actualiza la cartera.' : 'El expediente cambió; actualiza la cartera.'};}
  } else failures.push('filtros');
  context.staffWorkflowLoading = false;
  if (requestedWorkflow && context.staffCanReadWorkflow && !context.staffWorkflowReadDenied) {
    if (workflow.value?.id === scope.claimId && workflow.value.version === context.staffClaimsDetail.version) {context.staffWorkflowState = workflow.value;context.staffWorkflowError = '';}
    else {failures.push('flujo');context.staffWorkflowState = null;context.staffWorkflowError = 'El vínculo cambió; relee el flujo.';}
  }
  if (requestedOptions && context.staffCanAssign) {
    if (options.value) {context.staffAssignees = options.value.items;context.staffCurrentAssigneeId = options.value.assigneeMembershipId;context.staffAssignmentReadBlocked = false;context.staffAssignmentError = '';}
    else {failures.push('responsables');context.staffAssignmentReadBlocked = true;context.staffAssignmentError = 'No se pudo verificar la lista de responsables.';}
  }
  const historyValid = !context.staffRelationshipHistoryError && context.staffRelationshipHistoryPage?.claimId === scope.claimId;
  context.staffRelationshipRestoreReadBlocked = !validSummary || !historyValid;
  if (!historyValid) failures.push('historial');
  if (requestedWorkflow && (!context.staffCanReadWorkflow || context.staffWorkflowReadDenied)) failures.push('flujo');
  if (requestedOptions && !context.staffCanAssign) failures.push('responsables');
  if (context.staffActivityError || requestedDossier && (!context.staffClientCanRead || !context.staffClientRecords || Object.values(context.staffClientRecordErrors || {}).some(Boolean))) failures.push('proyecciones');
  context.staffRelationshipHistoryMessage = confirmed ? failures.length ? 'La restauración se confirmó, pero faltan lecturas. Actualiza la vista; no repitas la restauración.' : 'La asociación y la vista están actualizadas.' : 'La restauración fue rechazada. Revisa las lecturas actuales antes de confirmar otra.';context.renderStaffAuthGate();
}
