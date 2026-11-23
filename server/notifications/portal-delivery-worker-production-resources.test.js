import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import test from 'node:test';
import { assertProductionPortalDeliveryWorkerResources, createProductionPortalDeliveryWorkerResources } from './portal-delivery-worker-production-resources.js';
import { createProductionPortalDeliveryWorkerComposition } from './portal-delivery-worker-production-composition.js';
import { encryptPortalDeliveryPayload } from './portal-delivery-envelope.js';
import { createTenantPortalProviderCredentialLoader } from './tenant-portal-provider-credential-loader.js';
import { createTenantPortalDeliveryProviderBundle } from './tenant-portal-delivery-provider-bundle.js';
import { createPortalGmailRefreshTokenVersionReconciler } from './portal-provider-gmail-refresh-token-version-reconciler.js';
import { GOOGLE_OAUTH_TOKEN_ENDPOINT } from './gmail-oauth-access-token-provider.js';
import { GMAIL_SEND_ENDPOINT } from './gmail-portal-delivery-provider.js';
import { verifyTenantDeploymentManifestEnvelope } from '../tenant-deployment-manifest.js';
import {
  createProductionWorkerComposition,
  createProductionWorkerRegistry,
  runRegisteredProductionWorker,
} from '../production-worker-runtime.js';
import { PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS } from '../runtime-lease-policy.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const workerRuntimeId = '77777777-7777-4777-8777-777777777777';
const deployment = {
  schemaVersion: 4,
  deploymentId: '22222222-2222-4222-8222-222222222222',
  agencyId, generation: 1, status: 'active', runtimeId: '33333333-3333-4333-8333-333333333333',
  publicOrigin: 'https://agency.example.invalid', releaseId: 'ocs-portal-worker-resources-test',
  resourceBindings: { database: 'db:agency-one', objectStorage: 'objects:agency-one', encryptionKeys: 'keys:agency-one', workerQueue: 'queue:agency-one', backups: 'backups:agency-one' },
  workerRuntimeIds: {
    documentScanner: '44444444-4444-4444-8444-444444444444', policyExtraction: '55555555-5555-4555-8555-555555555555',
    claimExport: '66666666-6666-4666-8666-666666666666', portalDelivery: workerRuntimeId,
    automationSchedule: '88888888-8888-4888-8888-888888888888', backup: '99999999-9999-4999-8999-999999999999',
    idempotencyRetention: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', rateLimitRetention: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    policyJobRetention: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', oidcLoginTransactionRetention: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    claimExportRetention: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', contactChallengeExpiry: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    backupRestoreSessionReconciliation: '12121212-1212-4121-8121-121212121212',
  },
  workerLeasePolicies: Object.fromEntries(['documentScanner','policyExtraction','claimExport','portalDelivery','automationSchedule','backup','idempotencyRetention','rateLimitRetention','policyJobRetention','oidcLoginTransactionRetention','claimExportRetention','contactChallengeExpiry','backupRestoreSessionReconciliation'].map((name) => [name,{ttlMs:900,heartbeatMs:200}])),
  apiRuntimeLeasePolicy: { ttlMs: 900, heartbeatMs: 200 },
};
const signingKeys = generateKeyPairSync('ed25519');
const payload = Buffer.from(JSON.stringify(deployment));
const verified = verifyTenantDeploymentManifestEnvelope({
  payload, signature: sign(null, payload, signingKeys.privateKey), keyId: 'portal-test',
  trustedPublicKeys: new Map([['portal-test', signingKeys.publicKey]]),
});
const context = Object.freeze({
  runtime: 'production', workerKind: 'portal-delivery', agencyId, workerRuntimeId,
  releaseId: deployment.releaseId, tenantDeployment: verified,
});

function databaseFor({ markerMatches = true, identityActive = true, queryGate, queryResult } = {}) {
  const statements = [];
  let closed = false;
  let connects = 0;
  const database = {
    statements,
    get closed() { return closed; },
    get connects() { return connects; },
    async connect() {
      connects += 1;
      return {
        async query(sql, values = []) {
          statements.push({ sql, values });
          await queryGate?.(sql, values);
          const scripted = await queryResult?.(sql, values);
          if (scripted) return scripted;
          if (sql.includes('app_portal_delivery_worker_runtime_database_matches')) return { rows: [{ matches: markerMatches }] };
          if (sql.includes('app_verify_portal_delivery_worker_identity')) return { rows: [{ active: identityActive }] };
          return { rows: [] };
        },
        release() {},
      };
    },
    async end() { closed = true; },
  };
  return database;
}

test('Portal production resources verify signed dedicated database marker and worker login identity', async () => {
  const database = databaseFor();
  const resources = await createProductionPortalDeliveryWorkerResources({
    context, database, databaseResourceId: deployment.resourceBindings.database, close: () => database.end(),
  });
  assert.equal(resources.kind, 'ocs-production-portal-delivery-worker-resources');
  assert.equal(resources.databaseResourceId, 'db:agency-one');
  assert.doesNotThrow(() => assertProductionPortalDeliveryWorkerResources(resources, context));
  assert.equal(database.connects, 2);
  assert.deepEqual(database.statements.map(({ sql }) => sql).filter((sql) => sql.startsWith('SET LOCAL ROLE')),
    ['SET LOCAL ROLE ocs_portal_delivery_worker', 'SET LOCAL ROLE ocs_portal_delivery_worker']);
  assert.ok(database.statements.some(({ sql, values }) => sql.includes('app_portal_delivery_worker_runtime_database_matches')
    && values[1] === deployment.resourceBindings.database));
  assert.ok(database.statements.some(({ sql, values }) => sql.includes('app_verify_portal_delivery_worker_identity')
    && values[0] === agencyId));
  await resources.close();
  await resources.close();
  assert.equal(database.closed, true);
  await assert.rejects(Promise.resolve().then(() => resources.repository.verifyIdentity({ agencyId })));
  assert.throws(() => assertProductionPortalDeliveryWorkerResources(resources, context));
});

test('Portal worker resource close fences new calls and drains checked-out repository operations once', async () => {
  let signalQueryStarted;
  const queryStarted = new Promise((resolve) => { signalQueryStarted = resolve; });
  let releaseQuery;
  let gateEnabled = false;
  const queryGate = (sql) => {
    if (!gateEnabled || !sql.includes('app_verify_portal_delivery_worker_identity')) return;
    signalQueryStarted();
    return new Promise((resolve) => { releaseQuery = resolve; });
  };
  const database = databaseFor({ queryGate });
  let closeCalls = 0;
  const resources = await createProductionPortalDeliveryWorkerResources({
    context, database, databaseResourceId: deployment.resourceBindings.database,
    close: async () => { closeCalls += 1; await database.end(); },
  });

  gateEnabled = true;
  const operation = resources.repository.verifyIdentity({ agencyId });
  await queryStarted;
  let closeSettled = false;
  const closeOne = resources.close().then(() => { closeSettled = true; });
  const closeTwo = resources.close();
  await Promise.resolve();
  assert.equal(closeSettled, false);
  assert.equal(closeCalls, 0);
  await assert.rejects(Promise.resolve().then(() => resources.repository.verifyIdentity({ agencyId })), /resources are invalid or unavailable/);

  releaseQuery();
  assert.equal(await operation, true);
  await Promise.all([closeOne, closeTwo]);
  assert.equal(closeCalls, 1);
  assert.equal(database.closed, true);
});

test('Portal worker composition stops once and wipes tenant key material after its active run settles', async () => {
  const database = databaseFor();
  const resources = await createProductionPortalDeliveryWorkerResources({
    context, database, databaseResourceId: deployment.resourceBindings.database, close: () => database.end(),
  });
  const key = Buffer.alloc(32, 7);
  const keyring = new Map([['enc-v1', key]]);
  let providerCloses = 0;
  const providers = Object.fromEntries(['email', 'sms'].map((name) => [name, {
    kind: name === 'email' ? 'gmail-portal-delivery' : 'vonage-portal-delivery',
    timeoutMs: 100,
    async send() { throw new Error('synthetic test must not send'); },
    async close() { providerCloses += 1; },
  }]));
  const composition = createProductionPortalDeliveryWorkerComposition({
    context, resources, keyring, providers,
    credentialGuard: { async assertActive({ agencyId: scopedAgencyId, provider }) {
      return { active: true, agencyId: scopedAgencyId, provider, credentialVersion: 'synthetic-v1' };
    } },
    credentialVersions: { gmail: 'synthetic-v1', vonage: 'synthetic-v1' },
  });
  let closeRequested;
  const result = await composition.run({ pollIntervalMs: 100, onResult: () => { closeRequested = composition.close(); } });
  assert.deepEqual(result, { status: 'stopped', processed: 0 });
  await Promise.all([closeRequested, composition.close()]);
  assert.deepEqual([...key], Array(32).fill(0));
  assert.equal(keyring.size, 0);
  assert.equal(providerCloses, 2);
  assert.equal(database.closed, true);
  await assert.rejects(Promise.resolve().then(() => composition.run()), /composition is invalid or unavailable/);
});

test('Portal composition rejects cross-tenant credential evidence before transport invocation', async () => {
  const key = Buffer.alloc(32, 9);
  const keyring = new Map([['enc-v1', key]]);
  const intentId = randomUUID();
  const envelope = encryptPortalDeliveryPayload({ destination: 'demo@example.invalid', body: 'Synthetic welcome' }, {
    agencyId, intentId, keyId: 'enc-v1', key, channel: 'email', kind: 'customer_welcome',
  });
  let finishes = 0;
  const queryResult = (sql) => {
    if (sql.includes('app_portal_delivery_worker_runtime_database_matches')) return { rows: [{ matches: true }] };
    if (sql.includes('app_portal_delivery_key_usage')) return { rows: [{ encryption_key_id: 'enc-v1', retained_ciphertexts: '1' }] };
    if (sql.includes('app_lease_portal_delivery')) return { rows: [{
      intent_id: intentId, kind: 'customer_welcome', channel: 'email', encryption_key_id: 'enc-v1',
      encryption_nonce: envelope.nonce, encryption_tag: envelope.tag, encrypted_payload: envelope.ciphertext,
      attempt: 1, lease_actor_id: '00000000-0000-4000-8000-000000000021', lease_token: randomUUID(),
      lease_expires_at: new Date(Date.now() + 120_000),
    }] };
    if (sql.includes('app_finish_portal_delivery')) { finishes += 1; return { rows: [{ intent_id: intentId, status: 'failed', attempt: 1, failure_code: 'provider_rejected' }] }; }
    return undefined;
  };
  const database = databaseFor({ queryResult });
  const resources = await createProductionPortalDeliveryWorkerResources({
    context, database, databaseResourceId: deployment.resourceBindings.database, close: () => database.end(),
  });
  let sends = 0;
  const providers = {
    email: { kind: 'gmail-portal-delivery', timeoutMs: 100, async send() { sends += 1; return { status: 'accepted', providerReceipt: 'gmail:synthetic' }; } },
    sms: { kind: 'vonage-portal-delivery', timeoutMs: 100, async send() { sends += 1; return { status: 'accepted', providerReceipt: `vonage:${randomUUID()}` }; } },
  };
  const composition = createProductionPortalDeliveryWorkerComposition({
    context, resources, providers, keyring,
    credentialVersions: { gmail: 'gmail-v2', vonage: 'vonage-v1' },
    credentialGuard: { async assertActive(input) {
      assert.equal(input.agencyId, agencyId);
      assert.equal(input.provider, 'gmail');
      assert.equal(input.credentialVersion, 'gmail-v2');
      return { active: true, agencyId: '33333333-3333-4333-8333-333333333333', provider: 'gmail', credentialVersion: 'gmail-v2' };
    } },
  });
  await assert.rejects(composition.run(), (error) => error.code === 'PORTAL_DELIVERY_RESTART_REQUIRED');
  await composition.close();
  assert.equal(sends, 0);
  assert.equal(finishes, 0, 'rotation leaves the durable message lease to expire for the new worker');
  assert.equal(database.closed, true);
});

test('Portal composition rejects a stale but active credential version before transport invocation', async () => {
  const key = Buffer.alloc(32, 13);
  const keyring = new Map([['enc-v1', key]]);
  const intentId = randomUUID();
  const envelope = encryptPortalDeliveryPayload({ destination: 'demo@example.invalid', body: 'Synthetic welcome' }, {
    agencyId, intentId, keyId: 'enc-v1', key, channel: 'email', kind: 'customer_welcome',
  });
  let finishes = 0;
  const queryResult = (sql) => {
    if (sql.includes('app_portal_delivery_worker_runtime_database_matches')) return { rows: [{ matches: true }] };
    if (sql.includes('app_portal_delivery_key_usage')) return { rows: [{ encryption_key_id: 'enc-v1', retained_ciphertexts: '1' }] };
    if (sql.includes('app_lease_portal_delivery')) return { rows: [{
      intent_id: intentId, kind: 'customer_welcome', channel: 'email', encryption_key_id: 'enc-v1',
      encryption_nonce: envelope.nonce, encryption_tag: envelope.tag, encrypted_payload: envelope.ciphertext,
      attempt: 1, lease_actor_id: '00000000-0000-4000-8000-000000000021', lease_token: randomUUID(),
      lease_expires_at: new Date(Date.now() + 120_000),
    }] };
    if (sql.includes('app_finish_portal_delivery')) { finishes += 1; return { rows: [{ intent_id: intentId, status: 'failed', attempt: 1, failure_code: 'provider_rejected' }] }; }
    return undefined;
  };
  const database = databaseFor({ queryResult });
  const resources = await createProductionPortalDeliveryWorkerResources({
    context, database, databaseResourceId: deployment.resourceBindings.database, close: () => database.end(),
  });
  let sends = 0;
  const providers = {
    email: { kind: 'gmail-portal-delivery', timeoutMs: 100, async send() { sends += 1; return { status: 'accepted', providerReceipt: 'gmail:synthetic' }; } },
    sms: { kind: 'vonage-portal-delivery', timeoutMs: 100, async send() { sends += 1; return { status: 'accepted', providerReceipt: `vonage:${randomUUID()}` }; } },
  };
  const composition = createProductionPortalDeliveryWorkerComposition({
    context, resources, providers, keyring,
    credentialVersions: { gmail: 'gmail-v2', vonage: 'vonage-v1' },
    credentialGuard: { async assertActive(input) {
      assert.equal(input.agencyId, agencyId);
      assert.equal(input.provider, 'gmail');
      return { active: true, agencyId, provider: 'gmail', credentialVersion: 'gmail-v1' };
    } },
  });
  await assert.rejects(composition.run(), (error) => error.code === 'PORTAL_DELIVERY_RESTART_REQUIRED');
  await composition.close();
  assert.equal(sends, 0);
  assert.equal(finishes, 0, 'stale-version intent remains leased instead of becoming terminally failed');
  assert.equal(database.closed, true);
});

test('Portal composition aborts a timed-out credential guard and ignores its late approval', async () => {
  const key = Buffer.alloc(32, 11);
  const keyring = new Map([['enc-v1', key]]);
  const intentId = randomUUID();
  const envelope = encryptPortalDeliveryPayload({ destination: 'demo@example.invalid', body: 'Synthetic welcome' }, {
    agencyId, intentId, keyId: 'enc-v1', key, channel: 'email', kind: 'customer_welcome',
  });
  let finishes = 0;
  const queryResult = (sql) => {
    if (sql.includes('app_portal_delivery_worker_runtime_database_matches')) return { rows: [{ matches: true }] };
    if (sql.includes('app_portal_delivery_key_usage')) return { rows: [{ encryption_key_id: 'enc-v1', retained_ciphertexts: '1' }] };
    if (sql.includes('app_lease_portal_delivery')) return { rows: [{
      intent_id: intentId, kind: 'customer_welcome', channel: 'email', encryption_key_id: 'enc-v1',
      encryption_nonce: envelope.nonce, encryption_tag: envelope.tag, encrypted_payload: envelope.ciphertext,
      attempt: 1, lease_actor_id: '00000000-0000-4000-8000-000000000021', lease_token: randomUUID(),
      lease_expires_at: new Date(Date.now() + 120_000),
    }] };
    if (sql.includes('app_finish_portal_delivery')) { finishes += 1; return { rows: [{ intent_id: intentId, status: 'failed', attempt: 1, failure_code: 'provider_rejected' }] }; }
    return undefined;
  };
  const database = databaseFor({ queryResult });
  const resources = await createProductionPortalDeliveryWorkerResources({
    context, database, databaseResourceId: deployment.resourceBindings.database, close: () => database.end(),
  });
  let sends = 0;
  let lateGuardSettled = false;
  const providers = {
    email: { kind: 'gmail-portal-delivery', timeoutMs: 100, async send() { sends += 1; return { status: 'accepted', providerReceipt: 'gmail:synthetic' }; } },
    sms: { kind: 'vonage-portal-delivery', timeoutMs: 100, async send() { sends += 1; return { status: 'accepted', providerReceipt: `vonage:${randomUUID()}` }; } },
  };
  const composition = createProductionPortalDeliveryWorkerComposition({
    context, resources, providers, keyring,
    credentialVersions: { gmail: 'gmail-v2', vonage: 'vonage-v1' },
    credentialGuard: { async assertActive(input) {
      assert.equal(input.signal.aborted, false);
      await new Promise((resolve) => setTimeout(resolve, 150));
      lateGuardSettled = true;
      return { active: true, agencyId, provider: 'gmail', credentialVersion: 'gmail-v2' };
    } },
  });
  await assert.rejects(composition.run(), (error) => error.code === 'PORTAL_DELIVERY_RESTART_REQUIRED');
  await composition.close();
  await new Promise((resolve) => setTimeout(resolve, 170));
  assert.equal(lateGuardSettled, true);
  assert.equal(sends, 0);
  assert.equal(finishes, 0);
  assert.equal(database.closed, true);
});

test('Portal composition leaves an unstarted delivery leased when shutdown interrupts credential validation', async () => {
  const key = Buffer.alloc(32, 17);
  const keyring = new Map([['enc-v1', key]]);
  const intentId = randomUUID();
  const envelope = encryptPortalDeliveryPayload({ destination: 'demo@example.invalid', body: 'Synthetic welcome' }, {
    agencyId, intentId, keyId: 'enc-v1', key, channel: 'email', kind: 'customer_welcome',
  });
  let finishes = 0;
  const queryResult = (sql) => {
    if (sql.includes('app_portal_delivery_worker_runtime_database_matches')) return { rows: [{ matches: true }] };
    if (sql.includes('app_portal_delivery_key_usage')) return { rows: [{ encryption_key_id: 'enc-v1', retained_ciphertexts: '1' }] };
    if (sql.includes('app_lease_portal_delivery')) return { rows: [{
      intent_id: intentId, kind: 'customer_welcome', channel: 'email', encryption_key_id: 'enc-v1',
      encryption_nonce: envelope.nonce, encryption_tag: envelope.tag, encrypted_payload: envelope.ciphertext,
      attempt: 1, lease_actor_id: '00000000-0000-4000-8000-000000000021', lease_token: randomUUID(),
      lease_expires_at: new Date(Date.now() + 120_000),
    }] };
    if (sql.includes('app_finish_portal_delivery')) { finishes += 1; return { rows: [{ intent_id: intentId, status: 'failed', attempt: 1 }] }; }
    return undefined;
  };
  const database = databaseFor({ queryResult });
  const resources = await createProductionPortalDeliveryWorkerResources({
    context, database, databaseResourceId: deployment.resourceBindings.database, close: () => database.end(),
  });
  let sends = 0;
  let signalGuardStarted;
  const guardStarted = new Promise((resolve) => { signalGuardStarted = resolve; });
  let releaseGuard;
  const guardGate = new Promise((resolve) => { releaseGuard = resolve; });
  const providers = {
    email: { kind: 'gmail-portal-delivery', timeoutMs: 1000, async send() { sends += 1; return { status: 'accepted', providerReceipt: 'gmail:synthetic' }; } },
    sms: { kind: 'vonage-portal-delivery', timeoutMs: 1000, async send() { sends += 1; return { status: 'accepted', providerReceipt: `vonage:${randomUUID()}` }; } },
  };
  const composition = createProductionPortalDeliveryWorkerComposition({
    context, resources, providers, keyring,
    credentialVersions: { gmail: 'gmail-v2', vonage: 'vonage-v1' },
    credentialGuard: { async assertActive() {
      signalGuardStarted();
      await guardGate;
      return { active: true, agencyId, provider: 'gmail', credentialVersion: 'gmail-v2' };
    } },
  });
  const running = composition.run();
  await guardStarted;
  const closing = composition.close();
  const result = await running;
  releaseGuard();
  await closing;
  assert.deepEqual(result, { status: 'stopped', processed: 0 });
  assert.equal(sends, 0);
  assert.equal(finishes, 0, 'shutdown before provider transport lets the durable lease expire safely');
  assert.equal(database.closed, true);
});

test('Portal worker composition rebuilds a tenant credential bundle after rotation using only synthetic transport', async () => {
  const deliveryKey = Buffer.alloc(32, 23);
  const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    .export({ type: 'pkcs8', format: 'pem' }).toString();
  let activeVersions = { gmail: 'gmail-v1', vonage: 'vonage-v1' };
  let activeRefreshSecretVersionId = 'gmail-v1-refresh';
  let activeStatus = { gmail: 'active', vonage: 'active' };
  const secretVersions = new Map([
    ['gmail-v1-refresh', { createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString() }],
    ['synthetic-orphan-v1', { createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString() }],
  ]);
  const retiredSecretVersions = new Set();
  const lifecycleOrder = [];
  let stagedVersionSequence = 0;
  let emitRefreshRotation = true;
  let failExactDeleteOnce = true;
  let loaderReads = 0;
  const sourceBuffers = [];
  const secretProvider = {
    async readSecret(request) {
      loaderReads += 1;
      const value = request.purpose === 'portal-vonage-application-private-key'
        ? Buffer.from(privateKeyPem)
        : Buffer.from(request.purpose.endsWith('client-secret') ? 'synthetic-gmail-client-secret' : 'synthetic-gmail-refresh-token');
      sourceBuffers.push(value);
      return { value, versionId: request.versionId };
    },
  };
  const referenceRepository = {
    async resolveActivePortalProviderCredential({ agencyId: requestedAgencyId, provider }) {
      assert.equal(requestedAgencyId, agencyId);
      const version = activeVersions[provider];
      if (provider === 'gmail') return {
        agencyId, provider, status: activeStatus.gmail, credentialVersion: version,
        clientId: 'synthetic-client-id.apps.example.invalid', fromAddress: 'claims@example.invalid',
        secretReferences: {
          clientSecret: { reference: `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-client-secret`, versionId: `${version}-client` },
          refreshToken: { reference: `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-refresh-token`, versionId: activeRefreshSecretVersionId },
        },
      };
      return {
        agencyId, provider, status: activeStatus.vonage, credentialVersion: version,
        applicationId: '33333333-3333-4333-8333-333333333333', senderId: 'OCS-DEMO',
        secretReferences: {
          privateKey: { reference: `ocs/tenants/${agencyId}/portal-delivery/vonage/vonage-application-private-key`, versionId: `${version}-private` },
        },
      };
    },
  };
  const credentialLoader = createTenantPortalProviderCredentialLoader({ referenceRepository, secretProvider });
  const gmailRefreshTokenRotationStore = {
    async persistRefreshToken(input) {
      const stagedVersionId = `synthetic-refresh-rotated-${++stagedVersionSequence}`;
      assert.equal(input.agencyId, agencyId);
      assert.equal(input.expectedCredentialVersion, activeVersions.gmail);
      assert.equal(input.priorSecretVersionId, activeRefreshSecretVersionId);
      assert.equal(input.refreshToken.toString(), 'synthetic-rotated-refresh-token');
      lifecycleOrder.push('secret-stage');
      secretVersions.set(stagedVersionId, { createdAt: new Date().toISOString() });
      activeVersions = { ...activeVersions, gmail: input.nextCredentialVersion };
      activeRefreshSecretVersionId = stagedVersionId;
      lifecycleOrder.push('credential-cas-commit');
      return {
        agencyId, rotationId: input.rotationId, expectedCredentialVersion: input.expectedCredentialVersion,
        credentialVersion: input.nextCredentialVersion, secretVersionId: stagedVersionId, persisted: true,
      };
    },
  };
  const fetchUrls = [];
  let stallNextGmailSend = false;
  let notifyGmailSendStarted;
  let gmailSendAborted = false;
  const syntheticFetch = async (url, options = {}) => {
    fetchUrls.push(url);
    if (url === GOOGLE_OAUTH_TOKEN_ENDPOINT) {
      lifecycleOrder.push('oauth-token');
      const token = { access_token: `synthetic-access-token-${fetchUrls.length}`, token_type: 'Bearer', expires_in: 3600 };
      if (emitRefreshRotation) {
        emitRefreshRotation = false;
        token.refresh_token = 'synthetic-rotated-refresh-token';
      }
      return new Response(JSON.stringify(token), { status: 200 });
    }
    if (url === GMAIL_SEND_ENDPOINT && stallNextGmailSend) {
      stallNextGmailSend = false;
      notifyGmailSendStarted?.();
      return new Promise((resolve, reject) => {
        if (options.signal.aborted) { gmailSendAborted = true; reject(new Error('synthetic fetch aborted')); return; }
        options.signal.addEventListener('abort', () => {
          gmailSendAborted = true;
          reject(new Error('synthetic fetch aborted'));
        }, { once: true });
      });
    }
    if (url === GMAIL_SEND_ENDPOINT) {
      lifecycleOrder.push('gmail-send');
      return new Response(JSON.stringify({ id: `synthetic-message-${fetchUrls.length}` }), { status: 200 });
    }
    throw new Error('unexpected synthetic transport endpoint');
  };
  const deliveryEnvelope = (intentId) => encryptPortalDeliveryPayload({
    destination: 'demo@example.invalid', body: 'Synthetic OCS portal message',
  }, { agencyId, intentId, keyId: 'enc-v1', key: deliveryKey, channel: 'email', kind: 'customer_welcome' });
  let lastCompletionOutcome;
  const runCycle = async ({ closeDuringSend = false, loseRuntimeLeaseDuringSend = false, sendStarted } = {}) => {
    const intentId = randomUUID();
    const envelope = deliveryEnvelope(intentId);
    const queryResult = (sql, values = []) => {
      if (sql.includes('app_portal_delivery_key_usage')) return { rows: [{ encryption_key_id: 'enc-v1', retained_ciphertexts: '1' }] };
      if (sql.includes('app_lease_portal_delivery')) return { rows: [{
        intent_id: intentId, kind: 'customer_welcome', channel: 'email', encryption_key_id: 'enc-v1',
        encryption_nonce: envelope.nonce, encryption_tag: envelope.tag, encrypted_payload: envelope.ciphertext,
        attempt: 1, lease_actor_id: '00000000-0000-4000-8000-000000000021', lease_token: randomUUID(),
        lease_expires_at: new Date(Date.now() + 120_000),
      }] };
      if (sql.includes('app_finish_portal_delivery')) {
        lastCompletionOutcome = values[3];
        const status = { accepted: 'delivered', provider_rejected: 'failed', provider_retryable: 'retry', provider_ambiguous: 'review_required' }[values[3]];
        return { rows: [{ intent_id: intentId, status, attempt: 1, failure_code: null }] };
      }
      return undefined;
    };
    const database = databaseFor({ queryResult });
    const resources = await createProductionPortalDeliveryWorkerResources({
      context, database, databaseResourceId: deployment.resourceBindings.database, close: () => database.end(),
    });
    const bundle = await createTenantPortalDeliveryProviderBundle({
      agencyId, referenceRepository, credentialLoader, fetchImpl: syntheticFetch, timeoutMs: 1000,
      gmailRefreshTokenRotationStore,
    });
    const keyring = new Map([['enc-v1', Buffer.from(deliveryKey)]]);
    const composition = createProductionPortalDeliveryWorkerComposition({
      context, resources, keyring, ...bundle,
    });
    let closeRequested;
    const compositionId = 'ocs-portal-delivery-synthetic-integration-v1';
    const env = {
      OCS_RUNTIME: 'production', OCS_AGENCY_ID: agencyId, OCS_WORKER_RUNTIME_ID: workerRuntimeId,
      OCS_RELEASE_ID: deployment.releaseId, OCS_TENANT_PUBLIC_ORIGIN: deployment.publicOrigin,
      OCS_PORTAL_DELIVERY_WORKER_ENABLED: '1', OCS_PORTAL_DELIVERY_WORKER_COMPOSITION_ID: compositionId,
      [PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS['portal-delivery'].ttlMs]: '900',
      [PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS['portal-delivery'].heartbeatMs]: '200',
    };
    const workerComposition = createProductionWorkerComposition({
      workerKind: 'portal-delivery',
      run: (options) => composition.run({
        ...options,
        onResult(result) {
          options.onResult(result);
          if (result.status !== 'idle') closeRequested = composition.close();
        },
      }),
      close: () => composition.close(),
    });
    const registry = createProductionWorkerRegistry({ workerKind: 'portal-delivery', factories: {
      [compositionId]: async ({ tenantDeployment }) => {
        assert.equal(tenantDeployment.manifest.agencyId, agencyId);
        return workerComposition;
      },
    } });
    const leaseEvents = [];
    let leaseRenewals = 0;
    const runtimeLeaseProvider = {
      kind: 'ocs-runtime-lease-provider',
      async acquire(request) {
        assert.equal(request.agencyId, agencyId);
        assert.equal(request.workerKind, 'portal-delivery');
        return {
          leaseId: randomUUID(), agencyId, deploymentId: request.deploymentId,
          workerKind: request.workerKind, workerRuntimeId: request.workerRuntimeId,
          deploymentGeneration: request.deploymentGeneration, generation: 1, leaseDurationMs: request.leaseDurationMs,
        };
      },
      async renew(lease) {
        leaseRenewals += 1;
        if (loseRuntimeLeaseDuringSend && leaseRenewals > 1) throw new Error('synthetic runtime lease loss');
        return { ...lease, generation: lease.generation + 1 };
      },
      async release(lease) { leaseEvents.push(`release:${lease.generation}`); return { released: true }; },
    };
    const processController = new AbortController();
    const running = runRegisteredProductionWorker({
      workerKind: 'portal-delivery', env, registry, signal: processController.signal,
      tenantDeploymentProvider: {
        kind: 'tenant-deployment-manifest-provider',
        async readDeployment() {
          return { payload, signature: sign(null, payload, signingKeys.privateKey), keyId: 'portal-test' };
        },
      },
      runtimeLeaseProvider,
      trustedTenantManifestPublicKeys: new Map([['portal-test', signingKeys.publicKey]]),
      onResult(result) { if (result.status !== 'idle') closeRequested = composition.close(); },
    });
    if (closeDuringSend || loseRuntimeLeaseDuringSend) {
      await sendStarted;
      if (closeDuringSend) closeRequested = composition.close();
    }
    const result = await running;
    await closeRequested;
    assert.deepEqual(leaseEvents, ['release:2'], 'runtime lease releases only after worker composition cleanup');
    return { result, database, bundle, keyring, leaseEvents };
  };

  const first = await runCycle();
  assert.deepEqual(first.result, { status: 'stopped', processed: 1 });
  assert.equal(first.database.closed, true);
  assert.equal(first.keyring.size, 0);
  assert.deepEqual(first.bundle.credentialVersions, { gmail: 'gmail-v1', vonage: 'vonage-v1' });
  assert.deepEqual(lifecycleOrder.slice(0, 4), ['oauth-token', 'secret-stage', 'credential-cas-commit', 'gmail-send'],
    'a rotated OAuth response is staged and committed before Gmail send and before supervisor cleanup');
  assert.deepEqual(await first.bundle.credentialGuard.assertActive({ agencyId, provider: 'gmail', credentialVersion: 'gmail-v1' }), {
    active: false, agencyId, provider: 'gmail', credentialVersion: 'gmail-v1',
  });

  const reconciliation = createPortalGmailRefreshTokenVersionReconciler({
    agencyId,
    clock: () => Date.now(),
    secretStore: {
      async listImmutableVersions({ agencyId: requestedAgencyId, reference, limit }) {
        assert.equal(requestedAgencyId, agencyId);
        assert.equal(reference, `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-refresh-token`);
        const versions = [...secretVersions].map(([versionId, metadata]) => ({
          agencyId, reference, versionId, createdAt: metadata.createdAt, immutable: true,
        }));
        return versions.slice(0, limit);
      },
      async deleteImmutableVersion({ agencyId: requestedAgencyId, reference, versionId }) {
        assert.equal(requestedAgencyId, agencyId);
        assert.equal(retiredSecretVersions.has(versionId), true, 'only a DB-tombstoned secret version can be deleted');
        if (failExactDeleteOnce) {
          failExactDeleteOnce = false;
          throw new Error('synthetic ambiguous exact-version delete');
        }
        secretVersions.delete(versionId);
        lifecycleOrder.push('exact-version-delete');
        return { agencyId, reference, versionId, deleted: true };
      },
    },
    repository: {
      async retireUnreferencedVersion({ agencyId: requestedAgencyId, reference, versionId, createdAt }) {
        assert.equal(requestedAgencyId, agencyId);
        assert.equal(reference, `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-refresh-token`);
        const aged = Date.parse(createdAt) <= Date.now() - 24 * 60 * 60 * 1000;
        const current = versionId === activeRefreshSecretVersionId;
        const retired = aged && !current;
        if (retired) retiredSecretVersions.add(versionId);
        return { agencyId, reference, versionId, retired, retiredAt: retired ? new Date().toISOString() : null };
      },
    },
  });
  await assert.rejects(reconciliation.reconcile(), /could not be reconciled/,
    'a lost storage deletion response is sanitized while its tombstone remains durable');
  const reconciled = await reconciliation.reconcile();
  assert.equal(reconciled.retained, 1, 'the current rotated refresh-token version remains intact');
  assert.equal(reconciled.deleted, 2, 'the stale prior and the unreferenced synthetic orphan are deleted exactly');
  assert.equal(secretVersions.has(activeRefreshSecretVersionId), true);
  assert.equal(secretVersions.has('synthetic-orphan-v1'), false);

  const second = await runCycle();
  assert.deepEqual(second.result, { status: 'stopped', processed: 1 });
  assert.deepEqual(second.bundle.credentialVersions, { gmail: activeVersions.gmail, vonage: 'vonage-v1' });
  assert.equal(second.database.closed, true);
  assert.equal(second.keyring.size, 0);
  assert.equal(loaderReads, 6, 'both provider bundles resolve their tenant secrets afresh');
  assert.deepEqual(fetchUrls, [GOOGLE_OAUTH_TOKEN_ENDPOINT, GMAIL_SEND_ENDPOINT, GOOGLE_OAUTH_TOKEN_ENDPOINT, GMAIL_SEND_ENDPOINT]);
  assert.ok(sourceBuffers.every((buffer) => buffer.every((byte) => byte === 0)));
  assert.equal(activeStatus.gmail, 'active');

  let sendStartedResolve;
  const sendStarted = new Promise((resolve) => { sendStartedResolve = resolve; });
  notifyGmailSendStarted = sendStartedResolve;
  stallNextGmailSend = true;
  const third = await runCycle({ closeDuringSend: true, sendStarted });
  assert.deepEqual(third.result, { status: 'stopped', processed: 1 });
  assert.equal(lastCompletionOutcome, 'provider_ambiguous');
  assert.equal(gmailSendAborted, true, 'closing the composition aborts the active synthetic fetch');
  assert.equal(third.database.closed, true);
  assert.equal(third.keyring.size, 0);
  assert.equal(loaderReads, 9, 'the rotated bundle also freshly loads all provider secrets');
  assert.equal(fetchUrls.length, 6);
  assert.ok(sourceBuffers.every((buffer) => buffer.every((byte) => byte === 0)));

  let leaseLossSendStartedResolve;
  const leaseLossSendStarted = new Promise((resolve) => { leaseLossSendStartedResolve = resolve; });
  notifyGmailSendStarted = leaseLossSendStartedResolve;
  stallNextGmailSend = true;
  const fourth = await runCycle({ loseRuntimeLeaseDuringSend: true, sendStarted: leaseLossSendStarted });
  assert.deepEqual(fourth.result, { status: 'lease-lost', processed: 0 });
  assert.equal(lastCompletionOutcome, 'provider_ambiguous', 'lease loss after transport start requires manual review');
  assert.equal(gmailSendAborted, true);
  assert.equal(fourth.database.closed, true);
  assert.equal(fourth.keyring.size, 0);
  assert.deepEqual(fourth.leaseEvents, ['release:2'], 'only the last confirmed lease generation is released');
  assert.equal(loaderReads, 12);
  assert.equal(fetchUrls.length, 8);
  assert.ok(sourceBuffers.every((buffer) => buffer.every((byte) => byte === 0)));
});

test('Portal worker resources close and fail closed on marker, worker identity, or signed resource mismatch', async (t) => {
  for (const [name, options, resourceId] of [
    ['database marker mismatch', { markerMatches: false }, deployment.resourceBindings.database],
    ['inactive worker identity', { identityActive: false }, deployment.resourceBindings.database],
    ['resource binding mismatch', {}, 'db:another-agency'],
  ]) {
    await t.test(name, async () => {
      const database = databaseFor(options);
      await assert.rejects(createProductionPortalDeliveryWorkerResources({
        context, database, databaseResourceId: resourceId, close: () => database.end(),
      }), /resources are invalid or unavailable/);
      assert.equal(database.closed, true);
    });
  }
});

test('Portal worker resources refuse an untrusted worker context before using a database', async () => {
  const database = databaseFor();
  await assert.rejects(createProductionPortalDeliveryWorkerResources({
    context: { ...context, workerKind: 'document-scanner' }, database,
    databaseResourceId: deployment.resourceBindings.database, close: () => database.end(),
  }));
  assert.equal(database.connects, 0);
  assert.equal(database.closed, true);
});
