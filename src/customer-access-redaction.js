export function redactCustomerTabState(customer, tab, message) {
  if (!customer || typeof customer !== 'object' || typeof tab !== 'string') return false;
  const safeMessage = typeof message === 'string' && message ? message : 'Se revocó el acceso a esta pestaña.';
  customer.data ||= {};
  customer.pageErrors ||= {};
  customer.data[tab] = { error: safeMessage };
  delete customer.pageErrors[tab];
  customer.busy = '';
  customer.editing = false;
  customer.message = safeMessage;
  if (tab === 'claims') {
    customer.claimDetail = { claimId: '', tab: 'tasks', data: {}, pageErrors: {}, busy: '', message: safeMessage, form: '', editItem: null };
  }
  if (tab === 'policies') {
    customer.policyDocuments = [];
    customer.policyDocumentsCursor = null;
    customer.policyDocumentsMoreBusy = false;
    customer.policyDocumentsMoreError = '';
    customer.policyDocumentsError = safeMessage;
    customer.policyDrafts = {};
    customer.policyDraftCursors = {};
    customer.policyDraftPageBusy = '';
    customer.policyDraftPageErrors = {};
    customer.policyDraftEditor = null;
    customer.policyMetadataEditor = null;
    customer.policyApplyEditor = null;
    customer.policyExtractionJobs = {};
    customer.policyExtractionJobBusy = '';
    customer.policyExtractionJobErrors = {};
    customer.policyExtractionJobMutation = '';
    customer.policyExtractionDraftDetailBusy = '';
    customer.policyDraftMessage = safeMessage;
  }
  return true;
}

export function applyPolicySourceReadFailure(customer, error) {
  const status = Number(error?.status) || 0;
  const message = typeof error?.message === 'string' && error.message.trim()
    ? error.message.trim()
    : 'No se pudo cargar la información de la póliza. Inténtalo de nuevo.';
  const accessDenied = [401, 403, 404].includes(status);
  if (accessDenied) redactCustomerTabState(customer, 'policies', message);
  return Object.freeze({ accessDenied, status, message });
}

export function redactCustomerClaimDetailState(detail, tab, message) {
  if (!detail || typeof detail !== 'object' || typeof tab !== 'string') return false;
  const safeMessage = typeof message === 'string' && message ? message : 'Se revocó el acceso a este claim.';
  detail.requestVersions ||= {};
  detail.requestVersions[tab] = (Number(detail.requestVersions[tab]) || 0) + 1;
  detail.data ||= {};
  detail.pageErrors ||= {};
  detail.data[tab] = { error: safeMessage };
  delete detail.pageErrors[tab];
  detail.busy = '';
  detail.message = safeMessage;
  if (detail.form === tab) {
    detail.form = '';
    detail.editItem = null;
  }
  return true;
}

export function redactCustomerMortgageMutationState(mortgage, status, message) {
  if (!mortgage || typeof mortgage !== 'object' || ![401, 403, 404].includes(Number(status))) return false;
  mortgage.items = [];
  mortgage.nextCursor = null;
  mortgage.moreError = '';
  mortgage.busy = false;
  mortgage.errorStatus = Number(status);
  mortgage.message = typeof message === 'string' && message ? message : 'Hipotecas no disponibles para esta perspectiva.';
  return true;
}

export function redactClaimsIndexState(state, message) {
  if (!state || typeof state !== 'object') return false;
  state.requestToken = (Number(state.requestToken) || 0) + 1;
  state.items = [];
  state.nextCursor = null;
  state.busy = false;
  state.error = typeof message === 'string' && message ? message : 'No se pudo verificar el acceso a la cartera.';
  state.loaded = true;
  return true;
}

export function redactWelcomeTemplateHistoryState(workspace, message) {
  if (!workspace || typeof workspace !== 'object') return false;
  workspace.welcomeTemplateHistoryRequest = (Number(workspace.welcomeTemplateHistoryRequest) || 0) + 1;
  workspace.welcomeTemplateHistory = [];
  workspace.welcomeTemplateHistoryCursor = null;
  workspace.welcomeTemplateHistoryLoading = false;
  workspace.welcomeTemplateHistoryError = typeof message === 'string' && message ? message : 'No se pudo verificar el acceso al historial.';
  return true;
}

export function redactClaimPublicationRecipients(detail, message) {
  if (!detail || typeof detail !== 'object') return false;
  detail.publicationPolicyholdersRequest = (Number(detail.publicationPolicyholdersRequest) || 0) + 1;
  detail.publicationPolicyholders = undefined;
  detail.publicationPolicyholdersBusy = false;
  detail.publicationPolicyholdersError = typeof message === 'string' && message ? message : 'No se pudo verificar el acceso a los destinatarios.';
  return true;
}
