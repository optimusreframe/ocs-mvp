const SYNTHETIC_EVENTS = Object.freeze({
  'claim.created': Object.freeze({ claimId: 'CLM-DEMO-101', stage: 'intake', lossType: 'water', region: 'FL' }),
  'claim.stage_changed': Object.freeze({ claimId: 'CLM-DEMO-102', fromStage: 'intake', toStage: 'review' }),
  'task.created': Object.freeze({ taskId: 'TSK-DEMO-201', claimId: 'CLM-DEMO-101', priority: 'normal', status: 'open' }),
  'task.status_changed': Object.freeze({ taskId: 'TSK-DEMO-202', claimId: 'CLM-DEMO-102', fromStatus: 'open', toStatus: 'blocked', priority: 'high' }),
  'task.assigned': Object.freeze({ taskId: 'TSK-DEMO-203', claimId: 'CLM-DEMO-101', parentType: 'claim', fromAssigneeMembershipId: '71111111-1111-4111-8111-111111111111', toAssigneeMembershipId: '71111111-1111-4111-8111-aaaaaaaaaaaa', priority: 'normal', status: 'open' }),
  'task.due_date_changed': Object.freeze({ taskId: 'TSK-DEMO-204', claimId: 'CLM-DEMO-101', parentType: 'claim', fromDueAt: 'none', toDueAt: '2026-12-01T17:00:00.123456Z', priority: 'high', status: 'open' }),
});

export function automationSyntheticEvent(trigger) {
  if (!Object.hasOwn(SYNTHETIC_EVENTS, trigger)) throw new TypeError('Unsupported synthetic event.');
  return { ...SYNTHETIC_EVENTS[trigger], ...(trigger.startsWith('task.') ? { parentType: 'claim' } : {}) };
}

const allowedActions = new Set(['create_task_draft', 'request_human_approval']);
const priorities = new Set(['low', 'normal', 'high', 'urgent']);

function matchesCondition(condition, event) {
  if (!condition || !Object.hasOwn(event, condition.field)) return false;
  const actual = String(event[condition.field]);
  const expected = Array.isArray(condition.value) ? condition.value.map(String) : String(condition.value);
  if (condition.operator === 'neq') return actual !== expected;
  if (condition.operator === 'in') return Array.isArray(expected) && expected.includes(actual);
  if (condition.operator === 'not_in') return Array.isArray(expected) && !expected.includes(actual);
  return condition.operator === 'eq' && !Array.isArray(expected) && actual === expected;
}

export function previewAutomationRule(rule, { runId, now = Date.now() } = {}) {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)
      || typeof rule.id !== 'string' || !rule.id.trim()
      || typeof rule.name !== 'string' || !rule.name.trim()
      || !Number.isSafeInteger(rule.version) || rule.version < 1
      || !Object.hasOwn(SYNTHETIC_EVENTS, rule.trigger)
      || !Array.isArray(rule.conditions) || !rule.conditions.length || rule.conditions.length > 20
      || !Array.isArray(rule.actions) || !rule.actions.length || rule.actions.length > 10
      || !rule.actions.every(action => action && allowedActions.has(action.type))
      || typeof runId !== 'string' || !runId.trim() || !Number.isFinite(now)) {
    throw new TypeError('La regla o la ejecución sintética no es válida.');
  }
  const event = automationSyntheticEvent(rule.trigger);
  const matched = rule.conditions.every(condition => matchesCondition(condition, event));
  const proposals = matched ? rule.actions.map((action, index) => ({
    id: `${runId}:${index + 1}`,
    runId,
    ruleId: rule.id,
    ruleName: rule.name,
    ruleVersion: rule.version,
    claimRef: event.claimId || '',
    action: { ...action },
    status: 'pending_review',
    createdAt: now,
    updatedAt: now,
  })) : [];
  const run = {
    id: runId,
    ruleId: rule.id,
    ruleName: rule.name,
    ruleVersion: rule.version,
    trigger: rule.trigger,
    event,
    matched,
    proposalIds: proposals.map(proposal => proposal.id),
    createdAt: now,
    executionEnabled: false,
    externalEffects: 0,
  };
  return Object.freeze({ run: Object.freeze(run), proposals: Object.freeze(proposals.map(proposal => Object.freeze(proposal))), event: Object.freeze(event), matched, executionEnabled: false, externalEffects: 0 });
}

export function editAutomationReviewProposal(proposal, fields, now = Date.now()) {
  if (!proposal || proposal.status !== 'pending_review' || !fields || typeof fields !== 'object' || Array.isArray(fields) || !Number.isFinite(now)) return null;
  if (proposal.action?.type === 'create_task_draft') {
    const title = typeof fields.title === 'string' ? fields.title.trim() : '';
    const priority = fields.priority;
    if (!title || title.length > 200 || !priorities.has(priority)) return null;
    return { ...proposal, action: { ...proposal.action, title, priority }, updatedAt: now };
  }
  if (proposal.action?.type === 'request_human_approval') {
    const summary = typeof fields.summary === 'string' ? fields.summary.trim() : '';
    if (!summary || summary.length > 2000) return null;
    return { ...proposal, action: { ...proposal.action, summary }, updatedAt: now };
  }
  return null;
}

export function decideAutomationReviewProposal(proposal, decision, now = Date.now()) {
  if (!proposal || proposal.status !== 'pending_review' || !['approve', 'reject'].includes(decision) || !Number.isFinite(now)) return null;
  return { ...proposal, status: decision === 'approve' ? 'approved_demo' : 'rejected_demo', reviewedAt: now, updatedAt: now, externalEffects: 0 };
}
