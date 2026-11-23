const taskPriorities = new Set(['low', 'normal', 'high', 'urgent']);
const approvalActionTypes = new Set([
  'email_draft',
  'sms_draft',
  'call_note',
  'document_generation',
  'portal_update',
  'ai_proposal',
  'payment_proposal',
  'signature_packet',
  'workflow_change',
]);
const aiActionScopes = new Set(['search', 'internalTask', 'emailDraft', 'smsDraft', 'callNote', 'documentGeneration', 'portalPublish', 'signaturePacket', 'workflowChange', 'financialChange']);

export function buildAutomationAction({
  type,
  title = '',
  summary = '',
  priority = 'normal',
  approvalActionType = 'email_draft',
  actionScope = '',
  delayMinutes,
} = {}) {
  const delay = delayMinutes === '' || delayMinutes == null ? null : Number(delayMinutes);
  if (delay !== null && (!Number.isInteger(delay) || delay < 1 || delay > 10080)) {
    throw new Error('La demora debe ser de 1 a 10080 minutos.');
  }
  const delayed = delay === null ? {} : { delayMinutes: delay };
  if (type === 'create_task_draft') {
    const taskTitle = String(title).trim();
    if (!taskTitle || taskTitle.length > 120 || !taskPriorities.has(priority)) {
      throw new Error('La propuesta de tarea no es válida.');
    }
    return Object.freeze({ type, title: taskTitle, priority, ...delayed });
  }
  if (type === 'request_human_approval') {
    const approvalSummary = String(summary).trim();
    const isAiProposal = approvalActionType === 'ai_proposal';
    if (!approvalActionTypes.has(approvalActionType) || approvalSummary.length < 10 || approvalSummary.length > 240 || (isAiProposal && !aiActionScopes.has(actionScope)) || (!isAiProposal && actionScope)) {
      throw new Error('La solicitud de aprobación no es válida.');
    }
    return Object.freeze({ type, actionType: approvalActionType, summary: approvalSummary, ...(isAiProposal ? { actionScope } : {}), ...delayed });
  }
  throw new Error('El tipo de propuesta no es compatible.');
}

// Hidden form controls remain successful controls and can still appear in
// FormData. Only AI proposals carry an action scope; ignore the hidden default
// value for every other approval type.
export function buildAutomationActionFromForm({
  type,
  title = '',
  summary = '',
  priority = 'normal',
  approvalActionType = 'email_draft',
  actionScope = '',
  delayMinutes,
} = {}) {
  return buildAutomationAction({
    type,
    title,
    summary,
    priority,
    approvalActionType,
    actionScope: approvalActionType === 'ai_proposal' ? actionScope : '',
    delayMinutes,
  });
}
