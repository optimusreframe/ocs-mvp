import assert from 'node:assert/strict';
import test from 'node:test';
import { createTenantDeploymentControlPlaneApp } from './tenant-deployment-routes.js';

async function appFor(operations, extra = {}) {
  return createTenantDeploymentControlPlaneApp({
    operations,
    resolveContext: async (request) => ({ source: 'synthetic-host-session', requestId: request.id }),
    ...extra,
  });
}

test('dedicated control-plane routes forward server-resolved context and aggregated reads', async (t) => {
  const calls = [];
  const app = await appFor({
    async readTenantDeploymentInventory(input) { calls.push(input); return { deployments: [] }; },
    async readActiveDeploymentInventory(input) { calls.push(input); return { activeAgencyCount: 0, activeDeploymentCount: 0 }; },
    async readWorkerLeaseCoverage(input) { calls.push(input); return { status: 'blocked', code: 'worker_lease_inventory_incomplete_or_divergent', expectedWorkerCount: 13, matchedWorkerCount: 8, missingWorkerCount: 3, mismatchedWorkerCount: 2, inactiveLeaseCount: 0, expiredLeaseCount: 1, deploymentMismatchCount: 1, leaseDurationMismatchCount: 0, unexpectedActiveLeaseCount: 0 }; },
    async readSigningKeyUsage(input) { calls.push(input); return { activeKeyId: 'synthetic-key', generation: 1, keys: [] }; },
    async readResourceAttestationKeyUsage(input) { calls.push(input); return { agencies: [] }; },
  });
  t.after(() => app.close());

  const responses = await Promise.all([
    app.inject({ method: 'GET', url: '/v1/platform/tenant-deployments' }),
    app.inject({ method: 'GET', url: '/v1/platform/tenant-deployments/worker-lease-coverage' }),
    app.inject({ method: 'GET', url: '/v1/platform/tenant-deployments/active' }),
    app.inject({ method: 'GET', url: '/v1/platform/tenant-deployments/signing-key-usage' }),
    app.inject({ method: 'GET', url: '/v1/platform/tenant-deployments/resource-attestation-key-usage' }),
  ]);
  assert.deepEqual(responses.map(({ statusCode }) => statusCode), [200, 200, 200, 200, 200]);
  assert.equal(calls.length, 5);
  assert.deepEqual(responses[1].json(), { status: 'blocked', code: 'worker_lease_inventory_incomplete_or_divergent', expectedWorkerCount: 13, matchedWorkerCount: 8, missingWorkerCount: 3, mismatchedWorkerCount: 2, inactiveLeaseCount: 0, expiredLeaseCount: 1, deploymentMismatchCount: 1, leaseDurationMismatchCount: 0, unexpectedActiveLeaseCount: 0 });
  assert.equal(responses[1].headers['cache-control'], 'private, no-store');
  assert.ok(calls.every(({ context }) => context.source === 'synthetic-host-session' && typeof context.requestId === 'string'));
});

test('worker lease coverage route serializes only the aggregate and keeps authorization failures generic', async (t) => {
  const app = await appFor({ async readWorkerLeaseCoverage() {
    return { status: 'blocked', code: 'worker_lease_inventory_incomplete_or_divergent', expectedWorkerCount: 1,
      matchedWorkerCount: 0, missingWorkerCount: 1, mismatchedWorkerCount: 0, inactiveLeaseCount: 0, expiredLeaseCount: 0,
      deploymentMismatchCount: 0, leaseDurationMismatchCount: 0, unexpectedActiveLeaseCount: 0,
      agencyId: '11111111-1111-4111-8111-111111111111', workerRuntimeId: '22222222-2222-4222-8222-222222222222' };
  } });
  t.after(() => app.close());
  const response = await app.inject({ method: 'GET', url: '/v1/platform/tenant-deployments/worker-lease-coverage' });
  assert.equal(response.statusCode, 200);
  assert.doesNotMatch(response.body, /agencyId|workerRuntimeId|11111111|22222222/);
  assert.equal(response.headers['cache-control'], 'private, no-store');

  const denied = await appFor({ async readWorkerLeaseCoverage() { const error = new Error('private operator policy detail'); error.code = 'CONTROL_PLANE_FORBIDDEN'; throw error; } });
  t.after(() => denied.close());
  const forbidden = await denied.inject({ method: 'GET', url: '/v1/platform/tenant-deployments/worker-lease-coverage' });
  assert.equal(forbidden.statusCode, 403);
  assert.doesNotMatch(forbidden.body, /private operator policy detail/);
});

test('unauthorized operations return a generic 403 problem without leaking adapter details', async (t) => {
  const app = await appFor({
    async readActiveDeploymentInventory() { const error = new Error('private identity provider detail'); error.code = 'CONTROL_PLANE_FORBIDDEN'; throw error; },
  });
  t.after(() => app.close());
  const response = await app.inject({ method: 'GET', url: '/v1/platform/tenant-deployments/active' });
  assert.equal(response.statusCode, 403);
  assert.equal(response.headers['content-type'].split(';')[0], 'application/problem+json');
  assert.deepEqual(response.json(), {
    type: 'about:blank', title: 'Forbidden', status: 403, instance: '/v1/platform/tenant-deployments/active',
  });
});

test('draft route validates the signed deployment shape and forbids caller-supplied actor fields', async (t) => {
  const calls = [];
  const app = await appFor({ async createDraft(input) { calls.push(input); return { manifest: input.manifest, replayed: false }; } });
  t.after(() => app.close());
  const validManifest = {
    schemaVersion: 1, deploymentId: '11111111-1111-4111-8111-111111111111', agencyId: '22222222-2222-4222-8222-222222222222',
    generation: 1, status: 'draft', runtimeId: '33333333-3333-4333-8333-333333333333',
    publicOrigin: 'https://agency.example.invalid', releaseId: 'demo.1',
    resourceBindings: { database: 'db:1', objectStorage: 'objects:1', encryptionKeys: 'keys:1', workerQueue: 'queue:1', backups: 'backup:1' },
    workerRuntimeIds: {
      documentScanner: '44444444-4444-4444-8444-444444444444', policyExtraction: '55555555-5555-4555-8555-555555555555',
      claimExport: '66666666-6666-4666-8666-666666666666', portalDelivery: '77777777-7777-4777-8777-777777777777',
      automationSchedule: '88888888-8888-4888-8888-888888888888', backup: '99999999-9999-4999-8999-999999999999',
      idempotencyRetention: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', rateLimitRetention: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      policyJobRetention: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', oidcLoginTransactionRetention: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      claimExportRetention: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', contactChallengeExpiry: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    },
  };
  const valid = await app.inject({ method: 'POST', url: '/v1/platform/tenant-deployments', payload: { manifest: validManifest } });
  assert.equal(valid.statusCode, 201);
  assert.equal(calls.length, 1);
  const forged = await app.inject({ method: 'POST', url: '/v1/platform/tenant-deployments', payload: { manifest: validManifest, actorId: 'forged' } });
  assert.equal(forged.statusCode, 201);
  assert.equal(calls.length, 2);
  assert.equal(Object.hasOwn(calls[1], 'actorId'), false, 'caller identity fields do not reach the operation service');
  const invalid = await app.inject({ method: 'POST', url: '/v1/platform/tenant-deployments', payload: { manifest: { ...validManifest, status: 'active' } } });
  assert.equal(invalid.statusCode, 400);
  assert.equal(calls.length, 2, 'invalid requests never reach the operation service');
});

test('transition route validates base64 attestations and keeps resource failures generic', async (t) => {
  const calls = [];
  const app = await appFor({ async transition(input) { calls.push(input); throw new Error('database secret must not escape'); } });
  t.after(() => app.close());
  const deploymentId = '11111111-1111-4111-8111-111111111111';
  const base = { nextStatus: 'provisioned', expectedGeneration: 2, resourceAttestation: {
    payload: Buffer.from('{}').toString('base64'), signature: Buffer.alloc(64).toString('base64'), keyId: 'synthetic-key',
  } };
  const failed = await app.inject({ method: 'POST', url: `/v1/platform/tenant-deployments/${deploymentId}/transition`, payload: base });
  assert.equal(failed.statusCode, 503);
  assert.doesNotMatch(failed.body, /database secret/);
  assert.equal(calls.length, 1);
  assert.ok(Buffer.isBuffer(calls[0].resourceAttestation.payload));
  const malformed = await app.inject({ method: 'POST', url: `/v1/platform/tenant-deployments/${deploymentId}/transition`, payload: {
    ...base, resourceAttestation: { ...base.resourceAttestation, payload: 'not-base64!' },
  } });
  assert.equal(malformed.statusCode, 400);
  assert.equal(calls.length, 1);
});

test('transition route distinguishes stale generations from valid state conflicts', async (t) => {
  let attempt = 0;
  const app = await appFor({ async transition() {
    const error = new Error('internal invariant detail');
    error.code = attempt++ === 0 ? 'CONTROL_PLANE_STALE_GENERATION' : 'CONTROL_PLANE_CONFLICT';
    throw error;
  } });
  t.after(() => app.close());
  const payload = { nextStatus: 'active', expectedGeneration: 3 };
  const url = '/v1/platform/tenant-deployments/11111111-1111-4111-8111-111111111111/transition';
  const stale = await app.inject({ method: 'POST', url, payload });
  const conflict = await app.inject({ method: 'POST', url, payload });
  assert.equal(stale.statusCode, 412);
  assert.equal(conflict.statusCode, 409);
  assert.doesNotMatch(stale.body + conflict.body, /internal invariant detail/);
});

test('dedicated routes expose atomic promotion and rollback with the same precondition contract', async (t) => {
  const calls = [];
  const app = await appFor({
    async promote(input) { calls.push(['promote', input]); return { replayed: false }; },
    async rollbackPromotion(input) { calls.push(['rollbackPromotion', input]); return { replayed: false }; },
  });
  t.after(() => app.close());
  const agencyId = '11111111-1111-4111-8111-111111111111';
  const deploymentId = '22222222-2222-4222-8222-222222222222';
  const priorDeploymentId = '33333333-3333-4333-8333-333333333333';
  const resourceAttestation = {
    payload: Buffer.from('{}').toString('base64'),
    signature: Buffer.alloc(64).toString('base64'), keyId: 'synthetic-key',
  };
  const payload = { expectedGeneration: 4, priorDeploymentId, priorExpectedGeneration: 6, resourceAttestation };
  const url = `/v1/platform/agencies/${agencyId}/tenant-deployments/${deploymentId}`;
  const promoted = await app.inject({ method: 'POST', url: `${url}/promote`, payload });
  const rolledBack = await app.inject({ method: 'POST', url: `${url}/rollback`, payload });
  assert.deepEqual([promoted.statusCode, rolledBack.statusCode], [200, 200]);
  assert.deepEqual(calls.map(([action]) => action), ['promote', 'rollbackPromotion']);
  assert.ok(calls.every(([, input]) => Buffer.isBuffer(input.resourceAttestation.payload)));
  assert.ok(calls.every(([, input]) => input.context.source === 'synthetic-host-session'));
});

test('route setup requires both the operation boundary and trusted context resolver', async () => {
  await assert.rejects(createTenantDeploymentControlPlaneApp({ operations: {} }), /trusted context resolver/);
});
