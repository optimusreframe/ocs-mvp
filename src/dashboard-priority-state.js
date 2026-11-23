const reasons = new Set(['all', 'overdue', 'due_today']);
const priorities = new Set(['all', 'urgent', 'high', 'normal', 'low']);
const sortModes = new Set(['due_asc', 'urgency_desc', 'assignee_asc']);
const urgency = Object.freeze({ urgent: 0, high: 1, normal: 2, low: 3 });

function compareText(left, right) {
  return String(left ?? '').localeCompare(String(right ?? ''), undefined, { numeric: true, sensitivity: 'base' });
}

export function filterAndSortDashboardPriorities(items, { reason = 'all', priority = 'all', assignee = 'all', sort = 'due_asc' } = {}) {
  if (!Array.isArray(items)) return [];
  const selectedReason = reasons.has(reason) ? reason : 'all';
  const selectedPriority = priorities.has(priority) ? priority : 'all';
  const selectedSort = sortModes.has(sort) ? sort : 'due_asc';
  const rows = items.filter((item) => item
    && (selectedReason === 'all' || item.reason === selectedReason)
    && (selectedPriority === 'all' || item.priority === selectedPriority)
    && (assignee === 'all' || item.assigneeMembershipId === assignee));
  rows.sort((left, right) => {
    let compared = 0;
    if (selectedSort === 'urgency_desc') {
      compared = (urgency[left.priority] ?? 4) - (urgency[right.priority] ?? 4);
    } else if (selectedSort === 'assignee_asc') {
      compared = compareText(left.assigneeMembershipId, right.assigneeMembershipId);
    } else {
      compared = Date.parse(left.dueAt) - Date.parse(right.dueAt);
    }
    return compared || compareText(left.id, right.id);
  });
  return rows;
}
