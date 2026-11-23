export function approvalStatusForAgency({ scopedStatuses = {}, legacyStatuses = {}, agencyId, demoAgencyId, label }) {
  if (!agencyId || !label) return '';
  const scoped = scopedStatuses?.[agencyId]?.[label];
  if (typeof scoped === 'string' && scoped) return scoped;
  if (agencyId === demoAgencyId) {
    const legacy = legacyStatuses?.[label];
    if (typeof legacy === 'string') return legacy;
  }
  return '';
}

export function setApprovalStatusForAgency(scopedStatuses = {}, agencyId, label, status) {
  if (!agencyId || !label || typeof status !== 'string' || !status) return scopedStatuses;
  return {
    ...scopedStatuses,
    [agencyId]: { ...(scopedStatuses[agencyId] || {}), [label]: status },
  };
}
