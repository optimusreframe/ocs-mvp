import assert from 'node:assert/strict';
import test from 'node:test';
import { decideAutomationReviewProposal, editAutomationReviewProposal, previewAutomationRule } from './automation-run-engine.js';

const rule = (overrides = {}) => ({
  id: 'rule-demo-1',
  name: 'Revisar claim nuevo',
  version: 2,
  trigger: 'claim.created',
  conditions: [{ field: 'stage', operator: 'eq', value: 'intake' }],
  actions: [
    { type: 'create_task_draft', title: 'Revisar información inicial', priority: 'normal' },
    { type: 'request_human_approval', actionType: 'email_draft', summary: 'Preparar actualización para revisión humana.' },
  ],
  ...overrides,
});

test('a matching synthetic automation run persists a human-review proposal for every configured action', () => {
  const result = previewAutomationRule(rule(), { runId: 'run-demo-1', now: 1_800_000_000_000 });
  assert.equal(result.matched, true);
  assert.deepEqual(result.event, { claimId: 'CLM-DEMO-101', stage: 'intake', lossType: 'water', region: 'FL' });
  assert.equal(result.run.proposalIds.length, 2);
  assert.deepEqual(result.proposals.map(item => item.status), ['pending_review', 'pending_review']);
  assert.deepEqual(result.proposals.map(item => item.claimRef), ['CLM-DEMO-101', 'CLM-DEMO-101']);
  assert.equal(result.executionEnabled, false);
  assert.equal(result.externalEffects, 0);
});

test('a non-matching event has a persisted run but creates no review proposals', () => {
  const result = previewAutomationRule(rule({ conditions: [{ field: 'stage', operator: 'eq', value: 'closed' }] }), { runId: 'run-demo-no-match', now: 1_800_000_000_000 });
  assert.equal(result.matched, false);
  assert.deepEqual(result.run.proposalIds, []);
  assert.deepEqual(result.proposals, []);
  assert.equal(result.externalEffects, 0);
});

test('human review can edit a pending draft, then approve or reject it once without executing effects', () => {
  const taskProposal = previewAutomationRule(rule(), { runId: 'run-review-task', now: 10 }).proposals[0];
  const edited = editAutomationReviewProposal(taskProposal, { title: 'Confirmar datos del claim', priority: 'high' }, 20);
  assert.equal(edited.action.title, 'Confirmar datos del claim');
  assert.equal(edited.action.priority, 'high');
  assert.equal(edited.status, 'pending_review');
  const approved = decideAutomationReviewProposal(edited, 'approve', 30);
  assert.equal(approved.status, 'approved_demo');
  assert.equal(approved.externalEffects, 0);
  assert.equal(Object.hasOwn(approved, 'appliedTaskId'), false, 'approval records a decision but does not apply a task');
  assert.equal(decideAutomationReviewProposal(approved, 'reject', 40), null, 'a terminal proposal cannot be reviewed a second time');

  const emailProposal = previewAutomationRule(rule(), { runId: 'run-review-email', now: 10 }).proposals[1];
  const editedEmail = editAutomationReviewProposal(emailProposal, { summary: 'Versión revisada, sin enviar.' }, 20);
  assert.equal(editedEmail.action.summary, 'Versión revisada, sin enviar.');
  assert.equal(decideAutomationReviewProposal(editedEmail, 'reject', 30).status, 'rejected_demo');
});

test('review editors and runner reject malformed or terminal data', () => {
  assert.throws(() => previewAutomationRule(rule({ trigger: 'unsupported' }), { runId: 'run-bad' }), TypeError);
  const proposal = previewAutomationRule(rule(), { runId: 'run-invalid-edit' }).proposals[0];
  assert.equal(editAutomationReviewProposal(proposal, { title: '   ', priority: 'normal' }), null);
  assert.equal(editAutomationReviewProposal(proposal, { title: 'valid', priority: 'unknown' }), null);
  assert.equal(editAutomationReviewProposal({ ...proposal, status: 'approved_demo' }, { title: 'valid', priority: 'high' }), null);
  assert.equal(decideAutomationReviewProposal(proposal, 'send'), null);
});
