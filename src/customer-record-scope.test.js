import test from 'node:test';
import assert from 'node:assert/strict';
import { customerRecordMatchesId, customerRecordsBelongToClient } from './customer-record-scope.js';

test('Customer 360 accepts only the selected client profile ID', () => {
  assert.equal(customerRecordMatchesId({ id: 'client-a' }, 'client-a'), true);
  assert.equal(customerRecordMatchesId({ id: 'client-b' }, 'client-a'), false);
  assert.equal(customerRecordMatchesId(null, 'client-a'), false);
  assert.equal(customerRecordMatchesId({ id: 'client-a' }, ''), false);
});

test('Customer 360 rejects related rows from another client or without an explicit owner', () => {
  assert.equal(customerRecordsBelongToClient([], 'client-a'), true);
  assert.equal(customerRecordsBelongToClient([{ clientId: 'client-a' }], 'client-a'), true);
  assert.equal(customerRecordsBelongToClient([{ clientId: 'client-a' }, { clientId: 'client-b' }], 'client-a'), false);
  assert.equal(customerRecordsBelongToClient([{ id: 'unscoped' }], 'client-a'), false);
  assert.equal(customerRecordsBelongToClient([{ clientId: 'client-a' }], ''), false);
});
