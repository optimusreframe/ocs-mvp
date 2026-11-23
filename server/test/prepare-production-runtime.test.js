import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { migrationChecksum } from '../db/migration-checksum.js';
import test from 'node:test';
import { buildProductionApp } from '../app.js';
import { prepareProductionRuntime, preflightProductionTenantDeployment } from '../prepare-production-runtime.js';
import { createProductionWorkerRegistry } from '../production-worker-runtime.js';
import { createProductionPortalStepUpDeliveryContract } from '../notifications/portal-stepup-delivery-composition.js';

const migrationNames = readdirSync(new URL('../db/migrations/', import.meta.url)).filter((name) => name.endsWith('.sql')).sort();
const ring = (entries) => Buffer.from(JSON.stringify({
  activeKeyId: entries.at(-1)[0],
  keys: Object.fromEntries(entries.map(([id, key]) => [id, key.toString('base64url')])),
}));
const values = {
  databasePassword: Buffer.from('synthetic-production-database-password'),
  oidcCookieKeyRing: ring([['oidc-v1', randomBytes(32)]]),
  rateLimitHmacKeyRing: ring([['rate-v1', randomBytes(32)]]),
  cursorSigningKeyRing: ring([['cursor-v1', randomBytes(32)]]),
  contactChallengeKeyRing: ring([['contact-v1', randomBytes(32)]]),
  portalDeliveryEncryptionKeyRing: ring([['delivery-v1', randomBytes(32)]]),
};
const manifestSigningKeys = generateKeyPairSync('ed25519');
function tenantManifestDependencies(env = validEnvironment(), generation = Number(env.OCS_DEPLOYMENT_GENERATION)) {
  const manifest = {
    schemaVersion: 4,
    deploymentId: '41111111-1111-4111-8111-111111111111',
    agencyId: env.OCS_AGENCY_ID,
    generation,
    status: 'active',
    runtimeId: env.OCS_RUNTIME_ID,
    publicOrigin: env.OCS_PUBLIC_ORIGIN,
    releaseId: env.OCS_RELEASE_ID,
    resourceBindings: {
      database: 'db:synthetic-a', objectStorage: 'objects:synthetic-a', encryptionKeys: 'keys:synthetic-a',
      workerQueue: 'queue:synthetic-a', backups: 'backup:synthetic-a',
    },
    workerRuntimeIds: {
      documentScanner: '51111111-1111-4111-8111-111111111111',
      policyExtraction: '61111111-1111-4111-8111-111111111111',
      claimExport: '71111111-1111-4111-8111-111111111111',
      portalDelivery: '81111111-1111-4111-8111-111111111111',
      automationSchedule: '91111111-1111-4111-8111-111111111111',
      backup: 'a1111111-1111-4111-8111-111111111111',
      idempotencyRetention: 'b1111111-1111-4111-8111-111111111111',
      rateLimitRetention: 'c1111111-1111-4111-8111-111111111111',
      policyJobRetention: 'd1111111-1111-4111-8111-111111111111',
      oidcLoginTransactionRetention: 'e1111111-1111-4111-8111-111111111111',
      claimExportRetention: 'f2111111-1111-4111-8111-111111111111',
      contactChallengeExpiry: 'f3111111-1111-4111-8111-111111111111',
      backupRestoreSessionReconciliation: 'f4111111-1111-4111-8111-111111111111',
    },
    workerLeasePolicies: Object.fromEntries([
      'documentScanner', 'policyExtraction', 'claimExport', 'portalDelivery', 'automationSchedule', 'backup',
      'idempotencyRetention', 'rateLimitRetention', 'policyJobRetention', 'oidcLoginTransactionRetention',
      'claimExportRetention', 'contactChallengeExpiry', 'backupRestoreSessionReconciliation',
    ].map((worker) => [worker, { ttlMs: 30000, heartbeatMs: 5000 }])),
    apiRuntimeLeasePolicy: { ttlMs: 30000, heartbeatMs: 5000 },
  };
  const payload = Buffer.from(JSON.stringify(manifest));
  return {
    tenantDeploymentProvider: {
      kind: 'tenant-deployment-manifest-provider',
      async readDeployment({ agencyId, runtimeId }) {
        assert.equal(agencyId, env.OCS_AGENCY_ID);
        assert.equal(runtimeId, env.OCS_RUNTIME_ID);
        return { payload, signature: sign(null, payload, manifestSigningKeys.privateKey), keyId: 'manifest-test-v1' };
      },
    },
    trustedTenantManifestPublicKeys: new Map([['manifest-test-v1', manifestSigningKeys.publicKey]]),
    runtimeLeaseProvider: syntheticRuntimeLeaseProvider(),
  };
}

function syntheticRuntimeLeaseProvider() {
  return {
    kind: 'ocs-runtime-lease-provider',
    async acquire({ agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, leaseDurationMs }) {
      return { leaseId: randomUUID(), agencyId, deploymentId, workerKind, workerRuntimeId, deploymentGeneration, generation: 1, leaseDurationMs };
    },
    async renew(lease) { return { ...lease, generation: lease.generation + 1 }; },
    async assertCurrent() { return true; },
    async release() { return { released: true }; },
  };
}

function validEnvironment() {
  return {
    OCS_RUNTIME: 'production',
    OCS_AGENCY_ID: '11111111-1111-4111-8111-111111111111',
    OCS_RUNTIME_ID: '31111111-1111-4111-8111-111111111111',
    OCS_DEPLOYMENT_GENERATION: '1',
    OCS_AGENCY_API_RUNTIME_LEASE_TTL_MS: '30000',
    OCS_AGENCY_API_RUNTIME_LEASE_HEARTBEAT_MS: '5000',
    OCS_RELEASE_ID: 'ocs-2026.11.04+test',
    DATABASE_URL: 'postgres://ocs_app@db.example.invalid/ocs?sslmode=verify-full',
    OCS_PUBLIC_ORIGIN: 'https://ocs.example.invalid',
    OCS_OIDC_ISSUER: 'https://identity.example.invalid',
    OCS_OIDC_CLIENT_ID: 'synthetic-ocs-client',
    OCS_OIDC_AUTHORIZATION_ENDPOINT: 'https://identity.example.invalid/authorize',
    OCS_OIDC_TOKEN_ENDPOINT: 'https://identity.example.invalid/token',
    OCS_OIDC_JWKS_URI: 'https://identity.example.invalid/keys',
    OCS_OIDC_REDIRECT_URI: 'https://ocs.example.invalid/v1/auth/oidc/callback',
    OCS_OIDC_REQUIRED_ACR: 'synthetic-mfa',
    OCS_OIDC_REQUIRED_AMR: 'pwd,mfa',
    OCS_SECRET_REF_DATABASE_PASSWORD: 'vault/ocs/db',
    OCS_SECRET_REF_OIDC_COOKIE_KEY_RING: 'vault/ocs/oidc',
    OCS_SECRET_REF_RATE_LIMIT_HMAC_KEY_RING: 'vault/ocs/rate-limit',
    OCS_SECRET_REF_CURSOR_SIGNING_KEY_RING: 'vault/ocs/cursor',
    OCS_SECRET_REF_CONTACT_CHALLENGE_KEY_RING: 'vault/ocs/contact',
    OCS_SECRET_REF_PORTAL_DELIVERY_ENCRYPTION_KEY_RING: 'vault/ocs/portal-delivery/encryption',
    OCS_DOCUMENT_ROOT: '/tmp/ocs-production-runtime-test-documents',
  };
}

test('production rejects a channel-only Portal readiness callback before tenant, secret, lease, or database access', async () => {
  const dependencies = tenantManifestDependencies();
  let manifestReads = 0;
  let secretReads = 0;
  let leaseAcquisitions = 0;
  let poolConstructions = 0;
  const originalRead = dependencies.tenantDeploymentProvider.readDeployment;
  dependencies.tenantDeploymentProvider.readDeployment = async (...args) => {
    manifestReads += 1;
    return originalRead(...args);
  };
  dependencies.runtimeLeaseProvider.acquire = async () => {
    leaseAcquisitions += 1;
    throw new Error('must not acquire a lease');
  };
  await assert.rejects(prepareProductionRuntime({
    env: validEnvironment(),
    ...dependencies,
    portalStepUpDeliveryReadiness: {
      kind: 'ocs-portal-stepup-delivery-readiness-v1',
      async supportsChannel() { return true; },
    },
    secretProvider: { kind: 'secret-manager-adapter', async readSecret() { secretReads += 1; } },
    PoolClass: class ForbiddenPool { constructor() { poolConstructions += 1; } },
  }), /reviewed worker and verified credential composition/);
  assert.deepEqual({ manifestReads, secretReads, leaseAcquisitions, poolConstructions }, {
    manifestReads: 0, secretReads: 0, leaseAcquisitions: 0, poolConstructions: 0,
  });
});

test('direct production API construction cannot enable Portal provider-mode from a channel callback', () => {
  assert.throws(() => buildProductionApp({
    portalStepUpDeliveryReadiness: {
      kind: 'ocs-portal-stepup-delivery-readiness-v1',
      async supportsChannel() { return true; },
    },
  }), /reviewed worker and verified credential composition/);
});

test('production Portal static contract is tenant-pinned before manifest, secret, lease, or database access', async () => {
  const tenant = validEnvironment().OCS_AGENCY_ID;
  const workerRegistry = createProductionWorkerRegistry({ workerKind: 'portal-delivery', factories: { 'portal-delivery-v1': async () => ({}) } });
  const contract = createProductionPortalStepUpDeliveryContract({
    agencyId: '21111111-1111-4111-8111-111111111111', workerCompositionId: 'portal-delivery-v1', workerRegistry,
    databaseResourceId: 'db:synthetic-a',
  });
  let manifestReads = 0;
  let secretReads = 0;
  let leaseAcquisitions = 0;
  let poolConstructions = 0;
  const dependencies = tenantManifestDependencies();
  const originalRead = dependencies.tenantDeploymentProvider.readDeployment;
  dependencies.tenantDeploymentProvider.readDeployment = async (...args) => { manifestReads += 1; return originalRead(...args); };
  dependencies.runtimeLeaseProvider.acquire = async () => { leaseAcquisitions += 1; throw new Error('must not acquire a lease'); };
  await assert.rejects(prepareProductionRuntime({
    env: validEnvironment(), ...dependencies, portalStepUpDeliveryContract: contract,
    secretProvider: { kind: 'secret-manager-adapter', async readSecret() { secretReads += 1; } },
    PoolClass: class ForbiddenPool { constructor() { poolConstructions += 1; } },
  }), /contract must be verified for the pinned agency/);
  assert.notEqual(tenant, '21111111-1111-4111-8111-111111111111');
  assert.deepEqual({ manifestReads, secretReads, leaseAcquisitions, poolConstructions }, {
    manifestReads: 0, secretReads: 0, leaseAcquisitions: 0, poolConstructions: 0,
  });
});

test('production Portal static contract must match the signed tenant database before secret, lease, or database access', async () => {
  const env = validEnvironment();
  const workerRegistry = createProductionWorkerRegistry({ workerKind: 'portal-delivery', factories: { 'portal-delivery-v1': async () => ({}) } });
  const contract = createProductionPortalStepUpDeliveryContract({
    agencyId: env.OCS_AGENCY_ID, workerCompositionId: 'portal-delivery-v1', workerRegistry,
    databaseResourceId: 'db:another-synthetic-agency',
  });
  const dependencies = tenantManifestDependencies(env);
  let manifestReads = 0;
  let secretReads = 0;
  let leaseAcquisitions = 0;
  let poolConstructions = 0;
  const originalRead = dependencies.tenantDeploymentProvider.readDeployment;
  dependencies.tenantDeploymentProvider.readDeployment = async (...args) => { manifestReads += 1; return originalRead(...args); };
  dependencies.runtimeLeaseProvider.acquire = async () => { leaseAcquisitions += 1; throw new Error('must not acquire a lease'); };
  await assert.rejects(prepareProductionRuntime({
    env, ...dependencies, portalStepUpDeliveryContract: contract,
    secretProvider: { kind: 'secret-manager-adapter', async readSecret() { secretReads += 1; } },
    PoolClass: class ForbiddenPool { constructor() { poolConstructions += 1; } },
  }), /not bound to the signed tenant database/);
  assert.deepEqual({ manifestReads, secretReads, leaseAcquisitions, poolConstructions }, {
    manifestReads: 1, secretReads: 0, leaseAcquisitions: 0, poolConstructions: 0,
  });
});

function fixturePoolClass({ closeState, loginRole = 'ocs_app', databaseResourceId = 'db:synthetic-a' }) {
  return class SyntheticVerifiedPool extends EventEmitter {
    constructor({ connectionString }) { super(); this.connectionString = connectionString; }
    async query(sql) {
      closeState.queryCount++;
      closeState.queryStatements?.push(sql);
      if (sql.includes('session_user AS login_role')) return { rows: [{
        login_role: loginRole, effective_role: 'ocs_app', role_setting: loginRole === 'ocs_app' ? 'none' : 'ocs_app',
        rolcanlogin: true, rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolbypassrls: false,
      }] };
      if (sql.includes('WITH clock AS')) {
        const now = new Date();
        return { rows: [{ request_count: 1, expires_at: new Date(now.getTime() + 60000).toISOString(), now: now.toISOString() }] };
      }
      if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
      if (sql.includes('FROM schema_migrations')) return { rows: migrationNames.map((name) => ({ name, checksum: migrationChecksum(readFileSync(new URL(`../db/migrations/${name}`, import.meta.url), 'utf8')) })) };
      if (sql.includes('app_is_rate_limit_key_retired')) return { rows: [{ retired: true }] };
      throw new Error('unexpected synthetic database operation');
    }
    async connect() {
      return {
        async query(sql) {
          closeState.queryStatements?.push(sql);
          if (sql.includes('FROM agencies a JOIN ocs_runtime_identity')) return { rows: [{
            id: '11111111-1111-4111-8111-111111111111', status: 'active', database_resource_id: databaseResourceId,
          }] };
          return { rows: [] };
        },
        release() {},
      };
    }
    async end() { closeState.closed = true; }
  };
}

test('dedicated tenant deployment preflight authenticates manifest before any runtime resource adapters are involved', async () => {
  const env = validEnvironment();
  const dependencies = tenantManifestDependencies(env);
  const reads = [];
  const provider = {
    ...dependencies.tenantDeploymentProvider,
    async readDeployment(input) {
      reads.push(input);
      return dependencies.tenantDeploymentProvider.readDeployment(input);
    },
  };
  const result = await preflightProductionTenantDeployment({
    env,
    tenantDeploymentProvider: provider,
    trustedTenantManifestPublicKeys: dependencies.trustedTenantManifestPublicKeys,
  });
  assert.equal(result.config.agencyId, env.OCS_AGENCY_ID);
  assert.equal(result.tenantDeployment.manifest.agencyId, env.OCS_AGENCY_ID);
  assert.equal(result.tenantDeployment.manifest.resourceBindings.database, 'db:synthetic-a');
  assert.deepEqual(reads, [{ agencyId: env.OCS_AGENCY_ID, runtimeId: env.OCS_RUNTIME_ID }]);
  assert.deepEqual(Object.keys(result.config.secretReferences), [
    'databasePassword', 'oidcCookieKeyRing', 'rateLimitHmacKeyRing', 'cursorSigningKeyRing', 'contactChallengeKeyRing', 'portalDeliveryEncryptionKeyRing',
  ]);
  await assert.rejects(preflightProductionTenantDeployment({
    env: { ...env, OCS_RELEASE_ID: '../invalid' },
    tenantDeploymentProvider: provider,
    trustedTenantManifestPublicKeys: dependencies.trustedTenantManifestPublicKeys,
  }), /Production runtime configuration is invalid/);
  assert.equal(reads.length, 1, 'invalid static config is rejected before the manifest provider is read');
  await assert.rejects(preflightProductionTenantDeployment({
    env, tenantDeploymentProvider: provider, trustedTenantManifestPublicKeys: new Map(),
  }), /Production tenant deployment manifest and separately pinned trust keys are required/);
  assert.equal(reads.length, 1, 'empty trust roots are rejected before contacting the manifest provider');
});

test('dedicated tenant deployment preflight fails closed when manifest read exceeds its startup deadline', async () => {
  const env = validEnvironment();
  const dependencies = tenantManifestDependencies(env);
  let manifestReads = 0;
  dependencies.tenantDeploymentProvider.readDeployment = () => {
    manifestReads += 1;
    return new Promise(() => {});
  };
  await assert.rejects(preflightProductionTenantDeployment({
    env,
    ...dependencies,
    manifestReadTimeoutMs: 15,
  }), /manifest could not be authenticated and matched/);
  assert.equal(manifestReads, 1);
});

test('API lease acquisition timeout prevents resource startup and releases a lease returned late', async () => {
  const env = validEnvironment();
  const dependencies = tenantManifestDependencies(env);
  let finishAcquisition;
  let requestedLease;
  let releasedLease;
  let secretReads = 0;
  let poolConstructions = 0;
  dependencies.runtimeLeaseProvider.acquire = (request) => {
    requestedLease = request;
    return new Promise((resolve) => { finishAcquisition = resolve; });
  };
  dependencies.runtimeLeaseProvider.release = async (lease) => { releasedLease = lease; return { released: true }; };

  await assert.rejects(prepareProductionRuntime({
    env, ...dependencies,
    runtimeLeaseAcquisitionTimeoutMs: 15,
    secretProvider: { kind: 'secret-manager-adapter', async readSecret() { secretReads += 1; throw new Error('must not read secrets'); } },
    privateStorageAdapter: {
      kind: 'synthetic-private-object-store', resourceId: 'objects:synthetic-a',
      async write() {}, async read() { return Buffer.alloc(0); }, async remove() {},
    },
    resolvePortalIdentity: async () => null,
    resolveMitigationIdentity: async () => null,
    PoolClass: class ForbiddenPool { constructor() { poolConstructions += 1; } },
  }), /lease acquisition exceeded its startup deadline/);
  assert.equal(secretReads, 0);
  assert.equal(poolConstructions, 0);

  const lateLease = { ...requestedLease, leaseId: randomUUID(), generation: 1 };
  finishAcquisition(lateLease);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(releasedLease, lateLease);
});

test('a deployment promoted after manifest read cannot acquire a stale API lease or reach secrets and database', async () => {
  const env = validEnvironment();
  const dependencies = tenantManifestDependencies(env);
  const manifestReads = [];
  const leaseRequests = [];
  let secretReads = 0;
  let poolConstructions = 0;
  const originalRead = dependencies.tenantDeploymentProvider.readDeployment;
  dependencies.tenantDeploymentProvider = {
    ...dependencies.tenantDeploymentProvider,
    async readDeployment(input) {
      manifestReads.push(input);
      return originalRead(input);
    },
  };
  dependencies.runtimeLeaseProvider.acquire = async (request) => {
    leaseRequests.push(request);
    if (request.deploymentGeneration !== 2) {
      throw new Error('synthetic control plane rejected the deployment generation superseded after manifest read');
    }
    return syntheticRuntimeLeaseProvider().acquire(request);
  };

  await assert.rejects(prepareProductionRuntime({
    env,
    ...dependencies,
    secretProvider: {
      kind: 'secret-manager-adapter',
      async readSecret() { secretReads += 1; throw new Error('secrets must not be read for a stale deployment'); },
    },
    privateStorageAdapter: {
      kind: 'synthetic-private-object-store', resourceId: 'objects:synthetic-a',
      async write() {}, async read() { return Buffer.alloc(0); }, async remove() {},
    },
    resolvePortalIdentity: async () => null,
    resolveMitigationIdentity: async () => null,
    PoolClass: class ForbiddenPool { constructor() { poolConstructions += 1; } },
  }), /deployment generation superseded after manifest read/);

  assert.deepEqual(manifestReads, [{ agencyId: env.OCS_AGENCY_ID, runtimeId: env.OCS_RUNTIME_ID }]);
  assert.equal(leaseRequests.length, 1);
  assert.deepEqual({
    agencyId: leaseRequests[0].agencyId,
    deploymentId: leaseRequests[0].deploymentId,
    workerKind: leaseRequests[0].workerKind,
    workerRuntimeId: leaseRequests[0].workerRuntimeId,
    deploymentGeneration: leaseRequests[0].deploymentGeneration,
    leaseDurationMs: leaseRequests[0].leaseDurationMs,
  }, {
    agencyId: env.OCS_AGENCY_ID,
    deploymentId: '41111111-1111-4111-8111-111111111111',
    workerKind: 'agency-api',
    workerRuntimeId: env.OCS_RUNTIME_ID,
    deploymentGeneration: 1,
    leaseDurationMs: 30000,
  });
  assert.deepEqual({ secretReads, poolConstructions }, { secretReads: 0, poolConstructions: 0 });
});

test('production runtime preparation composes only synthetic injected dependencies and never listens', async () => {
  const previousRuntime = process.env.OCS_RUNTIME;
  process.env.OCS_RUNTIME = 'local-development';
  const closeState = { closed: false, queryCount: 0, queryStatements: [] };
  const secretCalls = [];
  const storedObjects = new Map();
  let portalResolverCalls = 0;
  const privateStorageAdapter = {
    kind: 'synthetic-private-object-store',
    resourceId: 'objects:synthetic-a',
    async write({ storageKey, bytes }) { storedObjects.set(storageKey, Buffer.from(bytes)); },
    async read({ storageKey }) { return Buffer.from(storedObjects.get(storageKey) ?? []); },
    async remove({ storageKey }) { return storedObjects.delete(storageKey); },
  };
  const provider = {
    kind: 'secret-manager-adapter',
    async readSecret({ reference, purpose }) {
      secretCalls.push({ reference, purpose });
      const name = Object.entries(validEnvironment()).find(([, value]) => value === reference)?.[0];
      const key = {
        OCS_SECRET_REF_DATABASE_PASSWORD: 'databasePassword',
        OCS_SECRET_REF_OIDC_COOKIE_KEY_RING: 'oidcCookieKeyRing',
        OCS_SECRET_REF_RATE_LIMIT_HMAC_KEY_RING: 'rateLimitHmacKeyRing',
        OCS_SECRET_REF_CURSOR_SIGNING_KEY_RING: 'cursorSigningKeyRing',
        OCS_SECRET_REF_CONTACT_CHALLENGE_KEY_RING: 'contactChallengeKeyRing',
        OCS_SECRET_REF_PORTAL_DELIVERY_ENCRYPTION_KEY_RING: 'portalDeliveryEncryptionKeyRing',
      }[name];
      return { versionId: 'synthetic-v1', value: values[key] };
    },
  };
  const runtimeDependencies = tenantManifestDependencies();
  let releasedRuntimeLease;
  runtimeDependencies.runtimeLeaseProvider.release = async (lease) => {
    releasedRuntimeLease = lease;
    return { released: true };
  };

  try {
    const prepared = await prepareProductionRuntime({
      env: validEnvironment(),
      ...runtimeDependencies,
      secretProvider: provider,
      PoolClass: fixturePoolClass({ closeState }),
      privateStorageAdapter,
      resolvePortalIdentity: async () => { portalResolverCalls += 1; return null; },
      resolveMitigationIdentity: async () => null,
    });
    assert.equal(typeof prepared.app.inject, 'function');
    assert.equal(prepared.config.runtime, 'production');
    let closeHookRan = false;
    prepared.app.addHook('onClose', async () => { closeHookRan = true; throw new Error('synthetic app close failure'); });
    assert.equal(secretCalls.length, 6);
    assert.equal(new Set(secretCalls.map(({ purpose }) => purpose)).size, 6);
    assert.equal(closeState.closed, false, 'preparation does not close or bind the server');
    prepared.advanceRuntimeLease({ ...prepared.runtimeLease, generation: prepared.runtimeLease.generation + 1 });
    const health = await prepared.app.inject({ method: 'GET', url: '/healthz' });
    assert.equal(health.statusCode, 200, health.body);
    assert.deepEqual(health.json(), { status: 'ok', runtime: 'production', externalServices: false });
    const databaseQueriesBeforeLiveness = closeState.queryCount;
    const live = await prepared.app.inject({ method: 'GET', url: '/livez' });
    assert.equal(live.statusCode, 200, live.body);
    assert.deepEqual(live.json(), { status: 'ok', runtime: 'production', externalServices: false });
    assert.equal(closeState.queryCount, databaseQueriesBeforeLiveness, 'production liveness does not probe the database');
    const portalQueryStart = closeState.queryStatements.length;
    const portalLogin = await prepared.app.inject({
      method: 'POST', url: '/v1/auth/portal/login/11111111-1111-4111-8111-111111111111',
      headers: { host: 'ocs.example.invalid', origin: 'https://ocs.example.invalid', 'content-type': 'application/json' },
      payload: { method: 'claim_zip', claimNumber: 'OCS-DEMO-01482', zipCode: '32801', deliveryChannel: 'email' },
    });
    assert.equal(portalLogin.statusCode, 503, 'production portal login fails closed until a verified delivery channel is configured');
    const portalLoginQueries = closeState.queryStatements.slice(portalQueryStart);
    assert.ok(portalLoginQueries.some((sql) => sql.includes('WITH clock AS')), 'portal login keeps its rate-limit check active');
    assert.ok(portalLoginQueries.every((sql) => !/\b(claims|clients|policyholders|claim_policyholders)\b/i.test(sql)), 'unconfigured portal login does not query claim, client, or policyholder data');
    const unauthenticatedPortalRead = await prepared.app.inject({
      method: 'GET', url: '/v1/portal/claims', headers: { host: 'ocs.example.invalid' },
    });
    assert.equal(unauthenticatedPortalRead.statusCode, 401, 'production portal reads require an OCS-issued session');
    const invalidCookiePortalRead = await prepared.app.inject({
      method: 'GET', url: '/v1/portal/claims',
      headers: { host: 'ocs.example.invalid', cookie: '__Host-ocs_portal_session=invalid' },
    });
    assert.equal(invalidCookiePortalRead.statusCode, 401, 'an invalid portal session cookie is rejected');
    assert.equal(portalResolverCalls, 0, 'production portal reads never fall back to an injected identity resolver');
    assert.equal(portalLogin.headers['cache-control'], 'no-store');
    assert.equal(Object.hasOwn(portalLogin.json(), 'demoCode'), false, 'production never discloses a portal step-up code');
    const demoActor = await prepared.app.inject({
      method: 'GET', url: '/v1/clients',
      headers: { host: 'ocs.example.invalid', 'x-ocs-demo-actor': 'admin-a', 'x-ocs-agency-id': '11111111-1111-4111-8111-111111111111' },
    });
    assert.equal(demoActor.statusCode, 401, 'the production API ignores local demo identity and requires a staff session');
    const firstClose = prepared.close();
    const repeatedClose = prepared.close();
    assert.equal(firstClose, repeatedClose, 'concurrent shutdown calls share one cleanup operation');
    await assert.rejects(firstClose, /synthetic app close failure/);
    assert.equal(closeHookRan, true);
    assert.equal(closeState.closed, true, 'database pool closes even when app shutdown rejects');
    assert.equal(releasedRuntimeLease.generation, prepared.runtimeLease.generation + 1, 'shutdown releases the latest API lease generation');
  } finally {
    if (previousRuntime === undefined) delete process.env.OCS_RUNTIME;
    else process.env.OCS_RUNTIME = previousRuntime;
  }
});

test('production runtime preparation follows its explicit environment and refuses local mode before loading secrets or database pools', async () => {
  const previousRuntime = process.env.OCS_RUNTIME;
  process.env.OCS_RUNTIME = 'production';
  let providerCalls = 0;
  try {
    await assert.rejects(prepareProductionRuntime({
      env: { ...validEnvironment(), OCS_RUNTIME: 'local-development' },
      ...tenantManifestDependencies(),
      secretProvider: { kind: 'secret-manager-adapter', async readSecret() { providerCalls += 1; } },
      PoolClass: class ForbiddenPool {},
    }), /requires OCS_RUNTIME=production/);
    assert.equal(providerCalls, 0);
  } finally {
    if (previousRuntime === undefined) delete process.env.OCS_RUNTIME;
    else process.env.OCS_RUNTIME = previousRuntime;
  }
});

test('production runtime validates the secret provider contract before acquiring a runtime lease or opening an app database pool', async () => {
  const env = validEnvironment();
  const dependencies = tenantManifestDependencies(env);
  let manifestReads = 0;
  let leaseAcquisitions = 0;
  let poolConstructions = 0;
  const manifestProvider = dependencies.tenantDeploymentProvider;
  dependencies.tenantDeploymentProvider = {
    ...manifestProvider,
    async readDeployment(input) {
      manifestReads += 1;
      return manifestProvider.readDeployment(input);
    },
  };
  const acquire = dependencies.runtimeLeaseProvider.acquire;
  dependencies.runtimeLeaseProvider.acquire = async (...args) => {
    leaseAcquisitions += 1;
    return acquire(...args);
  };
  await assert.rejects(prepareProductionRuntime({
    env, ...dependencies,
    secretProvider: undefined,
    privateStorageAdapter: {
      kind: 'synthetic-private-object-store', resourceId: 'objects:synthetic-a',
      async write() {}, async read() { return Buffer.alloc(0); }, async remove() {},
    },
    resolvePortalIdentity: async () => null,
    resolveMitigationIdentity: async () => null,
    PoolClass: class ForbiddenPool { constructor() { poolConstructions += 1; } },
  }), /Production secret provider contract is invalid or unavailable/);
  assert.deepEqual({ manifestReads, leaseAcquisitions, poolConstructions }, { manifestReads: 1, leaseAcquisitions: 0, poolConstructions: 0 });
});

test('production runtime preparation rejects local filesystem storage before loading secrets or opening a pool', async () => {
  const previousRuntime = process.env.OCS_RUNTIME;
  process.env.OCS_RUNTIME = 'production';
  let providerCalls = 0;
  let poolConstructions = 0;
  try {
    await assert.rejects(prepareProductionRuntime({
      env: validEnvironment(),
      ...tenantManifestDependencies(),
      secretProvider: { kind: 'secret-manager-adapter', async readSecret() { providerCalls += 1; } },
      PoolClass: class ForbiddenPool { constructor() { poolConstructions += 1; } },
      privateStorageAdapter: {
        kind: 'local-private-filesystem',
        async write() {}, async read() { return Buffer.alloc(0); }, async remove() {},
      },
      resolvePortalIdentity: async () => null,
      resolveMitigationIdentity: async () => null,
    }), /private document storage adapter/i);
    assert.equal(providerCalls, 0);
    assert.equal(poolConstructions, 0);
  } finally {
    if (previousRuntime === undefined) delete process.env.OCS_RUNTIME;
    else process.env.OCS_RUNTIME = previousRuntime;
  }
});

test('production runtime preparation rejects a storage adapter bound to another agency before resolving secrets', async () => {
  const previousRuntime = process.env.OCS_RUNTIME;
  process.env.OCS_RUNTIME = 'production';
  let secretCalls = 0;
  let poolConstructions = 0;
  try {
    await assert.rejects(prepareProductionRuntime({
      env: validEnvironment(),
      ...tenantManifestDependencies(),
      secretProvider: { kind: 'secret-manager-adapter', async readSecret() { secretCalls += 1; } },
      PoolClass: class ForbiddenPool { constructor() { poolConstructions += 1; } },
      privateStorageAdapter: {
        kind: 'synthetic-private-object-store', resourceId: 'objects:synthetic-other-agency',
        async write() {}, async read() { return Buffer.alloc(0); }, async remove() {},
      },
      resolvePortalIdentity: async () => null,
      resolveMitigationIdentity: async () => null,
    }), /does not match its signed agency resource binding/);
    assert.equal(secretCalls, 0, 'storage binding is checked before secret resolution');
    assert.equal(poolConstructions, 0, 'storage binding is checked before a database pool is created');
  } finally {
    if (previousRuntime === undefined) delete process.env.OCS_RUNTIME;
    else process.env.OCS_RUNTIME = previousRuntime;
  }
});

test('production runtime preparation rejects an unauthenticated tenant manifest before secrets or database access', async () => {
  const previousRuntime = process.env.OCS_RUNTIME;
  process.env.OCS_RUNTIME = 'production';
  let secretCalls = 0;
  let poolConstructions = 0;
  const storageAdapterReads = [];
  const forbiddenStorageAdapter = new Proxy({}, { get(_target, property) { storageAdapterReads.push(String(property)); throw new Error('storage must remain untouched before manifest verification'); } });
  const manifestDependencies = tenantManifestDependencies();
  const invalidProvider = {
    ...manifestDependencies.tenantDeploymentProvider,
    async readDeployment(input) {
      const envelope = await manifestDependencies.tenantDeploymentProvider.readDeployment(input);
      return { ...envelope, signature: Buffer.alloc(64) };
    },
  };
  try {
    await assert.rejects(prepareProductionRuntime({
      env: validEnvironment(),
      tenantDeploymentProvider: invalidProvider,
      trustedTenantManifestPublicKeys: manifestDependencies.trustedTenantManifestPublicKeys,
      privateStorageAdapter: forbiddenStorageAdapter,
      secretProvider: { kind: 'secret-manager-adapter', async readSecret() { secretCalls += 1; } },
      PoolClass: class ForbiddenPool { constructor() { poolConstructions += 1; } },
    }), /manifest could not be authenticated and matched/);
    assert.equal(secretCalls, 0);
    assert.equal(poolConstructions, 0);
    assert.deepEqual(storageAdapterReads, [], 'storage adapter is not inspected before the signed tenant manifest passes');
  } finally {
    if (previousRuntime === undefined) delete process.env.OCS_RUNTIME;
    else process.env.OCS_RUNTIME = previousRuntime;
  }
});

test('production runtime preparation rejects a correctly signed but stale deployment generation before runtime resources', async () => {
  const previousRuntime = process.env.OCS_RUNTIME;
  process.env.OCS_RUNTIME = 'production';
  let secretCalls = 0;
  let poolConstructions = 0;
  const env = validEnvironment();
  try {
    await assert.rejects(prepareProductionRuntime({
      env,
      ...tenantManifestDependencies(env, 2),
      secretProvider: { kind: 'secret-manager-adapter', async readSecret() { secretCalls += 1; } },
      PoolClass: class ForbiddenPool { constructor() { poolConstructions += 1; } },
      privateStorageAdapter: {
        kind: 'synthetic-private-object-store', resourceId: 'objects:synthetic-a',
        async write() {}, async read() { return Buffer.alloc(0); }, async remove() {},
      },
      resolvePortalIdentity: async () => null,
      resolveMitigationIdentity: async () => null,
    }), /manifest could not be authenticated and matched/);
    assert.equal(secretCalls, 0, 'a stale signed generation fails before secret resolution');
    assert.equal(poolConstructions, 0, 'a stale signed generation fails before database pool creation');
  } finally {
    if (previousRuntime === undefined) delete process.env.OCS_RUNTIME;
    else process.env.OCS_RUNTIME = previousRuntime;
  }
});

test('production runtime preparation tears down the pool when database identity preflight fails', async () => {
  const previousRuntime = process.env.OCS_RUNTIME;
  process.env.OCS_RUNTIME = 'production';
  const closeState = { closed: false, queryCount: 0 };
  const secretCalls = [];
  const provider = {
    kind: 'secret-manager-adapter',
    async readSecret({ reference, purpose }) {
      secretCalls.push({ reference, purpose });
      const name = Object.entries(validEnvironment()).find(([, value]) => value === reference)?.[0];
      const key = {
        OCS_SECRET_REF_DATABASE_PASSWORD: 'databasePassword',
        OCS_SECRET_REF_OIDC_COOKIE_KEY_RING: 'oidcCookieKeyRing',
        OCS_SECRET_REF_RATE_LIMIT_HMAC_KEY_RING: 'rateLimitHmacKeyRing',
        OCS_SECRET_REF_CURSOR_SIGNING_KEY_RING: 'cursorSigningKeyRing',
        OCS_SECRET_REF_CONTACT_CHALLENGE_KEY_RING: 'contactChallengeKeyRing',
        OCS_SECRET_REF_PORTAL_DELIVERY_ENCRYPTION_KEY_RING: 'portalDeliveryEncryptionKeyRing',
      }[name];
      return { versionId: 'synthetic-v1', value: values[key] };
    },
  };

  try {
    class WrongIdentityPool extends fixturePoolClass({ closeState, loginRole: 'ocs_admin' }) {}
    await assert.rejects(prepareProductionRuntime({
      env: validEnvironment(),
      ...tenantManifestDependencies(),
      secretProvider: provider,
      PoolClass: WrongIdentityPool,
      privateStorageAdapter: {
        kind: 'synthetic-private-object-store',
        resourceId: 'objects:synthetic-a',
        async write() {}, async read() { return Buffer.alloc(0); }, async remove() {},
      },
      resolvePortalIdentity: async () => null,
      resolveMitigationIdentity: async () => null,
    }), /Production database pool could not be safely configured or verified/);
    assert.equal(closeState.closed, true, 'the pool is closed when identity preflight rejects it');
    assert.equal(secretCalls.length, 6, 'only the expected synthetic secret references were resolved');
  } finally {
    if (previousRuntime === undefined) delete process.env.OCS_RUNTIME;
    else process.env.OCS_RUNTIME = previousRuntime;
  }
});

test('production runtime preparation closes a dedicated agency pool when its database binding differs from the signed manifest', async () => {
  const previousRuntime = process.env.OCS_RUNTIME;
  process.env.OCS_RUNTIME = 'production';
  const closeState = { closed: false, queryCount: 0 };
  const secretCalls = [];
  const storageCalls = [];
  const provider = {
    kind: 'secret-manager-adapter',
    async readSecret({ reference, purpose }) {
      secretCalls.push({ reference, purpose });
      const name = Object.entries(validEnvironment()).find(([, value]) => value === reference)?.[0];
      const key = {
        OCS_SECRET_REF_DATABASE_PASSWORD: 'databasePassword',
        OCS_SECRET_REF_OIDC_COOKIE_KEY_RING: 'oidcCookieKeyRing',
        OCS_SECRET_REF_RATE_LIMIT_HMAC_KEY_RING: 'rateLimitHmacKeyRing',
        OCS_SECRET_REF_CURSOR_SIGNING_KEY_RING: 'cursorSigningKeyRing',
        OCS_SECRET_REF_CONTACT_CHALLENGE_KEY_RING: 'contactChallengeKeyRing',
        OCS_SECRET_REF_PORTAL_DELIVERY_ENCRYPTION_KEY_RING: 'portalDeliveryEncryptionKeyRing',
      }[name];
      return { versionId: 'synthetic-v1', value: values[key] };
    },
  };

  try {
    await assert.rejects(prepareProductionRuntime({
      env: validEnvironment(),
      ...tenantManifestDependencies(),
      secretProvider: provider,
      PoolClass: fixturePoolClass({ closeState, databaseResourceId: 'db:synthetic-other-agency' }),
      privateStorageAdapter: {
        kind: 'synthetic-private-object-store',
        resourceId: 'objects:synthetic-a',
        async write() { storageCalls.push('write'); },
        async read() { storageCalls.push('read'); return Buffer.alloc(0); },
        async remove() { storageCalls.push('remove'); },
      },
      resolvePortalIdentity: async () => null,
      resolveMitigationIdentity: async () => null,
    }), /Production database pool could not be safely configured or verified/);
    assert.equal(closeState.closed, true, 'the pool is closed when its database marker does not match the signed agency binding');
    assert.ok(closeState.queryCount > 0, 'the synthetic pool completed its login and schema preflights before checking agency binding');
    assert.equal(secretCalls.length, 6, 'only the expected synthetic secret references were resolved after manifest verification');
    assert.deepEqual(storageCalls, [], 'private storage operations are not invoked during runtime preparation');
  } finally {
    if (previousRuntime === undefined) delete process.env.OCS_RUNTIME;
    else process.env.OCS_RUNTIME = previousRuntime;
  }
});

