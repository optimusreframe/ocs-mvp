import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAutomationAction, buildAutomationActionFromForm } from './automation-form-state.js';

test('automation approval action retains each selected allowlisted action type', () => {
  for (const actionType of ['email_draft', 'sms_draft', 'call_note', 'document_generation', 'portal_update', 'ai_proposal', 'payment_proposal', 'signature_packet', 'workflow_change']) {
    assert.deepEqual(buildAutomationAction({
      type: 'request_human_approval',
      approvalActionType: actionType,
      ...(actionType === 'ai_proposal' ? { actionScope: 'search' } : {}),
      summary: 'Review the proposed customer communication',
    }), {
      type: 'request_human_approval',
      actionType,
      ...(actionType === 'ai_proposal' ? { actionScope: 'search' } : {}),
      summary: 'Review the proposed customer communication',
    });
  }
});

test('automation task proposals validate title and priority', () => {
  assert.deepEqual(buildAutomationAction({ type: 'create_task_draft', title: ' Follow up ', priority: 'high' }), {
    type: 'create_task_draft', title: 'Follow up', priority: 'high',
  });
  assert.throws(() => buildAutomationAction({ type: 'create_task_draft', title: ' ', priority: 'high' }));
  assert.throws(() => buildAutomationAction({ type: 'create_task_draft', title: 'Do it', priority: 'immediate' }));
});

test('automation approval proposals reject unsupported actions and summaries', () => {
  assert.throws(() => buildAutomationAction({ type: 'request_human_approval', approvalActionType: 'send_email', summary: 'Looks good to me' }));
  assert.throws(() => buildAutomationAction({ type: 'request_human_approval', approvalActionType: 'sms_draft', summary: 'short' }));
  assert.deepEqual(buildAutomationAction({ type: 'request_human_approval', approvalActionType: 'ai_proposal', actionScope: 'emailDraft', summary: 'Prepare a suggested customer message' }), {
    type: 'request_human_approval', actionType: 'ai_proposal', actionScope: 'emailDraft', summary: 'Prepare a suggested customer message',
  });
  for (const actionScope of ['smsDraft', 'callNote', 'documentGeneration', 'signaturePacket', 'workflowChange']) {
    assert.equal(buildAutomationAction({ type: 'request_human_approval', approvalActionType: 'ai_proposal', actionScope, summary: 'Prepare a suggested customer action' }).actionScope, actionScope);
  }
  assert.throws(() => buildAutomationAction({ type: 'request_human_approval', approvalActionType: 'ai_proposal', summary: 'Prepare a suggested customer message' }));
  assert.throws(() => buildAutomationAction({ type: 'request_human_approval', approvalActionType: 'sms_draft', actionScope: 'emailDraft', summary: 'Prepare a suggested customer message' }));
  assert.throws(() => buildAutomationAction({ type: 'executable', summary: 'This must never execute' }));
});

test('automation form omits stale hidden AI scope for non-AI approval actions', () => {
  assert.deepEqual(buildAutomationActionFromForm({
    type: 'request_human_approval',
    approvalActionType: 'email_draft',
    actionScope: 'search',
    summary: 'Prepare a synthetic email for human review',
  }), {
    type: 'request_human_approval',
    actionType: 'email_draft',
    summary: 'Prepare a synthetic email for human review',
  });
  assert.deepEqual(buildAutomationActionFromForm({
    type: 'request_human_approval',
    approvalActionType: 'ai_proposal',
    actionScope: 'internalTask',
    summary: 'Prepare a synthetic internal task for review',
  }), {
    type: 'request_human_approval',
    actionType: 'ai_proposal',
    actionScope: 'internalTask',
    summary: 'Prepare a synthetic internal task for review',
  });
});

test('automation form accepts optional bounded local scheduling delays', () => {
  assert.deepEqual(buildAutomationActionFromForm({
    type: 'create_task_draft', title: 'Review intake', priority: 'normal', delayMinutes: '45',
  }), { type: 'create_task_draft', title: 'Review intake', priority: 'normal', delayMinutes: 45 });
  assert.deepEqual(buildAutomationActionFromForm({
    type: 'request_human_approval', approvalActionType: 'email_draft',
    summary: 'Prepare a synthetic welcome draft', delayMinutes: '',
  }), { type: 'request_human_approval', actionType: 'email_draft', summary: 'Prepare a synthetic welcome draft' });
  assert.throws(() => buildAutomationActionFromForm({
    type: 'create_task_draft', title: 'Review intake', priority: 'normal', delayMinutes: '10081',
  }), /demora debe ser de 1 a 10080/);
});
