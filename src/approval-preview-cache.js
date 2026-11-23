export function invalidateApprovalPreviewCache(state) {
  state.requestToken = (Number(state.requestToken) || 0) + 1;
  state.claimReferenceRequest = (Number(state.claimReferenceRequest) || 0) + 1;
  state.claimsRequest = (Number(state.claimsRequest) || 0) + 1;
  state.actor = '';
  state.items = [];
  state.claims = [];
  state.claimsActor = '';
  state.claimsCursor = null;
  state.claimsLoading = false;
  state.claimsMoreBusy = false;
  state.claimsPageError = '';
  state.signatureDocsRequest = (Number(state.signatureDocsRequest) || 0) + 1;
  state.signatureDocs = [];
  state.signatureDocsClaimId = '';
  state.signatureDocsLoading = false;
  state.signatureDocsError = '';
  state.nextCursor = null;
  state.moreBusy = false;
  state.pageError = '';
  state.busy = false;
  state.error = '';
  state.loaded = false;
  state.form = '';
  state.editing = null;
  state.selectedId = '';
  state.confirmation = null;
  state.replacementState = null;
  state.focusId = '';
  invalidateApprovalTaskPreparation(state);
}

export function synchronizeApprovalAgencyContext(state, emailDrafts, context) {
  if (typeof context !== 'string' || !context) throw new TypeError('An approval agency context is required.');
  const changed = Boolean(state.context && state.context !== context);
  if (changed) {
    invalidateApprovalPreviewCache(state);
    state.q = '';
    state.status = '';
    state.focusId = '';
    state.message = 'La agencia o los permisos cambiaron; actualiza la bandeja para cargar propuestas autorizadas.';
    if (emailDrafts) {
      emailDrafts.request = (Number(emailDrafts.request) || 0) + 1;
      emailDrafts.actor = '';
      emailDrafts.context = '';
      emailDrafts.items = [];
      emailDrafts.nextCursor = null;
      emailDrafts.busy = false;
      emailDrafts.moreBusy = false;
      emailDrafts.error = '';
      emailDrafts.pageError = '';
    }
  }
  state.context = context;
  return changed;
}

export function invalidateApprovalTaskPreparation(state) {
  state.taskAssigneeRequest = (Number(state.taskAssigneeRequest) || 0) + 1;
  state.taskAssignees = [];
  state.taskAssigneesCursor = null;
  state.taskAssigneesPageError = '';
  state.taskFormDraft = null;
  state.taskFormId = '';
  state.taskAssigneesLoading = false;
  state.taskAssigneesError = '';
  state.taskApplyBusy = false;
}
