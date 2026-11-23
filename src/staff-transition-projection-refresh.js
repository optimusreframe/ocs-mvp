import {readStaffPortfolioPage} from './staff-portfolio-query.js';
import { readAccessDenied } from './read-access-denied.js';

// These are independent live reads, not an atomic snapshot. Never restore a
// projection older than the confirmed mutation or combine mismatched Workflow.
export async function refreshConfirmedClaimTransition(context, {
  client, claimId, isCurrent, handleReadDenied, refreshActivity, kind = 'transition'
}) {
  if (!isCurrent()) return;
  const assignment = kind === 'assignment';
  const canReadWorkflow = () => !assignment || context.staffCapabilitiesVerified && context.staffCanReadWorkflow && !context.staffWorkflowReadDenied;
  const workflowRequested = canReadWorkflow();
  const confirmedVersion = context.staffClaimsDetail.version;
  const filters = { q: context.staffClaimsQuery, status: context.staffClaimsStatus, sort: context.staffClaimsSort };
  const sameFilters = () => Object.entries(filters).every(([key, value]) =>
    context[{ q: 'staffClaimsQuery', status: 'staffClaimsStatus', sort: 'staffClaimsSort' }[key]] === value);
  const results = await Promise.allSettled([
    Promise.resolve().then(() => client.read(claimId)),
    Promise.resolve().then(() => readStaffPortfolioPage(context,client,{ cursor: null, ...filters })),
    workflowRequested ? Promise.resolve().then(() => client.readWorkflow(claimId)) : Promise.resolve(null)
  ]);
  if (!isCurrent()) return;
  context.staffWorkflowLoading = false;
  const denied = results.find(result => result.status === 'rejected' && readAccessDenied(result.reason));
  if (denied) {
    context.staffClaimsPage = { items: [], nextCursor: null, error: 'No se pudo verificar la cartera; actualiza la lectura.' };
    await handleReadDenied(denied.reason);
    return;
  }
  const [detail, page, workflow] = results;
  const failures = [];
  const validVersion = value => value?.id === claimId && Number.isInteger(value.version) && value.version >= confirmedVersion;
  if (detail.status === 'fulfilled' && validVersion(detail.value)) {
    context.staffClaimsDetail = detail.value;
  } else failures.push('detalle');
  const version = context.staffClaimsDetail.version;
  if (sameFilters()) {
    const staleRow = page.status === 'fulfilled' && page.value?.items?.some(item => item.id === claimId && (item.stage !== context.staffClaimsDetail.stage || item.status !== context.staffClaimsDetail.status));
    if (page.status === 'fulfilled' && Array.isArray(page.value?.items) && !staleRow) {
      context.staffClaimsPage = page.value;
    } else {
      failures.push('cartera');
      context.staffClaimsPage = { items: [], nextCursor: null, error: assignment ? 'La asignación se confirmó, pero no se pudo actualizar la cartera. Reintenta la lectura.' : 'La etapa se confirmó, pero no se pudo actualizar la cartera. Reintenta la lectura.' };
    }
  } else failures.push('filtros');
  if (!canReadWorkflow()) {
    context.staffWorkflowState = null;
    context.staffWorkflowError = '';
  } else if (workflow.status === 'fulfilled' && validVersion(workflow.value) && workflow.value.version === version) {
    context.staffWorkflowState = workflow.value;
    context.staffWorkflowError = '';
  } else {
    failures.push('flujo');
    context.staffWorkflowState = null;
    context.staffWorkflowError = assignment ? 'La asignación se confirmó, pero el flujo necesita una nueva lectura.' : 'La etapa se confirmó, pero el flujo necesita una nueva lectura.';
  }
  context[assignment ? 'staffAssignmentMessage' : 'staffWorkflowMessage'] = assignment
    ? failures.length ? 'La asignación se confirmó, pero no se pudo actualizar toda la vista. Relee el expediente; no repitas la asignación.' : 'Responsable actualizado en el claim.'
    : failures.length
    ? 'La etapa se confirmó, pero no se pudo actualizar toda la vista. Actualiza la lectura; no repitas la transición.'
    : 'Etapa actualizada en el expediente.';
  refreshActivity();
}
