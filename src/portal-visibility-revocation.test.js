import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { reconcilePortalVisibilityState } from './portal-visibility-revocation.js';

const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');

const fullPolicy = { progress: true, documents: true, requests: true, appointments: true, support: true };

test('revoking request visibility fences in-flight reads and clears cached request data', () => {
  const current = {
    requestToken: 8,
    loading: true,
    saving: true,
    items: [{ id: 'synthetic-request' }],
    nextCursor: 'next-request-page',
    loaded: true,
    message: 'Saved locally',
  };
  const result = reconcilePortalVisibilityState(current, fullPolicy, { ...fullPolicy, requests: false });
  assert.deepEqual(result.revokedSurfaces, ['requests']);
  assert.equal(result.state.requestToken, 9);
  assert.equal(result.state.loading, false);
  assert.equal(result.state.saving, false);
  assert.deepEqual(result.state.items, []);
  assert.equal(result.state.nextCursor, null);
  assert.equal(result.state.loaded, true);
  assert.equal(result.state.visibilityRefreshRequired, true);
});

test('revoking appointments, documents, and progress clears only their cached projections', () => {
  const current = {
    requestToken: 3,
    welcomeRequestToken: 4,
    welcome: { subject: 'Synthetic welcome' },
    appointments: [{ id: 'synthetic-appointment' }],
    appointmentsCursor: 'next-appointment-page',
    claims: [{ id: 'synthetic-claim', documents: [{ id: 'synthetic-document' }] }],
    items: [{ id: 'still-permitted-request' }],
  };
  const result = reconcilePortalVisibilityState(current, fullPolicy, {
    ...fullPolicy,
    appointments: false,
    documents: false,
    progress: false,
  });
  assert.deepEqual(result.revokedSurfaces, ['progress', 'documents', 'appointments']);
  assert.equal(result.state.requestToken, 4, 'late page responses from before the policy change are ignored');
  assert.equal(result.state.welcomeRequestToken, 5);
  assert.equal(result.state.welcome, null);
  assert.deepEqual(result.state.appointments, []);
  assert.equal(result.state.appointmentsCursor, null);
  assert.deepEqual(result.state.claims[0].documents, []);
  assert.deepEqual(result.state.items, current.items, 'unrevoked request data remains available');
});

test('unchanged policy does not invalidate the active portal request', () => {
  const current = { requestToken: 12, loading: true, items: [{ id: 'synthetic-request' }] };
  const result = reconcilePortalVisibilityState(current, fullPolicy, { ...fullPolicy });
  assert.deepEqual(result.revokedSurfaces, []);
  assert.equal(result.state, current);
  assert.equal(result.state.requestToken, 12);
  assert.equal(result.state.loading, true);
});

test('Portal applies the API visibility policy before continuing reads and skips disabled request history', () => {
  assert.match(demo, /if\(claims\.body\.visibility\)applyLocalPortalVisibilityPolicy\(claims\.body\.visibility\);applyPortalVisibilityPreferences\(\);if\(!isCurrentSession\(\)\)return/);
  assert.match(demo, /if\(localPortalRequests\.visibility\?\.requests===false\)\{localPortalRequests\.items=\[\];localPortalRequests\.nextCursor=null;localPortalRequests\.visibilityRefreshRequired=false;localPortalRequests\.loaded=true;return\}/);
  assert.match(demo, /function applyLocalPortalVisibilityPolicy\(policy\)[\s\S]*reconcilePortalVisibilityState\(localPortalRequests,previous,next\)[\s\S]*renderLocalDemoPortalRequests\(\)/);
  assert.match(demo, /Portal access changed\. Refresh to reload currently permitted requests\./);
});
