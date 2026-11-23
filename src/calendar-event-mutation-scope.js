export function calendarMutationAgencyMatches(expectedAgencyId, currentAgencyId) {
  return Boolean(expectedAgencyId && expectedAgencyId === currentAgencyId);
}

export function reconcileCalendarEventMutation({ expectedAgencyId, currentAgencyId, isCurrent, invalidate, apply } = {}) {
  const sameAgency = calendarMutationAgencyMatches(expectedAgencyId, currentAgencyId);
  if (sameAgency) invalidate?.();
  if (!sameAgency || isCurrent?.() !== true) return { status: 'stale', committed: true, sameAgency };
  apply?.();
  return { status: 'applied', committed: true, sameAgency: true };
}
