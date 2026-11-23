const PRIORITIES = new Set(['low', 'normal', 'high', 'urgent']);

export function applyWhatsAppTaskProposal(proposal, tasks, { id, now = Date.now() } = {}) {
  if (!proposal || proposal.status !== 'approved_demo' || typeof proposal.id !== 'string' || !proposal.id.trim()
      || typeof proposal.title !== 'string' || !proposal.title.trim() || proposal.title.length > 120
      || typeof proposal.claimReference !== 'string' || !proposal.claimReference.trim() || proposal.claimReference.length > 200
      || typeof proposal.claimId !== 'string' || !proposal.claimId.trim()
      || !PRIORITIES.has(proposal.priority) || !Number.isInteger(proposal.dueDays) || proposal.dueDays < 0 || proposal.dueDays > 365
      || !Array.isArray(tasks) || typeof id !== 'string' || !id.trim() || !Number.isFinite(now) || now < 0) return null;

  const existing = tasks.find(task => task?.assistantProposalId === proposal.id);
  const dueDate = new Date(now + proposal.dueDays * 86_400_000).toISOString().slice(0, 10);
  const task = existing || {
    id,
    title: proposal.title.trim(),
    claimRef: proposal.claimReference,
    status: 'open',
    dueDate,
    priority: proposal.priority,
    assistantProposalId: proposal.id,
    createdAt: now,
    updatedAt: now,
  };
  return Object.freeze({
    tasks: existing ? tasks : Object.freeze([task, ...tasks]),
    task,
    created: !existing,
    proposal: Object.freeze({ ...proposal, status: 'applied_demo', appliedTaskId: task.id, appliedAt: task.createdAt, updatedAt: now }),
  });
}
