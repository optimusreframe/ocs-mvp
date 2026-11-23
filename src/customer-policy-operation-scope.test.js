import assert from 'node:assert/strict';
import test from 'node:test';
import { beginCustomerPolicyOperation, isCurrentCustomerPolicyOperation, isCurrentCustomerPolicyOperationContext } from './customer-policy-operation-scope.js';

const operation = beginCustomerPolicyOperation({
  actor: 'adjuster-demo', role: 'Adjuster', agencyContext: 'agency-A-policy-v3',
  clientId: 'client-A', documentId: 'document-A', draftId: 'draft-A', requestContextVersion: 7,
});

const current = {
  actor: 'adjuster-demo', role: 'Adjuster', agencyContext: 'agency-A-policy-v3',
  clientId: 'client-A', documentId: 'document-A', draftId: 'draft-A', requestContextVersion: 7, tab: 'policies',
};

test('policy operation accepts only the exact active Customer 360 context', () => {
  assert.equal(isCurrentCustomerPolicyOperation(operation, current), true);
  assert.equal(isCurrentCustomerPolicyOperationContext(operation, current), true);
  for (const [field, value] of [
    ['actor', 'admin-demo'], ['role', 'Admin'], ['agencyContext', 'agency-B-policy-v1'],
    ['clientId', 'client-B'], ['documentId', 'document-B'], ['draftId', 'draft-B'],
    ['requestContextVersion', 8], ['tab', 'profile'],
  ]) {
    assert.equal(isCurrentCustomerPolicyOperation(operation, { ...current, [field]: value }), false, `${field} changes stale the operation`);
    if (field !== 'tab') assert.equal(isCurrentCustomerPolicyOperationContext(operation, { ...current, [field]: value }), false, `${field} changes stale the workspace`);
  }
  assert.equal(isCurrentCustomerPolicyOperationContext(operation, { ...current, tab: 'profile' }), true, 'a tab change preserves cleanup eligibility for the same workspace');
});

test('policy operation snapshots are immutable and reject incomplete contexts', () => {
  assert.equal(Object.isFrozen(operation), true);
  assert.throws(() => beginCustomerPolicyOperation({ ...operation, clientId: '' }), /context is required/);
  assert.throws(() => beginCustomerPolicyOperation({ ...operation, requestContextVersion: -1 }), /context is required/);
});
