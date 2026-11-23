export function clearFinanceMirrorForDeniedAccess(mirror, actor, role) {
  mirror.request += 1;
  mirror.contextRevision = (Number.isSafeInteger(mirror.contextRevision) ? mirror.contextRevision : 0) + 1;
  mirror.actor = actor;
  mirror.items = [];
  mirror.nextCursor = null;
  mirror.summary = { total: 0, carrierPaymentsCents: 0, matchedCount: 0, reviewCount: 0 };
  mirror.loading = false;
  mirror.pageError = '';
  mirror.loaded = false;
  mirror.claims = [];
  mirror.claimsLoaded = false;
  mirror.editing = null;
  mirror.pendingAnnotationAttempt = null;
  mirror.pendingAnnotationUncertain = false;
  mirror.error = `La perspectiva ${role} no tiene permiso para leer el mirror financiero. Cambia a Accounting para esta vista demo.`;
  return mirror;
}

export function clearFinanceMirrorForAgencyChange(mirror, agencyId) {
  mirror.request += 1;
  mirror.contextRevision = (Number.isSafeInteger(mirror.contextRevision) ? mirror.contextRevision : 0) + 1;
  mirror.agencyId = agencyId;
  mirror.items = [];
  mirror.demoFilteredItems = [];
  mirror.nextCursor = null;
  mirror.summary = { total: 0, carrierPaymentsCents: 0, matchedCount: 0, reviewCount: 0 };
  mirror.loading = false;
  mirror.error = '';
  mirror.pageError = '';
  mirror.loaded = false;
  mirror.claims = [];
  mirror.claimsLoaded = false;
  mirror.editing = null;
  mirror.pendingAnnotationAttempt = null;
  mirror.pendingAnnotationUncertain = false;
  return mirror;
}
