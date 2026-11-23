import assert from 'node:assert/strict';
import test from 'node:test';
import { applyWhatsAppTaskProposal } from './whatsapp-task-proposal.js';

const proposal = Object.freeze({
  id: 'local:wa-proposal-1',
  title: 'Registrar seguimiento del cheque demo',
  claimId: 'demo:OCS-DEMO-01482',
  claimReference: 'OCS-DEMO-01482',
  priority: 'high',
  dueDays: 2,
  status: 'approved_demo',
});

test('an explicitly approved WhatsApp proposal creates one agency-local task linked to the synthetic claim', () => {
  const result = applyWhatsAppTaskProposal(proposal, [], { id: 'TASK-DEMO-1', now: Date.UTC(2026, 10, 10) });
  assert.equal(result.created, true);
  assert.deepEqual(result.task, {
    id: 'TASK-DEMO-1',
    title: 'Registrar seguimiento del cheque demo',
    claimRef: 'OCS-DEMO-01482',
    status: 'open',
    dueDate: '2026-11-12',
    priority: 'high',
    assistantProposalId: 'local:wa-proposal-1',
    createdAt: Date.UTC(2026, 10, 10),
    updatedAt: Date.UTC(2026, 10, 10),
  });
  assert.equal(result.proposal.status, 'applied_demo');
  assert.equal(result.proposal.appliedTaskId, 'TASK-DEMO-1');
});

test('replaying a WhatsApp proposal reuses its task and does not duplicate it', () => {
  const first = applyWhatsAppTaskProposal(proposal, [], { id: 'TASK-DEMO-1', now: 10 });
  const replay = applyWhatsAppTaskProposal(proposal, first.tasks, { id: 'TASK-DEMO-2', now: 20 });
  assert.equal(replay.created, false);
  assert.strictEqual(replay.tasks, first.tasks);
  assert.strictEqual(replay.task, first.task);
  assert.equal(replay.proposal.appliedTaskId, 'TASK-DEMO-1');
});

test('unapproved, malformed, or out-of-range WhatsApp proposals cannot create tasks', () => {
  assert.equal(applyWhatsAppTaskProposal({ ...proposal, status: 'local_draft' }, [], { id: 'TASK-1' }), null);
  assert.equal(applyWhatsAppTaskProposal({ ...proposal, claimReference: '' }, [], { id: 'TASK-1' }), null);
  assert.equal(applyWhatsAppTaskProposal({ ...proposal, dueDays: 366 }, [], { id: 'TASK-1' }), null);
  assert.equal(applyWhatsAppTaskProposal(proposal, [], { id: '' }), null);
});
