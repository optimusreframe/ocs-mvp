export function taskAssignmentForAgency({ scopedAssignments = {}, legacyAssignments = {}, agencyId, demoAgencyId, taskTitle }) {
  if (!agencyId || !taskTitle) return '';
  const scoped = scopedAssignments?.[agencyId]?.[taskTitle];
  if (typeof scoped === 'string' && scoped) return scoped;
  if (agencyId === demoAgencyId) {
    const legacy = legacyAssignments?.[taskTitle];
    if (typeof legacy === 'string') return legacy;
  }
  return '';
}

export function setTaskAssignmentForAgency(scopedAssignments = {}, agencyId, taskTitle, assignee) {
  if (!agencyId || !taskTitle || typeof assignee !== 'string' || !assignee) return scopedAssignments;
  return {
    ...scopedAssignments,
    [agencyId]: { ...(scopedAssignments[agencyId] || {}), [taskTitle]: assignee },
  };
}
