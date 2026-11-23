import assert from 'node:assert/strict';
import test from 'node:test';
import { isCurrentPortalRequestSubmission } from './portal-request-operation.js';

const current = {
  operationToken: 4,
  currentToken: 4,
  claimId: 'claim-demo-1',
  currentClaimId: 'claim-demo-1',
  authenticated: true,
  role: 'Customer',
};

test('current portal request submission is accepted only for the same authenticated customer claim', () => {
  assert.equal(isCurrentPortalRequestSubmission(current), true);
});

test('logout, role switch, claim switch, or a newer request invalidates a late submission response', () => {
  for (const overrides of [
    { authenticated: false },
    { role: 'Adjuster' },
    { currentClaimId: 'claim-demo-2' },
    { currentToken: 5 },
  ]) {
    assert.equal(isCurrentPortalRequestSubmission({ ...current, ...overrides }), false);
  }
});

test('invalid operation tokens and empty claim IDs cannot be current', () => {
  assert.equal(isCurrentPortalRequestSubmission({ ...current, operationToken: '4' }), false);
  assert.equal(isCurrentPortalRequestSubmission({ ...current, claimId: '' }), false);
});
