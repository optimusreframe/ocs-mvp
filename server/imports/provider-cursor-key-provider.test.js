import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { decryptProviderCursor, encryptProviderCursor } from './provider-cursor-envelope.js';
import { loadProductionProviderCursorKeyRing, loadTenantProviderCursorKeyRing } from './provider-cursor-key-provider.js';

const reference = 'vault/ocs/provider-cursors/key-ring/current';
const serializedRing = (activeKeyId, entries) => Buffer.from(JSON.stringify({
  activeKeyId,
  keys: Object.fromEntries(entries.map(([id, key]) => [id, key.toString('base64url')])),
}));

test('provider worker resolves cursor keys from an injected production secret provider and scrubs secret bytes', async () => {
  const previousKey = randomBytes(32);
  const activeKey = randomBytes(32);
  const value = serializedRing('cursor-v2', [['cursor-v1', previousKey], ['cursor-v2', activeKey]]);
  let requests = [];
  const loaded = await loadProductionProviderCursorKeyRing({
    provider: { kind: 'secret-manager-adapter', async readSecret(request) { requests.push(request); return { value, versionId: 'cursor-ring-rotation-02' }; } },
    secretReference: reference,
    runtime: 'production',
    requiredKeyIds: [],
  });
  assert.deepEqual(requests.map(({ reference: ref, purpose }) => ({ reference: ref, purpose })), [
    { reference, purpose: 'provider-cursor-aes-256-gcm-key-ring' },
  ]);
  assert.equal(requests[0].signal instanceof AbortSignal, true);
  assert.equal(loaded.versionId, 'cursor-ring-rotation-02');
  assert.equal(value.every((byte) => byte === 0), true, 'provider response bytes are zeroed after parsing');
  const envelope = encryptProviderCursor('synthetic-provider-page-token', {
    agencyId: '84a2b1d5-68bb-4a63-a2b7-61ffbe987001', source: 'Google Sheets', keyRing: loaded.keyRing,
  });
  assert.equal(decryptProviderCursor(envelope, {
    agencyId: '84a2b1d5-68bb-4a63-a2b7-61ffbe987001', source: 'Google Sheets', keyRing: loaded.keyRing,
  }), 'synthetic-provider-page-token');
});

test('provider cursor key loading rejects local runtimes, local providers, bad references and timeout bounds before reading', async () => {
  let reads = 0;
  const provider = { kind: 'secret-manager-adapter', async readSecret() { reads += 1; } };
  for (const options of [
    { runtime: 'local-development' },
    { provider: { ...provider, kind: 'local-file' } },
    { secretReference: 'vault/../other' },
    { secretReference: 'vault/ocs/' },
    { readTimeoutMs: 9 },
    { readTimeoutMs: 30_001 },
    { requiredKeyIds: undefined },
    { requiredKeyIds: ['bad key'] },
    { requiredKeyIds: ['cursor-v1', 'cursor-v1'] },
    { requiredKeyIds: Array.from({ length: 9 }, (_, index) => `cursor-${index}`) },
  ]) {
    await assert.rejects(loadProductionProviderCursorKeyRing({ provider, secretReference: reference, runtime: 'production', requiredKeyIds: [], ...options }), /provider contract is invalid or unavailable/);
  }
  assert.equal(reads, 0);
});

test('provider cursor key loading retains every in-use key and wipes a ring that would strand checkpoints', async () => {
  const oldKey = randomBytes(32);
  const activeKey = randomBytes(32);
  const value = serializedRing('cursor-v2', [['cursor-v1', oldKey], ['cursor-v2', activeKey]]);
  const loaded = await loadProductionProviderCursorKeyRing({
    provider: { kind: 'secret-manager-adapter', async readSecret() { return { value, versionId: 'ring-v2' }; } },
    secretReference: reference,
    runtime: 'production',
    requiredKeyIds: ['cursor-v1', 'cursor-v2'],
  });
  assert.equal(loaded.keyRing.keys.has('cursor-v1'), true);
  assert.equal(value.every((byte) => byte === 0), true);

  const incomplete = serializedRing('cursor-v2', [['cursor-v2', activeKey]]);
  await assert.rejects(loadProductionProviderCursorKeyRing({
    provider: { kind: 'secret-manager-adapter', async readSecret() { return { value: incomplete, versionId: 'ring-v3' }; } },
    secretReference: reference,
    runtime: 'production',
    requiredKeyIds: ['cursor-v1', 'cursor-v2'],
  }), /provider contract is invalid or unavailable/);
  assert.equal(incomplete.every((byte) => byte === 0), true, 'incomplete ring response bytes are wiped');
});

test('provider cursor key loading fails closed on provider errors, malformed keyrings and oversized responses', async () => {
  const marker = 'never-echo-provider-cursor-key-material';
  const responses = [
    async () => { throw new Error(marker); },
    async () => ({ value: Buffer.from(JSON.stringify({ activeKeyId: 'missing-key', keys: {} })), versionId: 'v1' }),
    async () => ({ value: Buffer.alloc(4097), versionId: 'v1' }),
    async () => ({ value: Buffer.from([0xff]), versionId: 'v1' }),
    async () => ({ value: Buffer.from('{}'), versionId: 'invalid version' }),
  ];
  for (const readSecret of responses) {
    await assert.rejects(loadProductionProviderCursorKeyRing({
      provider: { kind: 'secret-manager-adapter', readSecret }, secretReference: reference, runtime: 'production',
      requiredKeyIds: [],
    }), (error) => {
      assert.match(error.message, /provider contract is invalid or unavailable/);
      assert.doesNotMatch(error.message, new RegExp(marker));
      return true;
    });
  }
});

test('provider cursor key provider aborts timed out reads and wipes a late secret response', async () => {
  let resolveRead;
  let observedSignal;
  const pendingRead = new Promise((resolve) => { resolveRead = resolve; });
  const loading = loadProductionProviderCursorKeyRing({
    provider: { kind: 'secret-manager-adapter', readSecret(request) { observedSignal = request.signal; return pendingRead; } },
    secretReference: reference,
    runtime: 'production',
    readTimeoutMs: 10,
    requiredKeyIds: [],
  });
  await assert.rejects(loading, /provider contract is invalid or unavailable/);
  assert.equal(observedSignal.aborted, true);
  const lateValue = serializedRing('cursor-v1', [['cursor-v1', randomBytes(32)]]);
  resolveRead({ value: lateValue, versionId: 'late-secret' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(lateValue.every((byte) => byte === 0), true, 'late secret bytes are wiped after timeout');
});

test('tenant key preflight reads the RLS-scoped inventory before asking the secret provider', async () => {
  const value = serializedRing('cursor-v2', [['cursor-v1', randomBytes(32)], ['cursor-v2', randomBytes(32)]]);
  const events = [];
  const loaded = await loadTenantProviderCursorKeyRing({
    database: { async query(sql, parameters) {
      events.push('inventory');
      assert.match(sql, /WHERE agency_id=\$1/);
      assert.deepEqual(parameters, ['84a2b1d5-68bb-4a63-a2b7-61ffbe987001']);
      return { rows: [{ keyId: 'cursor-v1' }, { keyId: 'cursor-v2' }] };
    } },
    agencyId: '84a2b1d5-68bb-4a63-a2b7-61ffbe987001',
    provider: { kind: 'secret-manager-adapter', async readSecret() {
      events.push('secret');
      return { value, versionId: 'ring-v2' };
    } },
    secretReference: reference,
    runtime: 'production',
  });
  assert.deepEqual(events, ['inventory', 'secret']);
  assert.deepEqual(loaded.requiredKeyIds, ['cursor-v1', 'cursor-v2']);
  assert.equal(loaded.keyRing.keys.has('cursor-v1'), true);
  assert.equal(value.every((byte) => byte === 0), true);

  let reads = 0;
  await assert.rejects(loadTenantProviderCursorKeyRing({
    database: { async query() { return { rows: [] }; } }, agencyId: 'bad-scope',
    provider: { kind: 'secret-manager-adapter', async readSecret() { reads += 1; } },
    secretReference: reference, runtime: 'production',
  }), /scope is invalid/);
  assert.equal(reads, 0, 'invalid tenant scope prevents secret access');
});
