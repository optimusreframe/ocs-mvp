import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildInternalTaskApplication, canApplyApprovedInternalTask } from './approved-internal-task.js';

const approved = { status: 'approved', actionType: 'ai_proposal', claimId: 'claim-demo', appliedTaskId: null, preview: { actionScope: 'internalTask' } };

test('approved internal task application requires linked claim and both human/task capabilities', () => {
  assert.equal(canApplyApprovedInternalTask(approved, { capabilities: ['approvals.decide', 'tasks.write'] }), true);
  assert.equal(canApplyApprovedInternalTask({ ...approved, claimId: null }, { capabilities: ['approvals.decide', 'tasks.write'] }), false);
  assert.equal(canApplyApprovedInternalTask({ ...approved, appliedTaskId: 'task-demo' }, { capabilities: ['approvals.decide', 'tasks.write'] }), false);
  assert.equal(canApplyApprovedInternalTask(approved, { capabilities: ['tasks.write'] }), false);
  assert.equal(canApplyApprovedInternalTask(approved, { capabilities: ['approvals.decide', 'tasks.write'], busy: true }), false);
});

test('internal task application payload validates assignee, priority, due date, and checklist choice', () => {
  assert.deepEqual(buildInternalTaskApplication({ assigneeMembershipId: 'member-demo', priority: 'high', dueAt: '2026-11-01T15:00:00.000Z', checklistRequired: true }), {
    assigneeMembershipId: 'member-demo', priority: 'high', dueAt: '2026-11-01T15:00:00.000Z', checklistRequired: true,
  });
  assert.throws(() => buildInternalTaskApplication({ assigneeMembershipId: '', priority: 'high' }), /assignee/);
  assert.throws(() => buildInternalTaskApplication({ assigneeMembershipId: 'member', priority: 'critical' }), /priority/);
  assert.throws(() => buildInternalTaskApplication({ assigneeMembershipId: 'member', priority: 'normal', dueAt: 'not-a-date' }), /date-time/);
  assert.throws(() => buildInternalTaskApplication({ assigneeMembershipId: 'member', priority: 'normal', checklistRequired: 'yes' }), /boolean/);
});

test('approval UI loads assignees and submits the explicit internal task action', () => {
  const source = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /data-local-approval-apply-task/);
  assert.match(source, /approvalAssigneePath\(item,\{cursor\}\)/);
  assert.match(source, /\/v1\/approvals\/\$\{encodeURIComponent\(item\.id\)\}\/apply-internal-task/);
  assert.match(source, /buildInternalTaskApplication\(/);
  assert.match(source, /taskLink\.dataset\.localApprovalOpenTask=''/);
  assert.match(source, /Prioridad · propuesta, editable/);
  assert.match(source, /item\.preview\?\.taskPriority/);
  assert.match(source, /item\.preview\?\.taskDueInDays/);
});
