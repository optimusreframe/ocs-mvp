import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { provisionTenantRuntimeIdentity } from './tenant-runtime-identity-provisioner.js';
import { verifyTenantDeploymentManifestEnvelope } from '../tenant-deployment-manifest.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const databaseResourceId = 'db:agency-one';
const manifest = Object.freeze({
  schemaVersion: 1,
  deploymentId: '22222222-2222-4222-8222-222222222222',
  agencyId,
  generation: 1,
  status: 'provisioning',
  runtimeId: '33333333-3333-4333-8333-333333333333',
  publicOrigin: 'https://agency.example.test',
  releaseId: 'release-test',
  resourceBindings: Object.freeze({ database: databaseResourceId, objectStorage: 'obj:agency-one', encryptionKeys: 'key:agency-one', workerQueue: 'queue:agency-one', backups: 'backup:agency-one' }),
  workerRuntimeIds: Object.freeze({
    documentScanner: '44444444-4444-4444-8444-444444444444', policyExtraction: '55555555-5555-4555-8555-555555555555',
    claimExport: '66666666-6666-4666-8666-666666666666', portalDelivery: '77777777-7777-4777-8777-777777777777',
    automationSchedule: '88888888-8888-4888-8888-888888888888', backup: '99999999-9999-4999-8999-999999999999',
    idempotencyRetention: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', rateLimitRetention: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    policyJobRetention: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', oidcLoginTransactionRetention: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    claimExportRetention: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', contactChallengeExpiry: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
  }),
});

function deployment() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const payload = Buffer.from(JSON.stringify(manifest));
  const signature = sign(null, payload, privateKey);
  return verifyTenantDeploymentManifestEnvelope({ payload, signature, keyId: 'test-key', trustedPublicKeys: new Map([['test-key', publicKey]]) });
}

function fakePool({ current = [], inserted = [{ agency_id: agencyId, database_resource_id: databaseResourceId }], failAt } = {}) {
  const statements = [];
  const client = {
    async query(sql, values) {
      const normalized = sql.trim().replace(/\s+/g, ' ');
      statements.push({ sql: normalized, values });
      if (normalized === failAt) throw new Error('synthetic DB failure');
      if (normalized.startsWith('SELECT agency_id,database_resource_id')) return { rows: current };
      if (normalized.startsWith('INSERT INTO ocs_runtime_identity')) return { rows: inserted };
      return { rows: [] };
    },
    release() { statements.push({ sql: 'RELEASE' }); },
  };
  return { pool: { async connect() { return client; } }, statements };
}

test('provisioner writes the marker only for a verified provisioning manifest and its bound DB resource', async () => {
  const fake = fakePool();
  const result = await provisionTenantRuntimeIdentity({ pool: fake.pool, tenantDeployment: deployment(), targetDatabaseResourceId: databaseResourceId });
  assert.deepEqual(result, { agencyId, databaseResourceId, created: true });
  assert.ok(fake.statements.some(({ sql }) => sql.startsWith('INSERT INTO ocs_runtime_identity')));
  assert.equal(fake.statements.at(-1).sql, 'RELEASE');
});

test('provisioner is idempotent for the exact existing marker and rejects a conflicting marker', async () => {
  const matching = fakePool({ current: [{ agency_id: agencyId, database_resource_id: databaseResourceId }] });
  assert.deepEqual(await provisionTenantRuntimeIdentity({ pool: matching.pool, tenantDeployment: deployment(), targetDatabaseResourceId: databaseResourceId }),
    { agencyId, databaseResourceId, created: false });
  assert.equal(matching.statements.some(({ sql }) => sql.startsWith('INSERT INTO ocs_runtime_identity')), false);

  for (const current of [
    [{ agency_id: agencyId, database_resource_id: 'db:other' }],
    [{ agency_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', database_resource_id: databaseResourceId }],
  ]) {
    const conflicting = fakePool({ current });
    await assert.rejects(provisionTenantRuntimeIdentity({ pool: conflicting.pool, tenantDeployment: deployment(), targetDatabaseResourceId: databaseResourceId }), /could not be provisioned safely/);
    assert.ok(conflicting.statements.some(({ sql }) => sql === 'ROLLBACK'));
  }
});

test('provisioner refuses unsigned deployment objects and resource IDs that do not match before opening a target', async () => {
  let connects = 0;
  const pool = { async connect() { connects += 1; throw new Error('must not open'); } };
  await assert.rejects(provisionTenantRuntimeIdentity({ pool, tenantDeployment: { manifest }, targetDatabaseResourceId: databaseResourceId }), /could not be provisioned safely/);
  await assert.rejects(provisionTenantRuntimeIdentity({ pool, tenantDeployment: deployment(), targetDatabaseResourceId: 'db:another-agency' }), /could not be provisioned safely/);
  assert.equal(connects, 0);
});

test('provisioner fails closed and rolls back when the agency is absent or database work fails', async () => {
  const absent = fakePool({ inserted: [] });
  await assert.rejects(provisionTenantRuntimeIdentity({ pool: absent.pool, tenantDeployment: deployment(), targetDatabaseResourceId: databaseResourceId }), /could not be provisioned safely/);
  assert.ok(absent.statements.some(({ sql }) => sql === 'ROLLBACK'));

  const broken = fakePool({ failAt: 'COMMIT' });
  await assert.rejects(provisionTenantRuntimeIdentity({ pool: broken.pool, tenantDeployment: deployment(), targetDatabaseResourceId: databaseResourceId }), /could not be provisioned safely/);
  assert.ok(broken.statements.some(({ sql }) => sql === 'ROLLBACK'));
  assert.equal(broken.statements.at(-1).sql, 'RELEASE');
});
