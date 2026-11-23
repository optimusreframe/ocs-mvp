import test from 'node:test';
import assert from 'node:assert/strict';
import { claimsIndexPreferenceScope, readClaimsIndexPreferences, sameClaimsIndexRequest, writeClaimsIndexPreferences } from './claims-index-preferences.js';

const memoryStorage = () => {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
};

test('claim-index preferences persist search, filter, and sort only inside the actor and agency scope', () => {
  const storage = memoryStorage();
  const scope = claimsIndexPreferenceScope('adjuster-demo', 'agency-a');
  assert.equal(writeClaimsIndexPreferences(storage, scope, { q: '  OCS-100  ', status: 'open', sort: 'loss_date_asc' }), true);
  assert.deepEqual(readClaimsIndexPreferences(storage, scope), { q: 'OCS-100', status: 'open', sort: 'loss_date_asc' });
  assert.notEqual(claimsIndexPreferenceScope('adjuster-demo', 'agency-a'), claimsIndexPreferenceScope('adjuster-demo', 'agency-b'));
  assert.deepEqual(readClaimsIndexPreferences(storage, claimsIndexPreferenceScope('adjuster-demo', 'agency-b')), { q: '', status: '', sort: 'updated_desc' });
  assert.deepEqual(readClaimsIndexPreferences(storage, claimsIndexPreferenceScope('assistant-demo', 'agency-a')), { q: '', status: '', sort: 'updated_desc' });
});

test('claim-index preferences clamp query length and reject unsupported filter or sort values', () => {
  const storage = memoryStorage();
  const scope = claimsIndexPreferenceScope('admin-demo', 'agency-a');
  writeClaimsIndexPreferences(storage, scope, { q: 'x'.repeat(140), status: 'archived', sort: 'private-field' });
  assert.deepEqual(readClaimsIndexPreferences(storage, scope), { q: 'x'.repeat(100), status: '', sort: 'updated_desc' });
  assert.equal(claimsIndexPreferenceScope('', 'agency-a'), '');
  assert.equal(claimsIndexPreferenceScope('admin-demo', ''), '');
});

test('claim-index preference storage failures fall back without throwing', () => {
  const unavailable = { getItem: () => { throw new Error('disabled'); }, setItem: () => { throw new Error('disabled'); } };
  assert.deepEqual(readClaimsIndexPreferences(unavailable, 'scope'), { q: '', status: '', sort: 'updated_desc' });
  assert.equal(writeClaimsIndexPreferences(unavailable, 'scope', { q: 'demo' }), false);
  assert.equal(writeClaimsIndexPreferences(null, 'scope', { q: 'demo' }), false);
});

test('claim-index responses are rejected when actor, agency, filters, or request generation changes', () => {
  const request = { requestToken: 4, actorId: 'adjuster-a', agencyId: 'agency-a', q: 'OCS-100', status: 'open', sort: 'updated_desc' };
  assert.equal(sameClaimsIndexRequest(request, { ...request }), true);
  for (const change of [
    { actorId: 'assistant-a' },
    { agencyId: 'agency-b' },
    { q: 'OCS-200' },
    { status: 'closed' },
    { sort: 'loss_date_asc' },
    { requestToken: 5 },
  ]) assert.equal(sameClaimsIndexRequest(request, { ...request, ...change }), false);
  assert.equal(sameClaimsIndexRequest(null, request), false);
});
