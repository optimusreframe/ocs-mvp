import assert from 'node:assert/strict';
import test from 'node:test';
import { createTenantPortalProviderCredentialLoader } from './tenant-portal-provider-credential-loader.js';

const agencyA = '11111111-1111-4111-8111-111111111111';
const agencyB = '22222222-2222-4222-8222-222222222222';

function gmailMetadata(agencyId = agencyA) {
  return {
    agencyId,
    provider: 'gmail',
    status: 'active',
    credentialVersion: 'credential-v4',
    clientId: 'synthetic-client-id.apps.example.invalid',
    fromAddress: 'claims@example.invalid',
    secretReferences: {
      clientSecret: { reference: `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-client-secret`, versionId: 'secret-v2' },
      refreshToken: { reference: `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-refresh-token`, versionId: 'secret-v9' },
    },
  };
}

function vonageMetadata(agencyId = agencyA) {
  return {
    agencyId,
    provider: 'vonage',
    status: 'active',
    credentialVersion: 'credential-v2',
    applicationId: '33333333-3333-4333-8333-333333333333',
    senderId: 'OCS-DEMO',
    secretReferences: {
      privateKey: { reference: `ocs/tenants/${agencyId}/portal-delivery/vonage/vonage-application-private-key`, versionId: 'private-v3' },
    },
  };
}

test('Gmail secret reads are bound to tenant, purpose and pinned versions and are wiped on clear', async () => {
  const metadata = gmailMetadata();
  const calls = [];
  const buffers = [];
  const loader = createTenantPortalProviderCredentialLoader({
    referenceRepository: { resolveActivePortalProviderCredential: async (query) => {
      assert.deepEqual(query, { agencyId: agencyA, provider: 'gmail' });
      return metadata;
    } },
    secretProvider: { readSecret: async (request) => {
      calls.push(request);
      const value = Buffer.from(request.purpose.endsWith('client-secret') ? 'synthetic-client-secret' : 'synthetic-refresh-token-value');
      buffers.push(value);
      const versionId = request.purpose.endsWith('client-secret') ? 'secret-v2' : 'secret-v9';
      return { value, versionId };
    } },
  });
  const credential = await loader.load({ agencyId: agencyA, provider: 'gmail' });
  assert.equal(credential.credentialVersion, 'credential-v4');
  assert.deepEqual(credential.publicConfig, { clientId: metadata.clientId, fromAddress: metadata.fromAddress });
  assert.equal(credential.secrets.clientSecret.toString('utf8'), 'synthetic-client-secret');
  assert.equal(credential.secrets.refreshToken.toString('utf8'), 'synthetic-refresh-token-value');
  assert.deepEqual(calls.map(({ purpose, agencyId, provider }) => ({ purpose, agencyId, provider })), [
    { purpose: 'portal-gmail-oauth-client-secret', agencyId: agencyA, provider: 'gmail' },
    { purpose: 'portal-gmail-oauth-refresh-token', agencyId: agencyA, provider: 'gmail' },
  ]);
  assert.ok(buffers.every((buffer) => buffer.every((byte) => byte === 0)), 'secret adapter-owned buffers are wiped after copy');
  credential.clear();
  credential.clear();
  assert.ok(Object.values(credential.secrets).every((buffer) => buffer.every((byte) => byte === 0)));
});

test('tenant or logical reference mismatch blocks before secret resolution', async () => {
  for (const metadata of [gmailMetadata(agencyB), { ...gmailMetadata(), secretReferences: {
    ...gmailMetadata().secretReferences,
    refreshToken: { reference: `ocs/tenants/${agencyB}/portal-delivery/gmail/gmail-refresh-token`, versionId: 'secret-v9' },
  } }]) {
    let secretReads = 0;
    const loader = createTenantPortalProviderCredentialLoader({
      referenceRepository: { resolveActivePortalProviderCredential: async () => metadata },
      secretProvider: { readSecret: async () => { secretReads += 1; return {}; } },
    });
    await assert.rejects(loader.load({ agencyId: agencyA, provider: 'gmail' }), /credentials are unavailable/);
    assert.equal(secretReads, 0);
  }
});

test('secret version drift or malformed bytes are wiped and never returned', async () => {
  const metadata = gmailMetadata();
  const seen = [];
  const loader = createTenantPortalProviderCredentialLoader({
    referenceRepository: { resolveActivePortalProviderCredential: async () => metadata },
    secretProvider: { readSecret: async ({ purpose }) => {
      const value = Buffer.from(purpose.endsWith('client-secret') ? 'synthetic-client-secret' : 'synthetic-refresh-token-value');
      seen.push(value);
      return { value, versionId: purpose.endsWith('client-secret') ? 'secret-v2' : 'unexpected-version' };
    } },
  });
  await assert.rejects(loader.load({ agencyId: agencyA, provider: 'gmail' }), /credentials are unavailable/);
  assert.ok(seen.every((buffer) => buffer.every((byte) => byte === 0)));
});

test('partial secret resolution wipes previously copied material when a later read fails', async () => {
  const metadata = gmailMetadata();
  let source;
  const loader = createTenantPortalProviderCredentialLoader({
    referenceRepository: { resolveActivePortalProviderCredential: async () => metadata },
    secretProvider: { readSecret: async ({ purpose }) => {
      if (purpose.endsWith('refresh-token')) throw new Error('private vault detail');
      source = Buffer.from('synthetic-client-secret');
      return { value: source, versionId: 'secret-v2' };
    } },
  });
  await assert.rejects(loader.load({ agencyId: agencyA, provider: 'gmail' }), (error) => error.message === 'Tenant portal provider credentials are unavailable.'
    && !error.message.includes('private vault detail'));
  assert.ok(source.every((byte) => byte === 0));
});

test('timed-out secret reads fence and wipe a late provider result', async () => {
  let lateValue;
  const metadata = gmailMetadata();
  const loader = createTenantPortalProviderCredentialLoader({
    timeoutMs: 10,
    referenceRepository: { resolveActivePortalProviderCredential: async () => metadata },
    secretProvider: { readSecret: async ({ purpose }) => {
      if (purpose.endsWith('refresh-token')) return new Promise((resolve) => {
        setTimeout(() => {
          lateValue = Buffer.from('synthetic-refresh-token-value');
          resolve({ value: lateValue, versionId: 'secret-v9' });
        }, 25);
      });
      return { value: Buffer.from('synthetic-client-secret'), versionId: 'secret-v2' };
    } },
  });
  await assert.rejects(loader.load({ agencyId: agencyA, provider: 'gmail' }), /credentials are unavailable/);
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.ok(lateValue && lateValue.every((byte) => byte === 0));
});

test('Vonage private key reference is tenant pinned and returned configuration excludes secret reference values', async () => {
  const metadata = vonageMetadata();
  const source = Buffer.from(`-----BEGIN PRIVATE KEY-----\n${'synthetic-private-key-material'.repeat(6)}\n-----END PRIVATE KEY-----`);
  let query;
  const loader = createTenantPortalProviderCredentialLoader({
    referenceRepository: { resolveActivePortalProviderCredential: async (input) => { query = input; return metadata; } },
    secretProvider: { readSecret: async (request) => {
      assert.equal(request.reference, metadata.secretReferences.privateKey.reference);
      assert.equal(request.versionId, 'private-v3');
      assert.equal(request.purpose, 'portal-vonage-application-private-key');
      return { value: source, versionId: 'private-v3' };
    } },
  });
  const credential = await loader.load({ agencyId: agencyA, provider: 'vonage' });
  assert.deepEqual(query, { agencyId: agencyA, provider: 'vonage' });
  assert.deepEqual(credential.publicConfig, { applicationId: metadata.applicationId, senderId: metadata.senderId });
  assert.equal(Object.hasOwn(credential.publicConfig, 'privateKey'), false);
  assert.ok(source.every((byte) => byte === 0));
  credential.clear();
  assert.ok(credential.secrets.privateKey.every((byte) => byte === 0));
});

test('inactive provider references, unknown provider and missing dependencies stop before reads', async () => {
  let reads = 0;
  const loader = createTenantPortalProviderCredentialLoader({
    referenceRepository: { resolveActivePortalProviderCredential: async () => ({ ...gmailMetadata(), status: 'revoked' }) },
    secretProvider: { readSecret: async () => { reads += 1; return {}; } },
  });
  await assert.rejects(loader.load({ agencyId: agencyA, provider: 'gmail' }), /credentials are unavailable/);
  await assert.rejects(loader.load({ agencyId: agencyA, provider: 'unknown' }), /credentials are unavailable/);
  assert.equal(reads, 0);
  assert.throws(() => createTenantPortalProviderCredentialLoader({}), /credentials are unavailable/);
});
