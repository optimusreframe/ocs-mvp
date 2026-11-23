import assert from 'node:assert/strict';
import test from 'node:test';
import { isConfirmedSyntheticPortalSession } from './portal-session-status.js';

test('only an explicit authenticated synthetic local session is accepted', () => {
  assert.equal(isConfirmedSyntheticPortalSession({ authenticated: true, synthetic: true, externalServices: false }), true);
  assert.equal(isConfirmedSyntheticPortalSession({ authenticated: true, synthetic: true, externalServices: true }), false);
  assert.equal(isConfirmedSyntheticPortalSession({ authenticated: true, synthetic: false, externalServices: false }), false);
  assert.equal(isConfirmedSyntheticPortalSession({ authenticated: false, synthetic: true, externalServices: false }), false);
  assert.equal(isConfirmedSyntheticPortalSession({ authenticated: true, synthetic: true }), false);
  assert.equal(isConfirmedSyntheticPortalSession(null), false);
});
