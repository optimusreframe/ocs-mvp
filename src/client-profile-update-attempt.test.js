import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareClientProfileUpdateAttempt } from './client-profile-update-attempt.js';

const base = { agencyId: 'agency-a', actorId: 'actor-a', role: 'adjuster', clientId: 'client-a', version: 4, fields: { displayName: 'Synthetic Client' } };

test('client profile update retries reuse a key only for the same actor, agency, client, version and payload', () => {
  let sequence = 0;
  const make = (current, overrides = {}) => prepareClientProfileUpdateAttempt(current, { ...base, ...overrides, makeId: () => `client-update-retry-key-${++sequence}` });
  const first = make(null);
  assert.equal(make(first).idempotencyKey, first.idempotencyKey);
  assert.notEqual(make(first, { fields: { displayName: 'Changed Synthetic Client' } }).idempotencyKey, first.idempotencyKey);
  assert.notEqual(make(first, { version: 5 }).idempotencyKey, first.idempotencyKey);
  assert.notEqual(make(first, { actorId: 'actor-b' }).idempotencyKey, first.idempotencyKey);
  assert.notEqual(make(first, { role: 'agency_admin' }).idempotencyKey, first.idempotencyKey);
  assert.notEqual(make(first, { agencyId: 'agency-b' }).idempotencyKey, first.idempotencyKey);
  assert.notEqual(make(first, { clientId: 'client-b' }).idempotencyKey, first.idempotencyKey);
  assert.equal(prepareClientProfileUpdateAttempt(first, { ...base, fields: { displayName: 'Synthetic Client' }, makeId: () => 'unused' }), first);
});

test('client profile update retry key is opaque and field order does not rotate it', () => {
  const first = prepareClientProfileUpdateAttempt(null, { ...base, fields: { phone: null, displayName: 'Synthetic Client' }, makeId: () => 'stable-client-update-key-0001' });
  const reordered = prepareClientProfileUpdateAttempt(first, { ...base, fields: { displayName: 'Synthetic Client', phone: null }, makeId: () => 'unused' });
  assert.equal(reordered.idempotencyKey, first.idempotencyKey);
  assert.equal(Object.hasOwn(first, 'fields'), false, 'retry state does not retain contact or profile fields');
});
