import assert from 'node:assert/strict';
import test from 'node:test';
import { createTenantPortalProviderCredentialVerificationPreflight } from './tenant-portal-provider-credential-loader.js';

const agencyId = '11111111-1111-4111-8111-111111111111';

function gmailMetadata(status = 'awaiting_verification') {
  return {
    agencyId,
    provider: 'gmail',
    status,
    credentialVersion: 'synthetic-credential-v7',
    credentialRowVersion: 5,
    clientId: 'synthetic-client.apps.example.invalid',
    fromAddress: 'demo@example.invalid',
    secretReferences: {
      clientSecret: { reference: `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-client-secret`, versionId: 'synthetic-secret-v2' },
      refreshToken: { reference: `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-refresh-token`, versionId: 'synthetic-secret-v4' },
    },
  };
}

function makePreflight({ metadata = gmailMetadata(), probe, timeoutMs = 100 } = {}) {
  const secretReads = [];
  const sourceBuffers = [];
  const referenceRepository = {
    async resolveAwaitingVerificationPortalProviderCredential(query) {
      assert.deepEqual(query, { agencyId, provider: 'gmail' });
      return metadata;
    },
  };
  const secretProvider = {
    async readSecret(query) {
      secretReads.push({ reference: query.reference, versionId: query.versionId, purpose: query.purpose, agencyId: query.agencyId, provider: query.provider });
      const value = Buffer.from(query.purpose.endsWith('client-secret') ? 'synthetic-client-secret' : 'synthetic-refresh-token-value');
      sourceBuffers.push(value);
      return { value, versionId: query.versionId };
    },
  };
  const preflight = createTenantPortalProviderCredentialVerificationPreflight({
    referenceRepository, secretProvider, probe, timeoutMs, now: () => new Date('2026-11-02T17:00:00.000Z'),
  });
  return { preflight, secretReads, sourceBuffers };
}

test('awaiting-verification preflight verifies pinned Gmail material but returns no secrets and never permits activation', async () => {
  let seenCredential;
  const { preflight, secretReads, sourceBuffers } = makePreflight({ probe: async (credential) => {
    seenCredential = credential;
    assert.equal(credential.credentialVersion, 'synthetic-credential-v7');
    assert.equal(credential.secrets.clientSecret.toString('utf8'), 'synthetic-client-secret');
    assert.equal(Object.hasOwn(credential, 'secretReferences'), false);
    return { provider: 'gmail', credentialVersion: credential.credentialVersion, verified: true };
  } });

  const result = await preflight.verify({ agencyId, provider: 'gmail' });
  assert.deepEqual(result, {
    agencyId,
    provider: 'gmail',
    credentialVersion: 'synthetic-credential-v7',
    credentialRowVersion: 5,
    status: 'verified',
    secretVersionCount: 2,
    activationPermitted: false,
    checkedAt: '2026-11-02T17:00:00.000Z',
  });
  assert.equal(JSON.stringify(result).includes('synthetic-secret-v2'), false);
  assert.equal(JSON.stringify(result).includes('synthetic-client-secret'), false);
  assert.equal(secretReads.length, 2);
  assert.ok(secretReads.every((item) => item.agencyId === agencyId && item.provider === 'gmail'));
  assert.ok(sourceBuffers.every((buffer) => buffer.every((byte) => byte === 0)));
  assert.ok(Object.values(seenCredential.secrets).every((buffer) => buffer.every((byte) => byte === 0)));
});

test('provider rejection is recorded only as a sanitized failed preflight with activation disabled', async () => {
  const { preflight } = makePreflight({ probe: async (credential) => ({ provider: 'gmail', credentialVersion: credential.credentialVersion, verified: false }) });
  const result = await preflight.verify({ agencyId, provider: 'gmail' });
  assert.equal(result.status, 'failed');
  assert.equal(result.activationPermitted, false);
});

test('Vonage verification uses only the tenant-pinned private-key version and wipes both copies', async () => {
  const metadata = {
    agencyId,
    provider: 'vonage',
    status: 'awaiting_verification',
    credentialVersion: 'synthetic-vonage-v3',
    credentialRowVersion: 3,
    applicationId: '33333333-3333-4333-8333-333333333333',
    senderId: 'OCS-DEMO',
    secretReferences: {
      privateKey: { reference: `ocs/tenants/${agencyId}/portal-delivery/vonage/vonage-application-private-key`, versionId: 'synthetic-key-v5' },
    },
  };
  const source = Buffer.from(`-----BEGIN PRIVATE KEY-----\n${'synthetic-key-material'.repeat(8)}\n-----END PRIVATE KEY-----`);
  let probeCredential;
  const preflight = createTenantPortalProviderCredentialVerificationPreflight({
    referenceRepository: { resolveAwaitingVerificationPortalProviderCredential: async (query) => {
      assert.deepEqual(query, { agencyId, provider: 'vonage' });
      return metadata;
    } },
    secretProvider: { readSecret: async (request) => {
      assert.equal(request.reference, metadata.secretReferences.privateKey.reference);
      assert.equal(request.versionId, 'synthetic-key-v5');
      assert.equal(request.purpose, 'portal-vonage-application-private-key');
      assert.equal(request.agencyId, agencyId);
      assert.equal(request.provider, 'vonage');
      return { value: source, versionId: 'synthetic-key-v5' };
    } },
    probe: async (credential) => {
      probeCredential = credential;
      assert.equal(credential.secrets.privateKey.length, source.length);
      assert.equal(Object.hasOwn(credential.publicConfig, 'privateKey'), false);
      return { provider: 'vonage', credentialVersion: credential.credentialVersion, verified: true };
    },
  });
  const result = await preflight.verify({ agencyId, provider: 'vonage' });
  assert.equal(result.status, 'verified');
  assert.equal(result.secretVersionCount, 1);
  assert.equal(result.activationPermitted, false);
  assert.ok(source.every((byte) => byte === 0));
  assert.ok(probeCredential.secrets.privateKey.every((byte) => byte === 0));
});

test('active, revoked, cross-tenant and malformed verification candidates fail before secret reads', async () => {
  for (const metadata of [
    gmailMetadata('active'),
    gmailMetadata('revoked'),
    { ...gmailMetadata(), agencyId: '22222222-2222-4222-8222-222222222222' },
  ]) {
    const { preflight, secretReads } = makePreflight({ metadata, probe: async () => ({ provider: 'gmail', credentialVersion: 'synthetic-credential-v7', verified: true }) });
    await assert.rejects(preflight.verify({ agencyId, provider: 'gmail' }), /credentials are unavailable/);
    assert.equal(secretReads.length, 0);
  }
});

test('probe failure is sanitized, aborts the probe and clears resolved secret material', async () => {
  let probeInput;
  const { preflight } = makePreflight({ probe: async (credential) => {
    probeInput = credential;
    throw new Error('private provider response and token');
  } });
  await assert.rejects(preflight.verify({ agencyId, provider: 'gmail' }), (error) => {
    assert.equal(error.message, 'Tenant portal provider credentials are unavailable.');
    assert.equal(error.message.includes('private provider response'), false);
    return true;
  });
  assert.ok(probeInput.signal.aborted);
  assert.ok(Object.values(probeInput.secrets).every((buffer) => buffer.every((byte) => byte === 0)));
});

test('timeout aborts a late probe and wipes its captured buffers', async () => {
  let probeInput;
  const { preflight } = makePreflight({ timeoutMs: 10, probe: async (credential) => {
    probeInput = credential;
    await new Promise((resolve) => setTimeout(resolve, 30));
    return { provider: 'gmail', credentialVersion: credential.credentialVersion, verified: true };
  } });
  await assert.rejects(preflight.verify({ agencyId, provider: 'gmail' }), /credentials are unavailable/);
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.ok(probeInput.signal.aborted);
  assert.ok(Object.values(probeInput.secrets).every((buffer) => buffer.every((byte) => byte === 0)));
});

test('caller cancellation aborts an in-flight pinned secret read and wipes its late bytes', async () => {
  let lateBuffer;
  let readStarted;
  const started = new Promise((resolve) => { readStarted = resolve; });
  const controller = new AbortController();
  const preflight = createTenantPortalProviderCredentialVerificationPreflight({
    referenceRepository: { resolveAwaitingVerificationPortalProviderCredential: async () => gmailMetadata() },
    secretProvider: { readSecret: async () => {
      readStarted();
      return new Promise((resolve) => setTimeout(() => {
        lateBuffer = Buffer.from('synthetic-client-secret');
        resolve({ value: lateBuffer, versionId: 'synthetic-secret-v2' });
      }, 25));
    } },
    probe: async () => ({ provider: 'gmail', credentialVersion: 'synthetic-credential-v7', verified: true }),
    timeoutMs: 100,
  });
  const pending = preflight.verify({ agencyId, provider: 'gmail', signal: controller.signal });
  await started;
  controller.abort();
  await assert.rejects(pending, /credentials are unavailable/);
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.ok(lateBuffer && lateBuffer.every((byte) => byte === 0));
});

test('constructor and probe results fail closed when dependencies or identity fields are invalid', async () => {
  assert.throws(() => createTenantPortalProviderCredentialVerificationPreflight({}), /credentials are unavailable/);
  const { preflight } = makePreflight({ probe: async (credential) => ({ provider: 'vonage', credentialVersion: credential.credentialVersion, verified: true }) });
  await assert.rejects(preflight.verify({ agencyId, provider: 'gmail' }), /credentials are unavailable/);
  await assert.rejects(preflight.verify({ agencyId: 'not-a-tenant', provider: 'gmail' }), /credentials are unavailable/);
});
