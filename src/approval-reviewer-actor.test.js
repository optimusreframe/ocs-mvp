import test from 'node:test';
import assert from 'node:assert/strict';
import { approvalActorForDemo, approvalActorIdForDemo, LOCAL_APPROVAL_REVIEWER_ACTOR, LOCAL_APPROVAL_REVIEWER_ID } from './approval-reviewer-actor.js';

test('independent approval reviewer persona is available only in the local Admin demo', () => {
  assert.equal(approvalActorForDemo({ isDev: true, role: 'Admin', reviewerMode: true, defaultActor: 'admin-a' }), LOCAL_APPROVAL_REVIEWER_ACTOR);
  assert.equal(approvalActorIdForDemo({ role: 'Admin', reviewerMode: true }), LOCAL_APPROVAL_REVIEWER_ID);
  assert.equal(approvalActorForDemo({ isDev: false, role: 'Admin', reviewerMode: true, defaultActor: '' }), '');
  assert.equal(approvalActorForDemo({ isDev: true, role: 'Adjuster', reviewerMode: true, defaultActor: 'adjuster-a' }), 'adjuster-a');
  assert.equal(approvalActorIdForDemo({ role: 'Adjuster', reviewerMode: true }), '81111111-1111-4111-8111-aaaaaaaaaaaa');
});
