import assert from 'node:assert/strict';
import { test } from 'node:test';
import { customerClaimCreateContextIsCurrent, customerDirectoryOptionLabels, removeCustomerDirectoryRecord, upsertCustomerDirectoryRecord } from './customer-directory-state.js';

test('customer profile edits update the directory label and current contact fields without changing other entries', () => {
  const other = { id: 'client-b', displayName: 'Client B', status: 'active' };
  const items = [{ id: 'client-a', displayName: 'Old name', email: 'old@example.invalid', status: 'active', version: 1 }, other];
  const updated = upsertCustomerDirectoryRecord(items, { id: 'client-a', displayName: 'New name', email: 'new@example.invalid', version: 2 });

  assert.deepEqual(updated[0], { id: 'client-a', displayName: 'New name', email: 'new@example.invalid', status: 'active', version: 2 });
  assert.strictEqual(updated[1], other);
  assert.equal(items[0].displayName, 'Old name');
});

test('new customer profiles are prepended once and deletion removes only the matching directory record', () => {
  const items = [{ id: 'client-a', displayName: 'Client A' }];
  const created = { id: 'client-b', displayName: 'Client B' };
  const inserted = upsertCustomerDirectoryRecord(items, created);
  assert.deepEqual(inserted, [created, items[0]]);
  assert.deepEqual(upsertCustomerDirectoryRecord(inserted, { ...created, displayName: 'Client B revised' }), [{ ...created, displayName: 'Client B revised' }, items[0]]);
  assert.deepEqual(removeCustomerDirectoryRecord(inserted, 'client-b'), [items[0]]);
  assert.deepEqual(removeCustomerDirectoryRecord(inserted, 'unknown'), inserted);
});

test('masked duplicate names get stable labels without exposing contact data', () => {
  const labels = customerDirectoryOptionLabels([
    { id: 'client-a-0001', displayName: 'Synthetic hidden contact client', status: 'active', email: 'private@example.invalid' },
    { id: 'client-b-0002', displayName: 'Synthetic hidden contact client', status: 'active', phone: '+15555550100' },
    { id: 'other-0001', displayName: 'Visible Demo Client', status: 'active' },
  ]);
  assert.deepEqual(labels, [
    'Synthetic hidden contact client · client-a · active · DEMO',
    'Synthetic hidden contact client · client-b · active · DEMO',
    'Visible Demo Client · active · DEMO',
  ]);
  assert.ok(labels.every((label) => !label.includes('@') && !label.includes('+155')));
});

test('masked duplicate names with colliding short IDs fall back to the full local ID', () => {
  const labels = customerDirectoryOptionLabels([
    { id: '12345678-a', displayName: 'Hidden client', status: 'active' },
    { id: '12345678-b', displayName: 'Hidden client', status: 'active' },
  ]);
  assert.deepEqual(labels, [
    'Hidden client · 12345678-a · active · DEMO',
    'Hidden client · 12345678-b · active · DEMO',
  ]);
});

test('claim creation context stays current only while actor, role, agency, client, screen and request generation match', () => {
  const expected = { sequence: 4, actor: 'adjuster-a', role: 'Adjuster', agencyContext: 'agency-a|claims.write:allowed', clientId: 'client-a', requestContextVersion: 7, screen: 'customer' };
  assert.equal(customerClaimCreateContextIsCurrent(expected, { ...expected }), true);
  for (const patch of [
    { sequence: 5 },
    { actor: 'assistant-a' },
    { role: 'Assistant' },
    { agencyContext: 'agency-b|claims.write:allowed' },
    { clientId: 'client-b' },
    { requestContextVersion: 8 },
    { screen: 'claims' },
  ]) assert.equal(customerClaimCreateContextIsCurrent(expected, { ...expected, ...patch }), false);
  assert.equal(customerClaimCreateContextIsCurrent(expected, null), false);
});
