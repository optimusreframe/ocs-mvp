import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { verifyTenantDeploymentManifestEnvelope } from '../tenant-deployment-manifest.js';
import { assertProductionPolicyExtractionResources, createProductionPolicyExtractionResources } from './policy-extraction-production-resources.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const workerActorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const workerRuntimeId = '55555555-5555-4555-8555-555555555555';
const manifest = {
  schemaVersion: 3,
  deploymentId: '22222222-2222-4222-8222-222222222222',
  agencyId,
  generation: 4,
  status: 'active',
  runtimeId: '33333333-3333-4333-8333-333333333333',
  publicOrigin: 'https://agency.example.invalid',
  releaseId: 'ocs-policy-resource-test',
  resourceBindings: {
    database: 'db:agency-one', objectStorage: 'objects:agency-one', encryptionKeys: 'keys:agency-one',
    workerQueue: 'queue:agency-one', backups: 'backups:agency-one',
  },
  workerRuntimeIds: {
    documentScanner: '44444444-4444-4444-8444-444444444444',
    policyExtraction: workerRuntimeId,
    claimExport: '66666666-6666-4666-8666-666666666666',
    portalDelivery: '77777777-7777-4777-8777-777777777777',
    automationSchedule: '88888888-8888-4888-8888-888888888888',
    backup: '99999999-9999-4999-8999-999999999999',
    idempotencyRetention: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab',
    rateLimitRetention: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    policyJobRetention: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    oidcLoginTransactionRetention: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    claimExportRetention: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    contactChallengeExpiry: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    backupRestoreSessionReconciliation: '12121212-1212-4121-8121-121212121212',
  },
  workerLeasePolicies: Object.fromEntries([
    'documentScanner', 'policyExtraction', 'claimExport', 'portalDelivery', 'automationSchedule', 'backup',
    'idempotencyRetention', 'rateLimitRetention', 'policyJobRetention', 'oidcLoginTransactionRetention',
    'claimExportRetention', 'contactChallengeExpiry', 'backupRestoreSessionReconciliation',
  ].map((kind) => [kind, { ttlMs: 3000, heartbeatMs: 500 }])),
};
const keys = generateKeyPairSync('ed25519');
const payload = Buffer.from(JSON.stringify(manifest));
const tenantDeployment = verifyTenantDeploymentManifestEnvelope({
  payload,
  signature: sign(null, payload, keys.privateKey),
  keyId: 'policy-resource-test',
  trustedPublicKeys: new Map([['policy-resource-test', keys.publicKey]]),
});
const context = Object.freeze({
  runtime: 'production', workerKind: 'policy-extraction', agencyId, workerRuntimeId,
  releaseId: manifest.releaseId, tenantDeployment,
});

function databaseFor({ databaseMatches = true, identityMatches = true, onConnect = () => {} } = {}) {
  const statements = [];
  return {
    statements,
    async connect() {
      onConnect();
      return {
        async query(sql, values = []) {
          statements.push({ sql, values });
          if (sql.includes('app_policy_worker_runtime_database_matches')) return { rows: [{ matches: databaseMatches }] };
          if (sql.includes('app_verify_policy_extraction_worker_identity')) return { rows: [{ matches: identityMatches }] };
          if (sql.includes('app_reap_unstarted_policy_ai_usage')) return { rows: [{ released_count: 0, started_reconciliation_count: 0 }] };
          return { rows: [] };
        },
        release() {},
      };
    },
  };
}

function storage(resourceId = 'objects:agency-one', calls = []) {
  return Object.freeze({
    kind: 'synthetic-private-store', resourceId,
    async read() { calls.push('read'); return Buffer.from('synthetic policy bytes'); },
    async write() { calls.push('write'); },
    async remove() { calls.push('remove'); },
  });
}

const baseInput = (overrides = {}) => ({
  context,
  database: databaseFor(),
  databaseResourceId: 'db:agency-one',
  privateStorageAdapter: storage(),
  workerActorId,
  close: async () => {},
  ...overrides,
});

test('policy extraction resources require signed DB marker, object storage binding, and active DB worker identity', async () => {
  const database = databaseFor();
  let closes = 0;
  const resources = await createProductionPolicyExtractionResources(baseInput({ database, close: async () => { closes += 1; } }));
  assert.equal(resources.kind, 'ocs-production-policy-extraction-resources');
  assert.equal(resources.databaseResourceId, manifest.resourceBindings.database);
  assert.equal(resources.privateStorageResourceId, manifest.resourceBindings.objectStorage);
  assert.ok(database.statements.some(({ sql }) => sql === 'SET LOCAL ROLE ocs_policy_worker'));
  assert.ok(database.statements.some(({ sql, values }) => sql.includes('app_policy_worker_runtime_database_matches') && values[1] === manifest.resourceBindings.database));
  assert.ok(database.statements.some(({ sql, values }) => sql.includes('app_verify_policy_extraction_worker_identity') && values[0] === agencyId));
  assert.equal(assertProductionPolicyExtractionResources(resources, context), resources);
  await resources.close();
  await resources.close();
  assert.equal(closes, 1);
});

test('policy extraction refuses another DB resource before opening it and closes acquired capabilities', async () => {
  let connected = false;
  let closes = 0;
  await assert.rejects(createProductionPolicyExtractionResources(baseInput({
    database: databaseFor({ onConnect: () => { connected = true; } }),
    databaseResourceId: 'db:agency-two', close: async () => { closes += 1; },
  })), /resources are invalid/);
  assert.equal(connected, false);
  assert.equal(closes, 1);
});

test('policy extraction refuses private storage from another agency before DB access', async () => {
  let connected = false;
  let closes = 0;
  await assert.rejects(createProductionPolicyExtractionResources(baseInput({
    database: databaseFor({ onConnect: () => { connected = true; } }),
    privateStorageAdapter: storage('objects:agency-two'), close: async () => { closes += 1; },
  })), /resources are invalid/);
  assert.equal(connected, false);
  assert.equal(closes, 1);
});

test('policy extraction refuses a database whose immutable identity marker does not match', async () => {
  let closes = 0;
  await assert.rejects(createProductionPolicyExtractionResources(baseInput({
    database: databaseFor({ databaseMatches: false }), close: async () => { closes += 1; },
  })), /resources are invalid/);
  assert.equal(closes, 1);
});

test('policy extraction refuses a missing or revoked worker actor mapping', async () => {
  let closes = 0;
  await assert.rejects(createProductionPolicyExtractionResources(baseInput({
    database: databaseFor({ identityMatches: false }), close: async () => { closes += 1; },
  })), /resources are invalid/);
  assert.equal(closes, 1);
});

test('policy extraction resources cannot be copied or rebound to another deployment context', async () => {
  const resources = await createProductionPolicyExtractionResources(baseInput());
  assert.throws(() => assertProductionPolicyExtractionResources(Object.freeze({ ...resources }), context), /resources are invalid/);
  const changedContext = Object.freeze({ ...context, agencyId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
  assert.throws(() => assertProductionPolicyExtractionResources(resources, changedContext), /resources are invalid/);
});

test('private storage and AI usage ledger stay bound to the signed tenant resources through close', async () => {
  const database = databaseFor();
  const storageCalls = [];
  let closes = 0;
  const resources = await createProductionPolicyExtractionResources(baseInput({
    database,
    privateStorageAdapter: storage('objects:agency-one', storageCalls),
    close: async () => { closes += 1; },
  }));
  const pricing = {
    provider: 'anthropic', model: 'demo-balanced', rateCardVersion: 'synthetic-rate-v1', currency: 'USD',
    ratesPerMillionMicros: { input: 50_000, cachedInput: 5_000, cacheWrite: 62_500, output: 250_000 },
  };
  const ledger = resources.createUsageLedger({ pricing, reservationCostMicros: 500_000, tokenCaps: { maxInputTokens: 100, maxOutputTokens: 20 } });
  await ledger.reapUnstarted({ olderThanSeconds: 60, limit: 10 });
  const usageCall = database.statements.find(({ sql }) => sql.includes('app_reap_unstarted_policy_ai_usage'));
  assert.deepEqual(usageCall.values, [agencyId, 60, 10]);
  assert.ok(database.statements.some(({ sql }) => sql === 'SET LOCAL ROLE ocs_policy_worker'));
  assert.equal(await resources.privateStorageAdapter.read({ storageKey: 'synthetic/policy.pdf' }).then((bytes) => bytes.toString()), 'synthetic policy bytes');
  assert.deepEqual(storageCalls, ['read']);

  await resources.close();
  assert.equal(closes, 1);
  await assert.rejects(Promise.resolve().then(() => ledger.reapUnstarted({ olderThanSeconds: 60, limit: 10 })), /resources are invalid/);
  await assert.rejects(Promise.resolve().then(() => resources.privateStorageAdapter.read({ storageKey: 'synthetic/policy.pdf' })), /resources are invalid/);
  assert.deepEqual(storageCalls, ['read'], 'closed storage binding does not reach its underlying adapter');
  assert.equal(database.statements.filter(({ sql }) => sql.includes('app_reap_unstarted_policy_ai_usage')).length, 1,
    'closed ledger does not acquire another client');
});

test('production resource refuses a ledger reservation below its bounded token cost', async () => {
  const resources = await createProductionPolicyExtractionResources(baseInput());
  const pricing = {
    provider: 'anthropic', model: 'demo-balanced', rateCardVersion: 'synthetic-rate-v1', currency: 'USD',
    ratesPerMillionMicros: { input: 50_000, cachedInput: 5_000, cacheWrite: 250_000, output: 250_000 },
  };
  assert.throws(() => resources.createUsageLedger({
    pricing, reservationCostMicros: 1, tokenCaps: { maxInputTokens: 100_000, maxOutputTokens: 4_096 },
  }), /reservation is below its configured worst-case token cost/);
  await resources.close();
});
