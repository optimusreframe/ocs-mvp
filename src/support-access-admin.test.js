import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSupportGrantReviewPayload, buildSupportGrantRevocationPayload, SUPPORT_ACCESS_CAPABILITIES, SUPPORT_ACCESS_LEGACY_CAPABILITY_LABELS } from './support-access-admin.js';

const pending = Object.freeze({ status: 'requested', requestedCapabilities: ['claim.read', 'claim.activity.read', 'claim.documents.read'] });

test('support grant approval keeps an explicit minimum permission set', () => {
  assert.deepEqual(buildSupportGrantReviewPayload(pending, { decision: 'approved', approvedCapabilities: ['claim.read'], reason: 'Read the exact claim.' }), {
    decision: 'approved', approvedCapabilities: ['claim.read'], reason: 'Read the exact claim.',
  });
});

test('review UI offers only JIT capabilities with implemented sinks and labels legacy scope', () => {
  assert.deepEqual(SUPPORT_ACCESS_CAPABILITIES.map(item => item.id), ['claim.read', 'claim.activity.read', 'claim.documents.read']);
  assert.equal(SUPPORT_ACCESS_CAPABILITIES.some(item => item.id === 'claim.update'), false);
  assert.match(SUPPORT_ACCESS_LEGACY_CAPABILITY_LABELS['claim.update'], /legado sin sink JIT/);
});

test('support grant approval rejects unrequested, duplicate, and dependent permissions without claim.read', () => {
  for (const approvedCapabilities of [['claim.update'], ['claim.read', 'claim.read'], ['claim.documents.read']]) {
    assert.throws(() => buildSupportGrantReviewPayload(pending, { decision: 'approved', approvedCapabilities, reason: 'Review exact claim.' }));
  }
});

test('support grant denial requires a visible reason and has no approved permissions', () => {
  assert.deepEqual(buildSupportGrantReviewPayload(pending, { decision: 'denied', reason: 'Scope is too broad.' }), { decision: 'denied', reason: 'Scope is too broad.' });
  assert.throws(() => buildSupportGrantReviewPayload(pending, { decision: 'denied', reason: 'too short' }));
  assert.throws(() => buildSupportGrantReviewPayload(pending, { decision: 'denied', reason: `unsafe\nreason` }));
});

test('support grant review rejects a stale request state', () => {
  assert.throws(() => buildSupportGrantReviewPayload({ ...pending, status: 'active' }, { decision: 'approved', approvedCapabilities: ['claim.read'], reason: 'Review exact claim.' }));
});

test('support grant revocation is available only for approved or active grants', () => {
  assert.deepEqual(buildSupportGrantRevocationPayload({ status: 'active' }, 'Access review ended.'), { reason: 'Access review ended.' });
  assert.throws(() => buildSupportGrantRevocationPayload(pending, 'Access review ended.'));
  assert.throws(() => buildSupportGrantRevocationPayload({ status: 'active' }, 'short'));
});
