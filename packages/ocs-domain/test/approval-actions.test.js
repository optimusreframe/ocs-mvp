import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APPROVAL_ACTION_CLASSIFICATION,
  APPROVAL_ACTION_TYPES,
  EXTERNAL_ACTION_PROPOSAL_TYPES,
  LOCAL_ONLY_APPROVAL_ACTION_TYPES,
  classifyApprovalAction,
} from '../src/approval-actions.js';

test('approval action catalog partitions every supported action exactly once', () => {
  assert.deepEqual([...APPROVAL_ACTION_TYPES].sort(), Object.keys(APPROVAL_ACTION_CLASSIFICATION).sort());
  assert.deepEqual(
    [...EXTERNAL_ACTION_PROPOSAL_TYPES, ...LOCAL_ONLY_APPROVAL_ACTION_TYPES].sort(),
    [...APPROVAL_ACTION_TYPES].sort(),
  );
  assert.equal(new Set([...EXTERNAL_ACTION_PROPOSAL_TYPES, ...LOCAL_ONLY_APPROVAL_ACTION_TYPES]).size, APPROVAL_ACTION_TYPES.length);
  assert.equal(Object.isFrozen(APPROVAL_ACTION_CLASSIFICATION), true);
  assert.equal(Object.isFrozen(APPROVAL_ACTION_TYPES), true);
});

test('approval action classifier rejects unsupported values without assigning side effects', () => {
  assert.equal(classifyApprovalAction('email_draft'), 'external_action_proposal');
  assert.equal(classifyApprovalAction('client_claim_intake'), 'local_only');
  assert.equal(classifyApprovalAction('future_unclassified_action'), null);
});
