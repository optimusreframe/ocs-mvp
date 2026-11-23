const PORTAL_SURFACES = Object.freeze(['progress', 'documents', 'requests', 'appointments', 'support']);

export function reconcilePortalVisibilityState(currentState, previousPolicy, nextPolicy) {
  const previous = previousPolicy && typeof previousPolicy === 'object' ? previousPolicy : {};
  const next = nextPolicy && typeof nextPolicy === 'object' ? nextPolicy : {};
  const revokedSurfaces = PORTAL_SURFACES.filter((surface) => previous[surface] !== false && next[surface] === false);
  if (!revokedSurfaces.length) return { state: currentState, revokedSurfaces };

  const state = {
    ...currentState,
    requestToken: (Number(currentState?.requestToken) || 0) + 1,
    loading: false,
    moreBusy: false,
    claimsMoreBusy: false,
    appointmentsMoreBusy: false,
    saving: false,
    visibilityRefreshRequired: true,
    pageError: '',
    claimsPageError: '',
    appointmentsPageError: '',
  };

  if (revokedSurfaces.includes('progress')) {
    state.welcomeRequestToken = (Number(currentState?.welcomeRequestToken) || 0) + 1;
    state.welcomeLoading = false;
    state.welcome = null;
    state.welcomeError = '';
    state.welcomeLanguage = '';
    state.claims = (currentState?.claims || []).map((claim) => ({
      id: claim.id,
      ...(typeof claim.claimNumber === 'string' ? { claimNumber: claim.claimNumber } : {}),
      ...(Array.isArray(claim.documents) ? { documents: claim.documents } : {}),
    }));
  }
  if (revokedSurfaces.includes('documents')) {
    state.claims = (currentState?.claims || []).map((claim) => ({ ...claim, documents: [] }));
  }
  if (revokedSurfaces.includes('appointments')) {
    state.appointments = [];
    state.appointmentsCursor = null;
    state.appointmentsError = '';
  }
  if (revokedSurfaces.includes('requests')) {
    state.items = [];
    state.nextCursor = null;
    state.loaded = true;
    state.message = '';
    state.error = '';
  }

  return { state, revokedSurfaces };
}
