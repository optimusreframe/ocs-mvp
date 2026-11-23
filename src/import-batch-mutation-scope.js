export function importMutationAgencyMatches(expectedAgencyId, currentAgencyId) {
  return Boolean(expectedAgencyId && expectedAgencyId === currentAgencyId);
}

export function reconcileImportBatchMutation({ expectedAgencyId, currentAgencyId, isCurrent, invalidate, apply } = {}) {
  const sameAgency = importMutationAgencyMatches(expectedAgencyId, currentAgencyId);
  if (sameAgency) invalidate?.();
  if (!sameAgency || isCurrent?.() !== true) return { status: 'stale', committed: true, sameAgency };
  apply?.();
  return { status: 'applied', committed: true, sameAgency: true };
}
