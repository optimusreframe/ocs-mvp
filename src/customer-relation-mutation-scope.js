export function customerRelationMutationAgencyMatches(expectedAgencyId, currentAgencyId) {
  return Boolean(expectedAgencyId && expectedAgencyId === currentAgencyId);
}

export function reconcileCustomerRelationMutation({ expectedAgencyId, currentAgencyId, isCurrent, invalidate, apply } = {}) {
  const sameAgency = customerRelationMutationAgencyMatches(expectedAgencyId, currentAgencyId);
  if (sameAgency) invalidate?.();
  if (!sameAgency || isCurrent?.() !== true) return { status: 'stale', committed: true, sameAgency };
  apply?.();
  return { status: 'applied', committed: true, sameAgency: true };
}
