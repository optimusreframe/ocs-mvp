import test from 'node:test';
import assert from 'node:assert/strict';
import { customerWorkspaceContextKey } from './customer-workspace-context.js';

const base = { actor: 'admin-demo', role: 'Admin', agencyId: 'agency-a', capabilities: ['claims.read', 'clients.read'] };

test('Customer 360 context key changes with agency, actor, role, capability, and visibility policy', () => {
  const current = customerWorkspaceContextKey(base);
  assert.equal(customerWorkspaceContextKey({ ...base, capabilities: ['clients.read', 'claims.read'] }), current);
  assert.notEqual(customerWorkspaceContextKey({ ...base, agencyId: 'agency-b' }), current);
  assert.notEqual(customerWorkspaceContextKey({ ...base, actor: 'adjuster-demo' }), current);
  assert.notEqual(customerWorkspaceContextKey({ ...base, role: 'Adjuster' }), current);
  assert.notEqual(customerWorkspaceContextKey({ ...base, capabilities: ['clients.read'] }), current);
  assert.notEqual(customerWorkspaceContextKey({ ...base, accessPolicy: { mortgageVisibility: 'hidden' } }), current);
  assert.notEqual(customerWorkspaceContextKey({ ...base, accessPolicy: { documentAccess: 'restricted_only' } }), current);
});

test('Customer 360 context rejects malformed capability lists', () => {
  assert.throws(() => customerWorkspaceContextKey({ ...base, capabilities: ['claims.read', 3] }), TypeError);
});
