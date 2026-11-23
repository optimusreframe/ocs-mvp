export function mortgageMutationAgencyMatches(expectedAgencyId, currentAgencyId) {
  return Boolean(expectedAgencyId && expectedAgencyId === currentAgencyId);
}

export function reconcileMortgageMutation({ expectedAgencyId, currentAgencyId, isCurrent, invalidate, apply } = {}) {
  const sameAgency = mortgageMutationAgencyMatches(expectedAgencyId, currentAgencyId);
  if (sameAgency) invalidate?.();
  if (!sameAgency || isCurrent?.() !== true) return { status: 'stale', committed: true, sameAgency };
  apply?.();
  return { status: 'applied', committed: true, sameAgency: true };
}
