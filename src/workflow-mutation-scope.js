export function workflowMutationAgencyMatches(expectedAgencyId, currentAgencyId) {
  return Boolean(expectedAgencyId && expectedAgencyId === currentAgencyId);
}

export function reconcileWorkflowMutation({ expectedAgencyId, currentAgencyId, isCurrent, invalidate, apply } = {}) {
  const sameAgency = workflowMutationAgencyMatches(expectedAgencyId, currentAgencyId);
  if (sameAgency) invalidate?.();
  if (!sameAgency || isCurrent?.() !== true) return { status: 'stale', committed: true, sameAgency };
  apply?.();
  return { status: 'applied', committed: true, sameAgency: true };
}
