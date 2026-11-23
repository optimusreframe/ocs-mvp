import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import test from 'node:test';
import { createTenantDeploymentControlPlaneRepository } from './tenant-deployment-repository.js';
import { createTenantDeploymentOperations, tenantDeploymentOperationActions } from './tenant-deployment-operations.js';

function setup({ poolOverrides = {} } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const keyId = 'synthetic-control-plane-key';
  const poolCalls = [];
  const pool = {
    async query(sql) {
      poolCalls.push({ sql, values: [] });
      if (sql.includes('SELECT active_key_id,generation FROM ocs_control.signing_key_state')) {
        return { rows: [{ active_key_id: keyId, generation: 1 }] };
      }
      if (sql.includes('SELECT active_key_id,generation FROM ocs_control.signing_key_state') === false
        && sql.includes('FROM ocs_control.tenant_deployment_operations')) return { rows: [] };
      return { rows: [] };
    },
    async connect() {
      const owners = new Map();
      return {
        async query(sql, values = []) {
          poolCalls.push({ sql, values });
          if (sql.includes('SELECT active_key_id,generation FROM ocs_control.signing_key_state')) {
            return { rows: [{ active_key_id: keyId, generation: 1 }] };
          }
          if (sql.includes('FROM ocs_control.tenant_deployment_operations WHERE operation_id')) return { rows: [] };
          if (sql.includes('FROM ocs_control.tenant_deployments ORDER BY agency_id')) return { rows: [] };
          if (sql.includes('INSERT INTO ocs_control.resource_owners')) {
            owners.set(values[0], { agency_id: values[1], resource_kind: values[2] });
          }
          if (sql.includes('SELECT agency_id, resource_kind FROM ocs_control.resource_owners')) {
            return { rows: owners.has(values[0]) ? [owners.get(values[0])] : [] };
          }
          if (sql.includes('INSERT INTO ocs_control.tenant_deployment_events')) {
            poolCalls.push({ capturedAuditActor: values[7], capturedOccurredAt: values[8], capturedOperationId: values[1] });
          }
          return { rows: [], rowCount: 1 };
        },
        release() {},
      };
    },
    ...poolOverrides,
  };
  const repository = createTenantDeploymentControlPlaneRepository({
    pool, signManifestBytes: async (payload) => ({ signature: sign(null, payload, privateKey), keyId }),
    trustedPublicKeys: new Map([[keyId, publicKey]]), activeSigningKeyId: keyId,
  });
  return { repository, poolCalls };
}

test('deployment operations reject an inactive operator before reaching the control-plane repository', async () => {
  const { repository, poolCalls } = setup();
  const operations = createTenantDeploymentOperations({ repository, authorize: async () => ({ status: 'suspended', actorId: 'operator.demo' }) });
  await assert.rejects(operations.createDraft({ context: { session: 'server-context' }, manifest: {} }), { code: 'CONTROL_PLANE_FORBIDDEN' });
  assert.equal(poolCalls.length, 0);
});

test('an authorizer that does not execute inside its authority boundary cannot authorize an action', async () => {
  const { repository, poolCalls } = setup();
  const operations = createTenantDeploymentOperations({
    repository,
    authorize: async () => ({ status: 'active', actorId: 'operator.demo' }),
  });
  await assert.rejects(operations.readSigningKeyUsage({ context: { opaque: true } }), { code: 'CONTROL_PLANE_FORBIDDEN' });
  assert.equal(poolCalls.length, 0);
});

test('deployment read authorization is action-specific and uses the resolved server context', async () => {
  const context = Object.freeze({ sessionContext: 'resolved-by-host-authentication' });
  const calls = [];
  const { repository, poolCalls } = setup();
  const operations = createTenantDeploymentOperations({
    repository,
    authorize: async (request) => {
      calls.push(request);
      return request.execute({ status: 'active', actorId: 'verified.operator' });
    },
    now: () => '2026-11-05T14:00:00.000Z',
    makeId: () => '22222222-2222-4222-8222-222222222222',
  });

  const inventory = await operations.readSigningKeyUsage({ context, actorId: 'caller-forgery' });
  assert.deepEqual(inventory, { activeKeyId: 'synthetic-control-plane-key', generation: 1, keys: [] });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].action, tenantDeploymentOperationActions.readSigningKeyUsage);
  assert.equal(calls[0].context, context);
  assert.equal(poolCalls.length, 2);
});

test('worker lease coverage uses its own recent operator authorization and projects aggregate counts only', async () => {
  const context = Object.freeze({ sessionContext: 'resolved-by-platform-operator-host' });
  const calls = [];
  const { repository, poolCalls } = setup();
  const operations = createTenantDeploymentOperations({
    repository,
    authorize: async (request) => {
      calls.push(request);
      return request.execute({ status: 'active', actorId: 'verified.operator' });
    },
  });
  const result = await operations.readWorkerLeaseCoverage({ context });
  assert.deepEqual(result, {
    status: 'blocked', code: 'worker_lease_inventory_incomplete_or_divergent',
    expectedWorkerCount: 0, matchedWorkerCount: 0, missingWorkerCount: 0,
    mismatchedWorkerCount: 0, inactiveLeaseCount: 0, expiredLeaseCount: 0,
    deploymentMismatchCount: 0, leaseDurationMismatchCount: 0, unexpectedActiveLeaseCount: 0,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].action, tenantDeploymentOperationActions.readWorkerLeaseCoverage);
  assert.equal(calls[0].context, context);
  assert.ok(poolCalls.some(({ sql }) => sql.includes('tenant_runtime_lease_events')) === false,
    'an empty active inventory needs no lease-event query');
  assert.doesNotMatch(JSON.stringify(result), /agencyId|runtimeId|deploymentId/);
});

test('deployment create uses the authenticated actor and server clock, ignoring caller identity metadata', async () => {
  const { repository, poolCalls } = setup();
  const operations = createTenantDeploymentOperations({
    repository,
    authorize: async ({ action, execute }) => {
      assert.equal(action, tenantDeploymentOperationActions.createDraft);
      return execute({ status: 'active', actorId: 'verified.operator' });
    },
    now: () => '2026-11-05T14:00:00.000Z',
    makeId: () => '22222222-2222-4222-8222-222222222222',
  });
  const workerKinds = ['documentScanner', 'policyExtraction', 'claimExport', 'portalDelivery', 'automationSchedule', 'backup', 'idempotencyRetention', 'rateLimitRetention', 'policyJobRetention', 'oidcLoginTransactionRetention', 'claimExportRetention', 'contactChallengeExpiry'];
  const manifest = {
    schemaVersion: 1, deploymentId: randomUUID(), agencyId: randomUUID(), generation: 1, status: 'draft',
    runtimeId: randomUUID(), publicOrigin: 'https://demo.invalid', releaseId: 'demo.release.1',
    resourceBindings: {
      database: `db:${randomUUID()}`, objectStorage: `objects:${randomUUID()}`,
      encryptionKeys: `keys:${randomUUID()}`, workerQueue: `queue:${randomUUID()}`, backups: `backup:${randomUUID()}`,
    },
    workerRuntimeIds: Object.fromEntries(workerKinds.map((kind) => [kind, randomUUID()])),
  };

  await operations.createDraft({
    context: { resolvedByServer: true }, manifest, operationId: '33333333-3333-4333-8333-333333333333',
    actorId: 'caller.forgery', occurredAt: '1999-01-01T00:00:00.000Z',
  });

  assert.ok(poolCalls.some((call) => call.capturedAuditActor === 'verified.operator'));
  assert.ok(poolCalls.some((call) => call.capturedOccurredAt === '2026-11-05T14:00:00.000Z'));
  assert.ok(poolCalls.some((call) => call.capturedOperationId === '33333333-3333-4333-8333-333333333333'));
  assert.ok(!poolCalls.some((call) => call.capturedAuditActor === 'caller.forgery'));
});

test('deployment operation authorizer failures fail closed without querying durable state', async () => {
  const { repository, poolCalls } = setup();
  const operations = createTenantDeploymentOperations({
    repository,
    authorize: async () => { throw new Error('provider details stay private'); },
  });
  await assert.rejects(operations.readActiveDeploymentInventory({ context: { opaque: true } }), { code: 'CONTROL_PLANE_FORBIDDEN' });
  assert.equal(poolCalls.length, 0);
});

test('deployment operation factory rejects a fake repository instead of accepting a duck-typed adapter', () => {
  assert.throws(() => createTenantDeploymentOperations({
    repository: { readSigningKeyUsage: async () => ({}) }, authorize: async () => ({ status: 'active', actorId: 'operator.demo' }),
  }), /invalid or unavailable/);
});
