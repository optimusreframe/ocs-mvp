import assert from 'node:assert/strict';
import test from 'node:test';
import { customerClaimsQuery, normalizeCustomerClaimFilters } from './customer-claims-query.js';

test('Customer 360 claim query always binds the selected client and bounded sort/filter values', () => {
  const query = new URLSearchParams(customerClaimsQuery({
    clientId: 'client/one',
    filters: { q: '  roof & water  ', status: 'open', sort: 'loss_date_desc' },
  }));
  assert.equal(query.get('clientId'), 'client/one');
  assert.equal(query.get('q'), 'roof & water');
  assert.equal(query.get('status'), 'open');
  assert.equal(query.get('sort'), 'loss_date_desc');
  assert.equal(query.get('limit'), '25');
  assert.equal([...query.keys()].sort().join(','), 'clientId,limit,q,sort,status');
});

test('Customer 360 claims normalize only supported filters and refuse invalid criteria', () => {
  assert.deepEqual(normalizeCustomerClaimFilters({ q: '  OCS  ', status: '', sort: 'updated_desc' }), { q: 'OCS', status: '', sort: 'updated_desc' });
  assert.equal(normalizeCustomerClaimFilters({ status: 'archived' }), null);
  assert.equal(normalizeCustomerClaimFilters({ sort: 'client_asc' }), null);
  assert.equal(normalizeCustomerClaimFilters({ q: 'x'.repeat(101) }), null);
  assert.throws(() => customerClaimsQuery({ clientId: '', filters: {} }), /selected client/);
  assert.throws(() => customerClaimsQuery({ clientId: 'client-a', filters: { status: 'deleted' } }), /Unsupported/);
});
