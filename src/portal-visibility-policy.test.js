import test from 'node:test';
import assert from 'node:assert/strict';
import { cacheDemoPortalVisibilityPolicy, resolveDemoPortalVisibilityPolicy } from './portal-visibility-policy.js';

test('an agency policy loaded by Admin also controls the portal preview', () => {
  const fallback = { progress: true, documents: true };
  const policy = resolveDemoPortalVisibilityPolicy({ progress: false }, fallback);

  assert.equal(policy.progress, false);
  assert.equal(policy.documents, undefined);
});

test('portal preview falls back when no agency policy has loaded', () => {
  const fallback = { progress: true };

  assert.equal(resolveDemoPortalVisibilityPolicy(null, fallback), fallback);
});

test('Admin-loaded agency visibility overrides local defaults and keeps unspecified fields', () => {
  const preferences = cacheDemoPortalVisibilityPolicy(
    { progress: false },
    { documents: false },
    { progress: true, documents: true, requests: true },
  );

  assert.deepEqual(preferences, { progress: false, documents: false, requests: true });
});
