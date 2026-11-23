import { approvalSourceState } from './approval-task-source.js';

export function canApplyApprovedInternalTask(item, { capabilities = [], busy = false } = {}) {
  const granted = new Set(capabilities);
  const sourceState=approvalSourceState(item);
  const typedSource=sourceState==='current';
  const parentAllowed=typedSource||sourceState==='legacy'&&typeof item?.claimId==='string';
  const typedCapabilities=!typedSource||['approvals.read','approvals.write','tasks.read',...(item.taskSource.parentType==='client'?['clients.read']:item.taskSource.parentType==='claim'?['claims.read']:[])].every(cap=>granted.has(cap));
  return !busy
    && item?.status === 'approved'
    && item?.actionType === 'ai_proposal'
    && item?.preview?.actionScope === 'internalTask'
    && parentAllowed
    && typedCapabilities
    && !item?.appliedTaskId
    && granted.has('approvals.decide')
    && granted.has('tasks.write');
}

export function buildInternalTaskApplication({ assigneeMembershipId, priority, dueAt = null, checklistRequired = false }) {
  if (typeof assigneeMembershipId !== 'string' || !assigneeMembershipId) throw new TypeError('An eligible assignee is required.');
  if (!['low', 'normal', 'high', 'urgent'].includes(priority)) throw new TypeError('Choose a supported task priority.');
  if (dueAt !== null && (typeof dueAt !== 'string' || !Number.isFinite(Date.parse(dueAt)))) throw new TypeError('The due date must be a valid date-time.');
  if (typeof checklistRequired !== 'boolean') throw new TypeError('Checklist requirement must be a boolean.');
  return { assigneeMembershipId, priority, dueAt, checklistRequired };
}
