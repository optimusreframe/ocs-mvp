import test from 'node:test';
import assert from 'node:assert/strict';
import { customerNoteLinkedClaimId } from './customer-note-navigation.js';

const claimId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

test('Customer 360 note links only to a valid claim in the readable claim scope', () => {
  assert.equal(customerNoteLinkedClaimId({ claimId }, () => true), claimId);
  assert.equal(customerNoteLinkedClaimId({ claimId }, () => false), null);
  assert.equal(customerNoteLinkedClaimId({ claimId: 'not-a-claim' }, () => true), null);
  assert.equal(customerNoteLinkedClaimId({}, () => true), null);
});

test('Customer 360 note link fails closed without a capability checker', () => {
  assert.equal(customerNoteLinkedClaimId({ claimId }, null), null);
});
