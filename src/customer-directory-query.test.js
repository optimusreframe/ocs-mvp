import assert from 'node:assert/strict';
import test from 'node:test';
import { customerDirectoryQuery, normalizeCustomerDirectoryQuery } from './customer-directory-query.js';

test('Customer 360 directory query normalizes search and binds pagination to that search', () => {
  assert.equal(normalizeCustomerDirectoryQuery('  Synthetic Client  '), 'Synthetic Client');
  assert.equal(normalizeCustomerDirectoryQuery('x'.repeat(120)).length, 100);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(customerDirectoryQuery({ q: ' Synthetic Client ', cursor: 'opaque/cursor', limit: 100 }))), {
    limit: '100', q: 'Synthetic Client', cursor: 'opaque/cursor',
  });
  assert.deepEqual(Object.fromEntries(new URLSearchParams(customerDirectoryQuery({ q: '   ', limit: 100 }))), { limit: '100' });
});

test('Customer 360 directory query bounds page size and rejects malformed cursors', () => {
  assert.deepEqual(Object.fromEntries(new URLSearchParams(customerDirectoryQuery({ q: 'x', cursor: 42, limit: 1000 }))), { limit: '100', q: 'x' });
});
