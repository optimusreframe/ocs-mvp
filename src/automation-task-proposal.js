const taskPriorities = new Set(['low', 'normal', 'high', 'urgent']);

export function applyAutomationTaskProposal(proposal, items, { id, now = Date.now() } = {}) {
  if (!proposal || proposal.action?.type !== 'create_task_draft'
      || proposal.status !== 'approved_demo'
      || !Array.isArray(items)
      || typeof proposal.id !== 'string' || !proposal.id.trim()
      || typeof proposal.ruleId !== 'string' || !proposal.ruleId.trim()
      || typeof proposal.action.title !== 'string' || !proposal.action.title.trim()
      || !taskPriorities.has(proposal.action.priority)
      || typeof id !== 'string' || !id.trim()
      || !Number.isFinite(now)) return null;

  const existing = items.find(item => item?.automationProposalId === proposal.id);
  const task = existing ?? {
    id,
    title: proposal.action.title.trim(),
    claimRef: typeof proposal.claimRef === 'string' ? proposal.claimRef : '',
    status: 'open',
    dueDate: '',
    priority: proposal.action.priority,
    automationProposalId: proposal.id,
    automationRuleId: proposal.ruleId,
    createdAt: now,
    updatedAt: now,
  };
  return {
    items: existing ? items : [task, ...items],
    created: !existing,
    task,
    proposal: { ...proposal, status: 'applied_demo', appliedTaskId: task.id, appliedAt: existing?.createdAt ?? now, updatedAt: now },
  };
}
