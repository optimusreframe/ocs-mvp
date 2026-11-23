import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { assertProductionSecretBundleTransition, destroyProductionSecretBundle, loadProductionSecretBundle } from '../production-secret-bundle.js';
import { verifyProductionApplicationDatabaseLogin } from '../production-database-login.js';

const refs = Object.freeze({
  databasePassword: 'vault/ocs/database/password/current',
  oidcCookieKeyRing: 'vault/ocs/oidc/cookie-key-ring/current',
  rateLimitHmacKeyRing: 'vault/ocs/rate-limit/hmac-ring/current',
  cursorSigningKeyRing: 'vault/ocs/cursor/ring/current',
  contactChallengeKeyRing: 'vault/ocs/contact/ring/current',
  portalDeliveryEncryptionKeyRing: 'vault/ocs/portal-delivery/encryption-ring/current',
});
const bytes = () => randomBytes(32);
const loadBundle = (options) => loadProductionSecretBundle({ databaseLoginRole: 'ocs_app', ...options });
function secretValues() {
  return {
    databasePassword: Buffer.from('synthetic-db-password'),
    oidcCookieKeyRing: Buffer.from(JSON.stringify({ activeKeyId: 'v2', keys: { v1: bytes().toString('base64url'), v2: bytes().toString('base64url') } })),
    rateLimitHmacKeyRing: Buffer.from(JSON.stringify({ activeKeyId: 'v2', keys: { legacy: bytes().toString('base64url'), v2: bytes().toString('base64url') } })),
    cursorSigningKeyRing: Buffer.from(JSON.stringify({ activeKeyId: 'v2', keys: { v1: bytes().toString('base64url'), v2: bytes().toString('base64url') } })),
    contactChallengeKeyRing: Buffer.from(JSON.stringify({ activeKeyId: 'v2', keys: { v1: bytes().toString('base64url'), v2: bytes().toString('base64url') } })),
    portalDeliveryEncryptionKeyRing: Buffer.from(JSON.stringify({ activeKeyId: 'v2', keys: { v1: bytes().toString('base64url'), v2: bytes().toString('base64url') } })),
  };
}

test('production secret bundle resolves distinct versioned references through an injected adapter', async () => {
  const values = secretValues();
  const calls = [];
  const provider = {
    kind: 'secret-manager-adapter',
    async readSecret(request) {
      assert.equal(request.signal instanceof AbortSignal, true, 'provider reads receive a cancellation signal');
      calls.push(request);
      const name = Object.keys(refs).find((key) => refs[key] === request.reference);
      return { versionId: 'version-2026-10', value: values[name] };
    },
  };

  const bundle = await loadBundle({ provider, secretReferences: refs, runtime: 'production' });
  assert.equal(calls.length, 6);
  assert.deepEqual(calls.map(({ purpose }) => purpose).sort(), [
    'contact-challenge-hmac-key-ring', 'cursor-signing-key-ring', 'oidc-cookie-key-ring',
    'portal-delivery-aes-256-gcm-key-ring', 'postgres-application-password', 'shared-rate-limit-hmac-key-ring',
  ]);
  assert.equal(bundle.databasePassword.toString(), 'synthetic-db-password');
  assert.equal(bundle.oidcCookieKeyRing.activeKeyId, 'v2');
  assert.equal(bundle.rateLimitHmacKeyRing.activeKeyId, 'v2');
  assert.equal(bundle.cursorSigningKeyRing.activeKeyId, 'v2');
  assert.equal(bundle.contactChallengeKeyRing.activeKeyId, 'v2');
  assert.equal(bundle.portalDeliveryEncryptionKeyRing.activeKeyId, 'v2');
  assert.deepEqual(new Set(Object.values(bundle.versions)), new Set(['version-2026-10']));
  const originalActive = Buffer.from(bundle.oidcCookieKeyRing.keys.get('v2'));
  values.oidcCookieKeyRing.fill(0);
  assert.deepEqual(bundle.oidcCookieKeyRing.keys.get('v2'), originalActive, 'resolved key bytes are copied out of provider memory');
});

test('destroying a production secret bundle zeroes password and signing-key bytes idempotently', async () => {
  const values = secretValues();
  const provider = {
    kind: 'secret-manager-adapter',
    async readSecret({ reference }) {
      const name = Object.keys(refs).find((key) => refs[key] === reference);
      return { versionId: `${name}-v1`, value: values[name] };
    },
  };
  const bundle = await loadBundle({ provider, secretReferences: refs, runtime: 'production' });
  const secretBuffers = [
    bundle.databasePassword,
    ...bundle.oidcCookieKeyRing.keys.values(),
    ...bundle.rateLimitHmacKeyRing.keys.values(),
    ...Object.values(bundle.cursorSigningKeyRing.keys),
    ...bundle.contactChallengeKeyRing.keys.values(),
    ...bundle.portalDeliveryEncryptionKeyRing.keys.values(),
  ];
  assert.ok(secretBuffers.some((buffer) => buffer.some((byte) => byte !== 0)));
  destroyProductionSecretBundle(bundle);
  assert.ok(secretBuffers.every((buffer) => buffer.every((byte) => byte === 0)));
  assert.doesNotThrow(() => destroyProductionSecretBundle(bundle), 'runtime cleanup is idempotent');
});

test('production secret bundle aborts and fails closed when a provider read exceeds its deadline', async () => {
  let signal;
  let resolveLateRead;
  const lateSecret = Buffer.from('synthetic-late-provider-secret');
  await assert.rejects(loadBundle({
    provider: {
      kind: 'secret-manager-adapter',
      readSecret({ signal: requestSignal }) {
        signal = requestSignal;
        return new Promise((resolve) => { resolveLateRead = resolve; });
      },
    },
    secretReferences: refs,
    runtime: 'production',
    readTimeoutMs: 10,
  }), (error) => {
    assert.equal(error.message, 'Production secret provider contract is invalid or unavailable.');
    assert.doesNotMatch(error.message, /vault\/ocs|synthetic-db-password/);
    return true;
  });
  assert.equal(signal.aborted, true, 'the provider receives cancellation when its read times out');
  resolveLateRead({ versionId: 'late-v1', value: lateSecret });
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(lateSecret.every((byte) => byte === 0), 'a secret returned after timeout is cleared when the provider eventually resolves');
});

test('production secret bundle rejects local providers, wrong runtime, duplicate references, and malformed values', async () => {
  let calls = 0;
  const validProvider = { kind: 'secret-manager-adapter', async readSecret() { calls += 1; return { versionId: 'v1', value: Buffer.alloc(32, 1) }; } };
  for (const options of [
    { runtime: 'local-development' },
    { databaseLoginRole: 'ocs_admin' },
    { provider: { ...validProvider, kind: 'local-environment' } },
    { secretReferences: { ...refs, contactChallengeKeyRing: refs.oidcCookieKeyRing } },
    { secretReferences: { ...refs, portalDeliveryEncryptionKeyRing: refs.oidcCookieKeyRing } },
    { secretReferences: { ...refs, oidcCookieKeyRing: 'vault/../escape' } },
  ]) {
    await assert.rejects(loadBundle({ provider: validProvider, secretReferences: refs, runtime: 'production', ...options }), /contract is invalid or unavailable/);
  }
  assert.equal(calls, 0, 'invalid provider setup fails before reading secrets');

  await assert.rejects(loadBundle({
    provider: { kind: 'secret-manager-adapter', async readSecret() { throw new Error('secret-value-must-not-appear'); } },
    secretReferences: refs,
    runtime: 'production',
  }), (error) => {
    assert.match(error.message, /contract is invalid or unavailable/);
    assert.doesNotMatch(error.message, /secret-value-must-not-appear/);
    return true;
  });
});

test('production secret bundle rejects invalid key sizes, bad encodings, and unbounded key rings', async () => {
  const cases = [
    ['malformed oidc key ring', (values) => { values.oidcCookieKeyRing = Buffer.from('{'); }],
    ['malformed rate-limit key ring', (values) => { values.rateLimitHmacKeyRing = Buffer.from('{'); }],
    ['malformed cursor ring', (values) => { values.cursorSigningKeyRing = Buffer.from('{'); }],
    ['malformed portal delivery key ring', (values) => { values.portalDeliveryEncryptionKeyRing = Buffer.from('{'); }],
    ['excess portal delivery key versions', (values) => { values.portalDeliveryEncryptionKeyRing = Buffer.from(JSON.stringify({ activeKeyId: 'v8', keys: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`v${i}`, bytes().toString('base64url')])) })); }],
    ['excess cursor versions', (values) => { values.cursorSigningKeyRing = Buffer.from(JSON.stringify({ activeKeyId: 'v8', keys: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`v${i}`, bytes().toString('base64url')])) })); }],
    ['nul database password', (values) => { values.databasePassword = Buffer.from('bad\u0000value'); }],
  ];
  for (const [name, mutate] of cases) {
    const values = secretValues();
    mutate(values);
    const provider = {
      kind: 'secret-manager-adapter',
      async readSecret({ reference }) {
        const key = Object.keys(refs).find((candidate) => refs[candidate] === reference);
        return { versionId: 'v1', value: values[key] };
      },
    };
    await assert.rejects(loadBundle({ provider, secretReferences: refs, runtime: 'production' }), /contract is invalid or unavailable/, name);
  }
});

test('production keyring rotation supports stage, promote, and rollback while retaining every prior key', () => {
  const stableScalars = {
    databasePassword: Buffer.from('synthetic-db-password'),
  };
  const oidcV1 = bytes();
  const cursorV1 = bytes();
  const contactV1 = bytes();
  const oidcV2 = bytes();
  const rateV1 = bytes();
  const rateV2 = bytes();
  const cursorV2 = bytes();
  const contactV2 = bytes();
  const deliveryV1 = bytes();
  const deliveryV2 = bytes();
  const makeBundle = ({ oidc, rate, cursor, contact, delivery, version }) => ({
    ...stableScalars,
    oidcCookieKeyRing: { activeKeyId: oidc.active, keys: new Map(oidc.keys) },
    rateLimitHmacKeyRing: { activeKeyId: rate.active, keys: new Map(rate.keys) },
    cursorSigningKeyRing: { activeKeyId: cursor.active, keys: cursor.keys },
    contactChallengeKeyRing: { activeKeyId: contact.active, keys: new Map(contact.keys) },
    portalDeliveryEncryptionKeyRing: { activeKeyId: delivery.active, keys: new Map(delivery.keys) },
    versions: {
      databasePassword: 'db-v1', oidcCookieKeyRing: `oidc-${version}`, rateLimitHmacKeyRing: `rate-${version}`,
      cursorSigningKeyRing: `cursor-${version}`, contactChallengeKeyRing: `contact-${version}`, portalDeliveryEncryptionKeyRing: `delivery-${version}`,
    },
  });
  const v1 = makeBundle({ oidc: { active: 'v1', keys: [['v1', oidcV1]] }, rate: { active: 'legacy', keys: [['legacy', rateV1]] }, cursor: { active: 'v1', keys: { v1: cursorV1 } }, contact: { active: 'v1', keys: [['v1', contactV1]] }, delivery: { active: 'v1', keys: [['v1', deliveryV1]] }, version: 'v1' });
  assert.deepEqual(assertProductionSecretBundleTransition(null, v1), { status: 'initial' });

  const staged = makeBundle({ oidc: { active: 'v1', keys: [['v1', oidcV1], ['v2', oidcV2]] }, rate: { active: 'legacy', keys: [['legacy', rateV1], ['v2', rateV2]] }, cursor: { active: 'v1', keys: { v1: cursorV1, v2: cursorV2 } }, contact: { active: 'v1', keys: [['v1', contactV1], ['v2', contactV2]] }, delivery: { active: 'v1', keys: [['v1', deliveryV1], ['v2', deliveryV2]] }, version: 'stage' });
  assert.deepEqual(assertProductionSecretBundleTransition(v1, staged), { status: 'compatible', changedRingVersions: ['oidcCookieKeyRing', 'rateLimitHmacKeyRing', 'cursorSigningKeyRing', 'contactChallengeKeyRing', 'portalDeliveryEncryptionKeyRing'] });

  const promoted = makeBundle({ oidc: { active: 'v2', keys: [['v1', oidcV1], ['v2', oidcV2]] }, rate: { active: 'v2', keys: [['legacy', rateV1], ['v2', rateV2]] }, cursor: { active: 'v2', keys: { v1: cursorV1, v2: cursorV2 } }, contact: { active: 'v2', keys: [['v1', contactV1], ['v2', contactV2]] }, delivery: { active: 'v2', keys: [['v1', deliveryV1], ['v2', deliveryV2]] }, version: 'promote' });
  assert.deepEqual(assertProductionSecretBundleTransition(staged, promoted), { status: 'compatible', changedRingVersions: ['oidcCookieKeyRing', 'rateLimitHmacKeyRing', 'cursorSigningKeyRing', 'contactChallengeKeyRing', 'portalDeliveryEncryptionKeyRing'] });

  const rolledBack = makeBundle({ oidc: { active: 'v1', keys: [['v1', oidcV1], ['v2', oidcV2]] }, rate: { active: 'legacy', keys: [['legacy', rateV1], ['v2', rateV2]] }, cursor: { active: 'v1', keys: { v1: cursorV1, v2: cursorV2 } }, contact: { active: 'v1', keys: [['v1', contactV1], ['v2', contactV2]] }, delivery: { active: 'v1', keys: [['v1', deliveryV1], ['v2', deliveryV2]] }, version: 'rollback' });
  assert.equal(assertProductionSecretBundleTransition(promoted, rolledBack).status, 'compatible');
  assert.throws(() => assertProductionSecretBundleTransition(rolledBack, v1), /contract is invalid or unavailable/, 'pruning old keys requires a separately reviewed usage/retention gate');


  const overwritten = makeBundle({ oidc: { active: 'v1', keys: [['v1', bytes()], ['v2', oidcV2]] }, rate: { active: 'legacy', keys: [['legacy', bytes()], ['v2', rateV2]] }, cursor: { active: 'v1', keys: { v1: bytes(), v2: cursorV2 } }, contact: { active: 'v1', keys: [['v1', contactV1], ['v2', contactV2]] }, delivery: { active: 'v1', keys: [['v1', deliveryV1], ['v2', deliveryV2]] }, version: 'overwrite' });
  assert.throws(() => assertProductionSecretBundleTransition(v1, overwritten), /contract is invalid or unavailable/, 'key IDs are immutable');
});

test('production database password rotation on the same PostgreSQL role fails closed', () => {
  const baseValues = secretValues();
  const provider = {
    kind: 'secret-manager-adapter',
    async readSecret({ reference }) {
      const name = Object.keys(refs).find((candidate) => refs[candidate] === reference);
      return { versionId: `${name}-v1`, value: baseValues[name] };
    },
  };
  return loadBundle({ provider, secretReferences: refs, runtime: 'production' }).then((first) => {
    const next = {
      ...first,
      databasePassword: Buffer.from('synthetic-db-password-v2'),
      versions: { ...first.versions, databasePassword: 'databasePassword-v2' },
    };
    assert.throws(() => assertProductionSecretBundleTransition(first, next), /contract is invalid or unavailable/);
  });
});

test('database credential rotation needs fresh proofs for both versioned login pools and supports rollback', async () => {
  const values = secretValues();
  const provider = (password, version) => ({
    kind: 'secret-manager-adapter',
    async readSecret({ reference }) {
      const name = Object.keys(refs).find((key) => refs[key] === reference);
      return { versionId: name === 'databasePassword' ? version : `${name}-v1`, value: name === 'databasePassword' ? Buffer.from(password) : values[name] };
    },
  });
  const current = await loadBundle({ provider: provider('synthetic-db-password', 'db-v1'), secretReferences: refs, runtime: 'production' });
  const next = await loadBundle({ provider: provider('synthetic-db-password-v2', 'db-v2'), secretReferences: refs, runtime: 'production', databaseLoginRole: 'ocs_app_v2' });
  assert.throws(() => assertProductionSecretBundleTransition(current, next), /contract is invalid or unavailable/);

  const evidence = (loginRole) => verifyProductionApplicationDatabaseLogin({
    expectedLoginRole: loginRole,
    database: { async query() { return { rows: [{
      login_role: loginRole,
      effective_role: 'ocs_app',
      role_setting: loginRole === 'ocs_app' ? 'none' : 'ocs_app',
      rolcanlogin: true, rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolbypassrls: false,
    }] }; } },
  });
  const currentEvidence = await evidence('ocs_app');
  const nextEvidence = await evidence('ocs_app_v2');
  assert.deepEqual(assertProductionSecretBundleTransition(current, next, {
    previousDatabaseLoginEvidence: currentEvidence,
    nextDatabaseLoginEvidence: nextEvidence,
  }), {
    status: 'compatible',
    databaseLoginStatus: 'both-logins-verified',
    changedRingVersions: [],
  });
  assert.throws(() => assertProductionSecretBundleTransition(current, next, {
    previousDatabaseLoginEvidence: currentEvidence,
    nextDatabaseLoginEvidence: nextEvidence,
  }), /contract is invalid or unavailable/, 'login verification evidence cannot be reused');
  const currentRollbackEvidence = await evidence('ocs_app');
  const nextRollbackEvidence = await evidence('ocs_app_v2');
  assert.equal(assertProductionSecretBundleTransition(next, current, {
    previousDatabaseLoginEvidence: nextRollbackEvidence,
    nextDatabaseLoginEvidence: currentRollbackEvidence,
  }).databaseLoginStatus, 'both-logins-verified', 'a rollback requires both old and new login pools to remain available');
});
