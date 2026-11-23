import assert from 'node:assert/strict';
import test from 'node:test';
import { importedClaimOpenScopeIsCurrent, runImportedClaimOpenRequest } from './imported-claim-open-scope.js';

const expected = {
  sequence: 3,
  actor: 'admin-demo',
  role: 'Admin',
  agencyContext: 'agency-demo',
  requestContextVersion: 7,
  screen: 'documents',
  customerTab: null,
};

test('imported claim response applies only while its navigation context is current', () => {
  assert.equal(importedClaimOpenScopeIsCurrent(expected, { ...expected, canRead: true }), true);
  for (const [key, value] of [
    ['sequence', 4],
    ['actor', 'adjuster-demo'],
    ['role', 'Adjuster'],
    ['agencyContext', 'agency-other'],
    ['requestContextVersion', 8],
    ['screen', 'email'],
    ['customerTab', 'policies'],
  ]) {
    assert.equal(importedClaimOpenScopeIsCurrent(expected, { ...expected, [key]: value, canRead: true }), false, `${key} change must discard stale result`);
  }
  assert.equal(importedClaimOpenScopeIsCurrent(expected, { ...expected, canRead: false }), false);
});

test('imported claim response fails closed for incomplete scopes', () => {
  assert.equal(importedClaimOpenScopeIsCurrent(null, { ...expected, canRead: true }), false);
  assert.equal(importedClaimOpenScopeIsCurrent(expected, null), false);
});

test('a late imported claim response cannot apply after a newer navigation starts', async () => {
  let current = { ...expected, canRead: true };
  let resolveRead;
  let applied = 0;
  const pending = runImportedClaimOpenRequest({
    expected,
    getCurrent: () => current,
    read: () => new Promise((resolve) => { resolveRead = resolve; }),
    apply: () => { applied += 1; },
  });
  current = { ...expected, sequence: expected.sequence + 1, canRead: true };
  resolveRead({ claim: 'older request' });
  assert.deepEqual(await pending, { status: 'stale' });
  assert.equal(applied, 0);
});

test('changing the Customer 360 tab discards an open-claim response from the previous tab', async () => {
  const expectedOnClaims = { ...expected, screen: 'customer', customerTab: 'claims' };
  let current = { ...expectedOnClaims, canRead: true };
  let resolveRead;
  let applied = false;
  const pending = runImportedClaimOpenRequest({
    expected: expectedOnClaims,
    getCurrent: () => current,
    read: () => new Promise((resolve) => { resolveRead = resolve; }),
    apply: () => { applied = true; },
  });
  current = { ...expectedOnClaims, customerTab: 'policies', canRead: true };
  resolveRead({ claim: 'claims-tab request' });
  assert.deepEqual(await pending, { status: 'stale' });
  assert.equal(applied, false);
});

test('only a current imported claim failure is reported', async () => {
  let current = { ...expected, canRead: true };
  const errors = [];
  const currentFailure = await runImportedClaimOpenRequest({
    expected,
    getCurrent: () => current,
    read: async () => { throw new Error('current read failed'); },
    apply: () => assert.fail('a failed read cannot apply'),
    onError: (error) => errors.push(error.message),
  });
  assert.deepEqual(currentFailure, { status: 'failed' });
  current = { ...expected, screen: 'email', canRead: true };
  const staleFailure = await runImportedClaimOpenRequest({
    expected,
    getCurrent: () => current,
    read: async () => { throw new Error('stale read failed'); },
    apply: () => assert.fail('a failed read cannot apply'),
    onError: (error) => errors.push(error.message),
  });
  assert.deepEqual(staleFailure, { status: 'stale' });
  assert.deepEqual(errors, ['current read failed']);
});
