import test from 'node:test';
import assert from 'node:assert/strict';
import { linkedCommunicationClaimId } from './communication-claim-link.js';

test('email and phone communication drafts retain a canonical persisted claim association', () => {
  const id = '61111111-1111-4111-8111-111111111111';
  assert.equal(linkedCommunicationClaimId(id), id);
});

test('unmatched or display-only demo references never become API claim links', () => {
  for (const value of [null, undefined, '', 'OCS-26-01482', '61111111-1111-4111-8111-11111111111x', 12]) {
    assert.equal(linkedCommunicationClaimId(value), null);
  }
});
