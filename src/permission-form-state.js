const restrictedFormCapabilities = Object.freeze({
  approvals: 'approvals.write',
  tasks: 'tasks.write',
  calendar: 'calendar.write',
});

export function capabilityDecision({ role, activeRole, capabilities, status }, capability) {
  if (status !== 'ready' || role !== activeRole || !Array.isArray(capabilities)) return 'unavailable';
  return capabilities.includes(capability) ? 'allowed' : 'denied';
}

export function clearCustomerDataOnActorChange(customer, directory) {
  if (customer) {
    customer.clientId = '';
    customer.data = {};
    customer.intakeProgress = { actor: '', agencyContext: '', clientId: '', requestContextVersion: 0, status: 'idle', records: null, error: '' };
    customer.pageErrors = {};
    customer.busy = '';
    customer.editing = false;
    customer.welcomeDraftQuery = '';
    customer.policyIntakeOpen = false;
    customer.policyDocuments = [];
    customer.policyDocumentsCursor = null;
    customer.policyDocumentsMoreBusy = false;
    customer.policyDocumentsMoreError = '';
    customer.policyDocumentsError = '';
    customer.policyUploadError = '';
    customer.policyDrafts = {};
    customer.policyDraftCursors = {};
    customer.policyDraftPageBusy = '';
    customer.policyDraftPageErrors = {};
    customer.policyExtractionJobs = {};
    customer.policyExtractionJobBusy = '';
    customer.policyExtractionJobErrors = {};
    customer.policyExtractionJobMutation = '';
    customer.policyExtractionDraftDetailBusy = '';
    customer.policyDraftEditor = null;
    customer.policyMetadataEditor = null;
    customer.policyApplyEditor = null;
    customer.policyDraftMessage = '';
    customer.claimEditPolicyChoices = { actor: '', clientId: '', request: 0, busy: false, error: '', items: [] };
    customer.claimDetail = { claimId: '', tab: 'tasks', data: {}, busy: '', message: '', form: '', editItem: null };
  }
  if (directory) {
    directory.items = [];
    directory.query = '';
    directory.busy = false;
    directory.error = '';
    directory.nextCursor = null;
    directory.moreBusy = false;
    directory.pageError = '';
  }
}

function clearCustomerDocumentReadModels(customer, message) {
  if (!customer) return;
  if (customer.data) customer.data.documents = null;
  if (customer.pageErrors) delete customer.pageErrors.documents;
  if (customer.claimDetail) {
    customer.claimDetail.data ||= {};
    customer.claimDetail.data.documents = null;
  }
  if (customer.claimDetail?.pageErrors) delete customer.claimDetail.pageErrors.documents;
  customer.policyDocuments = [];
  customer.policyDocumentsCursor = null;
  customer.policyDocumentsMoreBusy = false;
  customer.policyDocumentsMoreError = '';
  customer.policyDocumentsError = message;
  customer.policyUploadError = '';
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
  customer.policyDraftMessage = message;
}

export function clearCustomerDataOutsideAccessPolicy(customer, accessPolicy, isAdmin = false) {
  if (isAdmin || !customer) return;
  if (accessPolicy?.clientContactVisibility !== 'visible') {
    const profile = customer.data?.profile?.body;
    if (profile) {
      profile.email = '';
      profile.phone = '';
    }
  }
  if (accessPolicy?.mortgageVisibility !== 'visible') {
    const mortgages = customer.data?.mortgages;
    if (mortgages?.body) mortgages.body.items = [];
    else if (mortgages) mortgages.items = [];
    // This page mixes document types, so discard it before the next read is
    // evaluated under the refreshed visibility policy.
    clearCustomerDocumentReadModels(customer, 'Los documentos de póliza y sus borradores están ocultos por la política de visibilidad Mortgage.');
    customer.policyIntakeOpen = false;
    if (customer.intakeProgress) customer.intakeProgress = { ...customer.intakeProgress, status: 'idle', records: null, error: '' };
  }
}

export function invalidateRequestContext(context) {
  context.version = (Number.isSafeInteger(context.version) ? context.version : 0) + 1;
  return context.version;
}

export function isRequestContextCurrent(context, version) {
  return Number.isSafeInteger(version) && context?.version === version;
}

export function clearFormsWithoutCapabilities(formStates, hasCapability) {
  for (const [key, capability] of Object.entries(restrictedFormCapabilities)) {
    if (hasCapability(capability)) continue;
    const state = formStates[key];
    if (!state) continue;
    state.form = '';
    state.editing = null;
    if ('formError' in state) state.formError = '';
    if ('taskFormClaimId' in state) state.taskFormClaimId = '';
    if ('formAssigneeId' in state) state.formAssigneeId = '';
  }

  const customer = formStates.customer;
  if (customer) {
    const editing = customer.editing;
    const editCapability = editing === 'profile' || editing === 'new-client'
      ? 'clients.write'
      : editing?.kind === 'claims'
        ? 'claims.write'
        : ['properties', 'policies'].includes(editing?.kind)
          ? 'clients.write'
          : null;
    if (editing && editCapability && !hasCapability(editCapability)) customer.editing = false;

    const detail = customer.claimDetail;
    const detailCapability = { tasks: 'tasks.write', documents: 'documents.write', notes: 'notes.write' }[detail?.tab];
    if (detail?.form && (!detailCapability || !hasCapability(detailCapability))) {
      detail.form = '';
      detail.editItem = null;
    }

    if (!hasCapability('clients.read')) {
      customer.policyDocuments = [];
      customer.policyDocumentsCursor = null;
      customer.policyDocumentsMoreBusy = false;
      customer.policyDocumentsMoreError = '';
      customer.policyDocumentsError = '';
      customer.policyDrafts = {};
      customer.policyDraftCursors = {};
      customer.policyDraftPageBusy = '';
      customer.policyDraftPageErrors = {};
      customer.policyDraftEditor = null;
      customer.policyApplyEditor = null;
      customer.policyIntakeOpen = false;
    }
    if (!hasCapability('documents.read')) {
      clearCustomerDocumentReadModels(customer, 'Los documentos están ocultos para este rol.');
      if (detail) detail.data ||= {};
    }
    if (!hasCapability('documents.write')) customer.policyIntakeOpen = false;
    if (!hasCapability('documents.extract')) customer.policyDraftEditor = null;
    if (!hasCapability('documents.review_extraction') || !hasCapability('clients.write')) customer.policyApplyEditor = null;
  }

  const directory = formStates.clientDirectory;
  if (directory && !hasCapability('clients.read')) {
    directory.items = [];
    directory.query = '';
    directory.error = '';
    directory.nextCursor = null;
    directory.moreBusy = false;
    directory.pageError = '';
  }
}
