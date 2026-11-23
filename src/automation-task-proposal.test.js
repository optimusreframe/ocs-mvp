import assert from 'node:assert/strict';
import test from 'node:test';
import { applyAutomationTaskProposal } from './automation-task-proposal.js';

const proposal = Object.freeze({
  id: 'run-1:1',
  ruleId: 'rule-1',
  claimRef: 'CLM-DEMO-101',
  status: 'approved_demo',
  action: Object.freeze({ type: 'create_task_draft', title: 'Revisar claim nuevo', priority: 'high' }),
});

test('applying an approved task proposal produces one local task and marks the proposal applied', () => {
  const result = applyAutomationTaskProposal(proposal, [], { id: 'TASK-DEMO-1', now: 42 });
  assert.equal(result.created, true);
  assert.deepEqual(result.task, {
    id: 'TASK-DEMO-1',
    title: 'Revisar claim nuevo',
    claimRef: 'CLM-DEMO-101',
    status: 'open',
    dueDate: '',
    priority: 'high',
    automationProposalId: 'run-1:1',
    automationRuleId: 'rule-1',
    createdAt: 42,
    updatedAt: 42,
  });
  assert.deepEqual(result.items, [result.task]);
  assert.equal(result.proposal.status, 'applied_demo');
  assert.equal(result.proposal.appliedTaskId, result.task.id);
  assert.equal(result.proposal.appliedAt, 42);
});

test('replaying an approved proposal returns the saved task list and task unchanged instead of duplicating it', () => {
  const first = applyAutomationTaskProposal(proposal, [], { id: 'TASK-DEMO-1', now: 42 });
  const retry = applyAutomationTaskProposal(proposal, first.items, { id: 'TASK-DEMO-2', now: 84 });
  assert.equal(retry.created, false);
  assert.strictEqual(retry.items, first.items);
  assert.equal(retry.items.length, 1);
  assert.strictEqual(retry.task, first.task);
  assert.equal(retry.proposal.appliedTaskId, first.task.id);
});

test('task application rejects malformed or unapproved proposals', () => {
  assert.equal(applyAutomationTaskProposal({ ...proposal, status: 'pending_review' }, [], { id: 'TASK-1' }), null);
  assert.equal(applyAutomationTaskProposal({ ...proposal, action: { ...proposal.action, priority: 'unknown' } }, [], { id: 'TASK-1' }), null);
  assert.equal(applyAutomationTaskProposal(proposal, [], { id: '' }), null);
});
