import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPortalDeliveryWorkerReadiness } from './portal-delivery-worker-readiness.js';

const agencyId = '11111111-1111-4111-8111-111111111111';

test('portal delivery worker readiness verifies only a tenant identity in local runtime', async () => {
  const calls = [];
  const result = await checkPortalDeliveryWorkerReadiness({
    runtime: 'local-development', agencyId,
    repository: { async verifyIdentity(input) { calls.push(input); return true; } },
  });
  assert.equal(result.status, 'ready');
  assert.equal(result.identityBinding, 'verified');
  assert.deepEqual(result.checks.map(({ name, status }) => [name, status]), [
    ['runtime', 'ready'], ['tenant_id_format', 'ready'], ['tenant_identity', 'ready'],
  ]);
  assert.deepEqual(calls, [{ agencyId }]);
});

test('non-local runtime and malformed tenant stop before identity lookup', async () => {
  let calls = 0;
  const repository = { async verifyIdentity() { calls += 1; return true; } };
  const production = await checkPortalDeliveryWorkerReadiness({ runtime: 'production', agencyId, repository });
  assert.deepEqual(production.checks, [{ name: 'runtime', status: 'blocked', reason: 'runtime_not_local' }]);
  const malformed = await checkPortalDeliveryWorkerReadiness({ runtime: 'local-development', agencyId: 'not-a-tenant', repository });
  assert.equal(malformed.identityBinding, 'not_checked');
  assert.equal(calls, 0);
});

test('revoked identity and repository failures return only bounded readiness codes', async () => {
  const inactive = await checkPortalDeliveryWorkerReadiness({
    runtime: 'local-development', agencyId, repository: { async verifyIdentity() { return false; } },
  });
  assert.equal(inactive.status, 'blocked');
  assert.equal(inactive.identityBinding, 'inactive');
  assert.equal(inactive.checks.at(-1).reason, 'worker_identity_inactive');

  const unavailable = await checkPortalDeliveryWorkerReadiness({
    runtime: 'local-development', agencyId,
    repository: { async verifyIdentity() { throw Object.assign(new Error('secret DB detail'), { code: '08006' }); } },
  });
  assert.equal(unavailable.status, 'blocked');
  assert.equal(unavailable.checks.at(-1).reason, 'PORTAL_DELIVERY_IDENTITY_UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(unavailable), /secret DB detail/);
});

test('readiness without an identity repository blocks without any side effects', async () => {
  const result = await checkPortalDeliveryWorkerReadiness({ runtime: 'local-development', agencyId });
  assert.equal(result.status, 'blocked');
  assert.equal(result.checks.at(-1).reason, 'identity_repository_unavailable');
});
