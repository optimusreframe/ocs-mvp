import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { provisionTenantRuntimeIdentityFromControlPlane } from './tenant-runtime-identity-control-plane-provisioner.js';

const manifest = {
  schemaVersion: 1,
  deploymentId: '22222222-2222-4222-8222-222222222222',
  agencyId: '11111111-1111-4111-8111-111111111111',
  generation: 1,
  status: 'provisioning',
  runtimeId: '33333333-3333-4333-8333-333333333333',
  publicOrigin: 'https://agency.example.test',
  releaseId: 'release-test',
  resourceBindings: { database: 'db:agency-one', objectStorage: 'obj:agency-one', encryptionKeys: 'key:agency-one', workerQueue: 'queue:agency-one', backups: 'backup:agency-one' },
  workerRuntimeIds: {
    documentScanner: '44444444-4444-4444-8444-444444444444', policyExtraction: '55555555-5555-4555-8555-555555555555',
    claimExport: '66666666-6666-4666-8666-666666666666', portalDelivery: '77777777-7777-4777-8777-777777777777',
    automationSchedule: '88888888-8888-4888-8888-888888888888', backup: '99999999-9999-4999-8999-999999999999',
    idempotencyRetention: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', rateLimitRetention: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    policyJobRetention: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', oidcLoginTransactionRetention: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    claimExportRetention: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', contactChallengeExpiry: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
  },
};

function signedEnvelope(payloadManifest = manifest) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const payload = Buffer.from(JSON.stringify(payloadManifest));
  return {
    envelope: { payload, signature: sign(null, payload, privateKey), keyId: 'test-key' },
    trustedPublicKeys: new Map([['test-key', publicKey]]),
  };
}

test('control-plane provisioner verifies signature before opening the exact declared DB and closes it after success', async () => {
  const signed = signedEnvelope();
  const events = [];
  const result = await provisionTenantRuntimeIdentityFromControlPlane({
    ...signed,
    databaseAdapter: {
      async openDedicatedDatabase(input) {
        events.push(['open', input]);
        return { databaseResourceId: 'db:agency-one', pool: { connect() {} }, async close() { events.push(['close']); } };
      },
    },
    async provision(input) {
      events.push(['provision', input.tenantDeployment.manifest.status, input.targetDatabaseResourceId]);
      return { created: true };
    },
  });
  assert.deepEqual(result, { created: true });
  assert.deepEqual(events.map(([kind]) => kind), ['open', 'provision', 'close']);
  assert.deepEqual(events[0][1], { agencyId: manifest.agencyId, databaseResourceId: 'db:agency-one' });
});

test('control-plane provisioner rejects invalid signatures and non-provisioning status before opening a DB', async () => {
  let opens = 0;
  const signed = signedEnvelope();
  const adapter = { async openDedicatedDatabase() { opens += 1; throw new Error('must not open'); } };
  const tampered = { ...signed.envelope, payload: Buffer.from(JSON.stringify({ ...manifest, agencyId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' })) };
  await assert.rejects(provisionTenantRuntimeIdentityFromControlPlane({ ...signed, envelope: tampered, databaseAdapter: adapter }), /could not be provisioned safely/);
  await assert.rejects(provisionTenantRuntimeIdentityFromControlPlane({ ...signedEnvelope({ ...manifest, status: 'active' }), databaseAdapter: adapter }), /could not be provisioned safely/);
  assert.equal(opens, 0);
});

test('control-plane provisioner closes a wrong-resource target and never invokes the marker writer', async () => {
  const signed = signedEnvelope();
  let closed = 0;
  let provisioned = 0;
  await assert.rejects(provisionTenantRuntimeIdentityFromControlPlane({
    ...signed,
    databaseAdapter: { async openDedicatedDatabase() { return { databaseResourceId: 'db:wrong', pool: { connect() {} }, async close() { closed += 1; } }; } },
    async provision() { provisioned += 1; },
  }), /could not be provisioned safely/);
  assert.equal(closed, 1);
  assert.equal(provisioned, 0);
});

test('control-plane provisioner releases its target after writer failure and hides adapter errors', async () => {
  const signed = signedEnvelope();
  let closed = 0;
  await assert.rejects(provisionTenantRuntimeIdentityFromControlPlane({
    ...signed,
    databaseAdapter: { async openDedicatedDatabase() { return { databaseResourceId: 'db:agency-one', pool: { connect() {} }, async close() { closed += 1; } }; } },
    async provision() { throw new Error('synthetic private connection detail'); },
  }), /could not be provisioned safely/);
  assert.equal(closed, 1);
});
