import assert from 'node:assert/strict';
import test from 'node:test';
import { clearNavigationSessionRoutes, navigationSessionScope, navigationSessionStorageKey } from './navigation-session-scope.js';

test('navigation storage is isolated by agency and role', () => {
  const admin = navigationSessionScope({ agencyId: 'agency-a', role: 'Admin' });
  const customer = navigationSessionScope({ agencyId: 'agency-a', role: 'Customer' });
  const otherAgency = navigationSessionScope({ agencyId: 'agency-b', role: 'Admin' });
  assert.notEqual(admin, customer);
  assert.notEqual(admin, otherAgency);
  assert.equal(navigationSessionStorageKey(admin), `ocs-last-screen:${admin}`);
  assert.equal(navigationSessionScope({ agencyId: '', role: 'Admin' }), '');
  assert.equal(navigationSessionScope({ agencyId: 'agency-a', role: 'Root' }), '');
});

test('reset removes remembered routes from every OCS scope without touching other tab state', () => {
  const values = new Map([
    ['ocs-last-screen', 'admin-legacy'],
    ['ocs-last-screen:agency-a::admin', 'reports'],
    ['ocs-last-screen:agency-a::customer', 'portal'],
    ['ocs.policy-upload.pending', 'synthetic-upload-token'],
  ]);
  const storage = {
    get length() { return values.size; },
    key(index) { return [...values.keys()][index] ?? null; },
    removeItem(key) { values.delete(key); },
  };
  assert.equal(clearNavigationSessionRoutes(storage), true);
  assert.deepEqual([...values], [['ocs.policy-upload.pending', 'synthetic-upload-token']]);
});
