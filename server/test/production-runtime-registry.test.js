import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { parseProductionRuntimeConfig } from '../production-runtime-config.js';
import {
  assertProductionCompositionRegistered,
  createProductionRuntimeRegistry,
  parseProductionCompositionSelection,
  resolveProductionRuntime,
} from '../production-runtime-registry.js';

const validEnvironment = (compositionId = 'synthetic-test') => ({
  OCS_RUNTIME: 'production',
  OCS_AGENCY_ID: '11111111-1111-4111-8111-111111111111',
  OCS_RUNTIME_ID: '31111111-1111-4111-8111-111111111111',
  OCS_DEPLOYMENT_GENERATION: '1',
  OCS_AGENCY_API_RUNTIME_LEASE_TTL_MS: '30000',
  OCS_AGENCY_API_RUNTIME_LEASE_HEARTBEAT_MS: '5000',
  OCS_RELEASE_ID: 'ocs-2026.11.04+test',
  OCS_RUNTIME_COMPOSITION_ID: compositionId,
  DATABASE_URL: 'postgres://ocs_app@db.example.invalid/ocs?sslmode=verify-full',
  OCS_PUBLIC_ORIGIN: 'https://ocs.example.invalid',
  OCS_OIDC_ISSUER: 'https://identity.example.invalid',
  OCS_OIDC_CLIENT_ID: 'synthetic-client',
  OCS_OIDC_AUTHORIZATION_ENDPOINT: 'https://identity.example.invalid/authorize',
  OCS_OIDC_TOKEN_ENDPOINT: 'https://identity.example.invalid/token',
  OCS_OIDC_JWKS_URI: 'https://identity.example.invalid/keys',
  OCS_OIDC_REDIRECT_URI: 'https://ocs.example.invalid/v1/auth/oidc/callback',
  OCS_OIDC_REQUIRED_ACR: 'synthetic-mfa',
  OCS_OIDC_REQUIRED_AMR: 'pwd,mfa',
  OCS_SECRET_REF_DATABASE_PASSWORD: 'vault/ocs/db',
  OCS_SECRET_REF_OIDC_COOKIE_KEY_RING: 'vault/ocs/oidc',
  OCS_SECRET_REF_RATE_LIMIT_HMAC_KEY_RING: 'vault/ocs/rate',
  OCS_SECRET_REF_CURSOR_SIGNING_KEY_RING: 'vault/ocs/cursor',
  OCS_SECRET_REF_CONTACT_CHALLENGE_KEY_RING: 'vault/ocs/contact',
  OCS_SECRET_REF_PORTAL_DELIVERY_ENCRYPTION_KEY_RING: 'vault/ocs/portal-delivery/encryption',
  OCS_DOCUMENT_ROOT: '/tmp/ocs-synthetic-production-documents',
});

const preparedSyntheticRuntime = (config, overrides = {}) => ({
  app: { async listen() {} },
  config,
  runtimeLease: {
    leaseId: '41111111-1111-4111-8111-111111111111',
    deploymentId: '51111111-1111-4111-8111-111111111111',
    workerKind: 'agency-api',
    agencyId: config.agencyId,
    workerRuntimeId: config.runtimeId,
    deploymentGeneration: config.deploymentGeneration,
    generation: 1,
    leaseDurationMs: config.apiRuntimeLeasePolicy.ttlMs,
    ...(overrides.runtimeLease ?? {}),
  },
  runtimeLeaseProvider: { async assertCurrent() { return true; }, async renew(lease) { return lease; } },
  runtimeLeaseHeartbeatIntervalMs: config.apiRuntimeLeasePolicy.heartbeatMs,
  runtimeLeaseInitialRemainingMs: config.apiRuntimeLeasePolicy.ttlMs - 1000,
  advanceRuntimeLease() {},
  async close() {},
  ...overrides,
});

test('production composition selection accepts only a safe selector and ignores provider values', () => {
  const selection = parseProductionCompositionSelection(validEnvironment());
  assert.deepEqual(selection, { runtime: 'production', compositionId: 'synthetic-test' });
  assert.equal(Object.hasOwn(selection, 'DATABASE_URL'), false);
  assert.equal(Object.hasOwn(selection, 'secretReferences'), false);
  for (const value of ['../provider', '/provider', 'provider.js', 'provider?x', '']) {
    assert.throws(() => parseProductionCompositionSelection(validEnvironment(value)), /composition is invalid/);
  }
  assert.throws(() => parseProductionCompositionSelection({ ...validEnvironment(), OCS_RUNTIME: 'local-development' }), /composition is invalid/);
});

test('registry accepts statically supplied factories and preflight never invokes them', () => {
  let invoked = 0;
  const registry = createProductionRuntimeRegistry({ 'synthetic-test': async () => { invoked += 1; } });
  const selection = parseProductionCompositionSelection(validEnvironment());
  assert.equal(assertProductionCompositionRegistered({ selection, registry }), selection);
  assert.equal(invoked, 0);
  assert.throws(() => assertProductionCompositionRegistered({ selection, registry: createProductionRuntimeRegistry({}) }), /composition is invalid/);
  assert.throws(() => createProductionRuntimeRegistry({ '../provider': () => {} }), /composition is invalid/);
});

test('runtime resolution invokes only the selected static factory and requires a prepared production server', async () => {
  const selection = parseProductionCompositionSelection(validEnvironment());
  let invoked = 0;
  const config = parseProductionRuntimeConfig(validEnvironment());
  const prepared = Object.freeze(preparedSyntheticRuntime(config));
  const registry = createProductionRuntimeRegistry({
    'synthetic-test': async ({ runtime, compositionId, config: receivedConfig }) => {
      invoked += 1;
      assert.deepEqual({ runtime, compositionId, receivedConfig }, { runtime: 'production', compositionId: 'synthetic-test', receivedConfig: config });
      return prepared;
    },
  });
  assert.equal(await resolveProductionRuntime({ selection, config, registry }), prepared);
  assert.equal(invoked, 1);

  let closed = false;
  const incomplete = createProductionRuntimeRegistry({ 'synthetic-test': async () => ({ async close() { closed = true; } }) });
  await assert.rejects(resolveProductionRuntime({ selection, config, registry: incomplete }), /composition is invalid/);
  assert.equal(closed, true, 'a partially prepared adapter composition is closed before the sanitized failure escapes');
  await assert.rejects(resolveProductionRuntime({ selection, config: { runtime: 'production' }, registry }), /Production runtime configuration is invalid/);
});

test('production runtime composition preparation is bounded and closes a late prepared runtime', async () => {
  const selection = parseProductionCompositionSelection(validEnvironment());
  const config = parseProductionRuntimeConfig(validEnvironment());
  const timeouts = [];
  const lifecycle = [];
  let finishPreparation;
  const registry = createProductionRuntimeRegistry({
    'synthetic-test': () => new Promise((resolve) => { finishPreparation = resolve; }),
  });

  await assert.rejects(resolveProductionRuntime({
    selection, config, registry, startupTimeoutMs: 15, cleanupTimeoutMs: 100,
    onStartupTimeout: (phase) => timeouts.push(phase),
  }), /composition is invalid or unavailable/);
  assert.deepEqual(timeouts, ['composition-startup']);

  finishPreparation({ async close() { lifecycle.push('close'); } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(lifecycle, ['close']);
});

test('production runtime resolution requires a live agency-bound lease contract before serving', async () => {
  const selection = parseProductionCompositionSelection(validEnvironment());
  const config = parseProductionRuntimeConfig(validEnvironment());
  for (const [name, overrides] of [
    ['missing lease', { runtimeLease: null }],
    ['different prepared configuration', { config: Object.freeze({ ...config, releaseId: 'other-synthetic-release' }) }],
    ['foreign agency lease', { runtimeLease: { agencyId: '21111111-1111-4111-8111-111111111111' } }],
    ['foreign runtime lease', { runtimeLease: { workerRuntimeId: '21111111-1111-4111-8111-111111111111' } }],
    ['wrong deployment generation', { runtimeLease: { deploymentGeneration: config.deploymentGeneration + 1 } }],
    ['missing renewal provider', { runtimeLeaseProvider: null }],
    ['missing lease advancement hook', { advanceRuntimeLease: undefined }],
    ['heartbeat outside approved policy', { runtimeLeaseHeartbeatIntervalMs: config.apiRuntimeLeasePolicy.heartbeatMs + 1 }],
  ]) {
    let closed = false;
    const registry = createProductionRuntimeRegistry({
      'synthetic-test': async () => ({
        ...preparedSyntheticRuntime(config, overrides),
        async close() { closed = true; },
      }),
    });
    await assert.rejects(resolveProductionRuntime({ selection, config, registry }), /Production runtime composition is invalid/,
      `${name} must be rejected before the API can listen`);
    assert.equal(closed, true, `${name} closes partially prepared resources`);
  }
});

test('production composition preflight distinguishes an unregistered runtime selector without echoing it', () => {
  const result = spawnSync(process.execPath, [new URL('../production-runtime-composition-preflight.js', import.meta.url).pathname], {
    encoding: 'utf8',
    env: { ...process.env, ...validEnvironment() },
    timeout: 5000,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no reviewed static composition is registered/);
  assert.match(result.stderr, /OCS_RUNTIME_COMPOSITION_ID/);
  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /vault\/ocs|db\.example\.invalid|identity\.example\.invalid/);
  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /synthetic-test/);
  assert.doesNotMatch(result.stdout, /passed|connected|listening/);
});

test('production composition preflight distinguishes missing and malformed selectors from absent registration',()=>{
  const command=new URL('../production-runtime-composition-preflight.js',import.meta.url).pathname;
  const missingEnvironment=validEnvironment();delete missingEnvironment.OCS_RUNTIME_COMPOSITION_ID;
  const missing=spawnSync(process.execPath,[command],{encoding:'utf8',env:{...process.env,...missingEnvironment},timeout:5000});
  assert.equal(missing.status,1);
  assert.match(missing.stderr,/selector missing or invalid/);
  assert.match(missing.stderr,/OCS_RUNTIME_COMPOSITION_ID/);
  assert.doesNotMatch(missing.stdout+missing.stderr,/synthetic-client|db\.example\.invalid|vault\/ocs/);

  const malformedValue='../private-synthetic-composition';
  const malformed=spawnSync(process.execPath,[command],{encoding:'utf8',env:{...process.env,...validEnvironment(malformedValue)},timeout:5000});
  assert.equal(malformed.status,1);
  assert.match(malformed.stderr,/selector missing or invalid/);
  assert.doesNotMatch(malformed.stdout+malformed.stderr,/private-synthetic-composition|synthetic-client|db\.example\.invalid|vault\/ocs/);
});

test('production server entrypoint rejects the empty registry before infrastructure access', () => {
  const result = spawnSync(process.execPath, [new URL('../production-server.js', import.meta.url).pathname], {
    encoding: 'utf8',
    env: { ...process.env, ...validEnvironment() },
    timeout: 5000,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /OCS production API did not start/);
  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /db\.example\.invalid|identity\.example\.invalid|vault\/ocs/);
  assert.doesNotMatch(result.stdout, /listening/);
});

