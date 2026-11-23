import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import test from 'node:test';
import { createTenantPortalProviderCredentialLoader } from './tenant-portal-provider-credential-loader.js';
import { createTenantPortalDeliveryProviderBundle } from './tenant-portal-delivery-provider-bundle.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const gmailVersion = 'gmail-credential-v3';
const vonageVersion = 'vonage-credential-v2';

function metadataFor() {
  const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    .export({ type: 'pkcs8', format: 'pem' }).toString();
  return {
    privateKey,
    gmail: {
      agencyId, provider: 'gmail', status: 'active', credentialVersion: gmailVersion,
      clientId: 'synthetic-client-id.apps.example.invalid', fromAddress: 'claims@example.invalid',
      secretReferences: {
        clientSecret: { reference: `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-client-secret`, versionId: 'client-secret-v1' },
        refreshToken: { reference: `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-refresh-token`, versionId: 'refresh-v4' },
      },
    },
    vonage: {
      agencyId, provider: 'vonage', status: 'active', credentialVersion: vonageVersion,
      applicationId: '33333333-3333-4333-8333-333333333333', senderId: 'OCS-DEMO',
      secretReferences: {
        privateKey: { reference: `ocs/tenants/${agencyId}/portal-delivery/vonage/vonage-application-private-key`, versionId: 'private-v2' },
      },
    },
  };
}

test('versioned provider bundle loads tenant secrets into inert adapters and clears all material on close', async () => {
  const state = metadataFor();
  const sourceBuffers = [];
  const current = { gmail: state.gmail, vonage: state.vonage };
  const referenceRepository = {
    async resolveActivePortalProviderCredential({ agencyId: requestedAgencyId, provider }) {
      assert.equal(requestedAgencyId, agencyId);
      return current[provider];
    },
  };
  const loader = createTenantPortalProviderCredentialLoader({
    referenceRepository,
    secretProvider: { async readSecret({ purpose }) {
      let value;
      let versionId;
      if (purpose === 'portal-gmail-oauth-client-secret') {
        value = Buffer.from('synthetic-gmail-client-secret');
        versionId = 'client-secret-v1';
      } else if (purpose === 'portal-gmail-oauth-refresh-token') {
        value = Buffer.from('synthetic-gmail-refresh-token-v4');
        versionId = 'refresh-v4';
      } else {
        value = Buffer.from(state.privateKey);
        versionId = 'private-v2';
      }
      sourceBuffers.push(value);
      return { value, versionId };
    } },
  });
  const loadedCredentials = [];
  const credentialLoader = { async load(input) {
    const credential = await loader.load(input);
    loadedCredentials.push(credential);
    return credential;
  } };
  let fetchCalls = 0;
  const bundle = await createTenantPortalDeliveryProviderBundle({
    agencyId, referenceRepository, credentialLoader,
    fetchImpl: async () => { fetchCalls += 1; throw new Error('transport must remain unused'); },
    timeoutMs: 500,
  });

  assert.deepEqual(bundle.credentialVersions, { gmail: gmailVersion, vonage: vonageVersion });
  assert.equal(bundle.providers.email.kind, 'gmail-portal-delivery');
  assert.equal(bundle.providers.sms.kind, 'vonage-portal-delivery');
  assert.deepEqual(await bundle.credentialGuard.assertActive({ agencyId, provider: 'gmail', credentialVersion: gmailVersion }), {
    active: true, agencyId, provider: 'gmail', credentialVersion: gmailVersion,
  });
  current.gmail = { ...current.gmail, credentialVersion: 'gmail-credential-v4' };
  assert.deepEqual(await bundle.credentialGuard.assertActive({ agencyId, provider: 'gmail', credentialVersion: gmailVersion }), {
    active: false, agencyId, provider: 'gmail', credentialVersion: gmailVersion,
  });
  assert.deepEqual(await bundle.credentialGuard.assertActive({ agencyId: '22222222-2222-4222-8222-222222222222', provider: 'gmail', credentialVersion: gmailVersion }), {
    active: false, agencyId: '22222222-2222-4222-8222-222222222222', provider: 'gmail', credentialVersion: gmailVersion,
  });
  assert.equal(fetchCalls, 0, 'bundle construction and credential checks do not contact providers');
  assert.ok(sourceBuffers.every((buffer) => buffer.every((byte) => byte === 0)));
  assert.ok(loadedCredentials.every((credential) => Object.values(credential.secrets).every((buffer) => buffer.every((byte) => byte === 0))));

  bundle.providers.email.close();
  assert.deepEqual(await bundle.credentialGuard.assertActive({ agencyId, provider: 'gmail', credentialVersion: gmailVersion }), {
    active: false, agencyId, provider: 'gmail', credentialVersion: gmailVersion,
  });
  bundle.close();
  bundle.close();
  assert.deepEqual(await bundle.credentialGuard.assertActive({ agencyId, provider: 'vonage', credentialVersion: vonageVersion }), {
    active: false, agencyId, provider: 'vonage', credentialVersion: vonageVersion,
  });
  await assert.rejects(bundle.providers.email.send({
    intentId: randomUUID(), kind: 'customer_welcome', channel: 'email',
    destination: 'demo@example.invalid', body: 'Synthetic welcome',
  }));
  await assert.rejects(bundle.providers.sms.send({
    intentId: randomUUID(), kind: 'customer_welcome', channel: 'sms',
    destination: '+12025550143', body: 'Synthetic welcome',
  }));
  assert.equal(fetchCalls, 0);
});

test('provider bundle clears the first tenant credential if loading the second provider fails', async () => {
  const gmail = {
    agencyId, provider: 'gmail', credentialVersion: gmailVersion,
    publicConfig: { clientId: 'synthetic-client-id.apps.example.invalid', fromAddress: 'claims@example.invalid' },
    secrets: { clientSecret: Buffer.from('synthetic-gmail-client-secret'), refreshToken: Buffer.from('synthetic-gmail-refresh-token-v4') },
    clear() { for (const value of Object.values(this.secrets)) value.fill(0); },
  };
  const loaderCalls = [];
  await assert.rejects(createTenantPortalDeliveryProviderBundle({
    agencyId,
    referenceRepository: { async resolveActivePortalProviderCredential() { throw new Error('unused'); } },
    credentialLoader: { async load(input) {
      loaderCalls.push(input.provider);
      if (input.provider === 'gmail') return gmail;
      throw new Error('synthetic second provider unavailable');
    } },
    fetchImpl: async () => { throw new Error('transport must remain unused'); },
  }), /bundle is unavailable/);
  assert.deepEqual(loaderCalls, ['gmail', 'vonage']);
  assert.ok(Object.values(gmail.secrets).every((value) => value.every((byte) => byte === 0)));
});

test('bundle timeout aborts the second credential load and wipes its late result', async () => {
  const gmail = {
    agencyId, provider: 'gmail', credentialVersion: gmailVersion,
    publicConfig: { clientId: 'synthetic-client-id.apps.example.invalid', fromAddress: 'claims@example.invalid' },
    secrets: { clientSecret: Buffer.from('synthetic-gmail-client-secret'), refreshToken: Buffer.from('synthetic-gmail-refresh-token-v4') },
    clear() { for (const value of Object.values(this.secrets)) value.fill(0); },
  };
  const privateKey = Buffer.from(generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }));
  let lateCredential;
  const pending = createTenantPortalDeliveryProviderBundle({
    agencyId,
    referenceRepository: { async resolveActivePortalProviderCredential() { throw new Error('guard must not run'); } },
    credentialLoader: { async load({ provider }) {
      if (provider === 'gmail') return gmail;
      return new Promise((resolve) => setTimeout(() => {
        lateCredential = {
          agencyId, provider: 'vonage', credentialVersion: vonageVersion,
          publicConfig: { applicationId: '33333333-3333-4333-8333-333333333333', senderId: 'OCS-DEMO' },
          secrets: { privateKey }, clear() { this.secrets.privateKey.fill(0); },
        };
        resolve(lateCredential);
      }, 150));
    } },
    fetchImpl: async () => { throw new Error('transport must remain unused'); },
    timeoutMs: 100,
  });
  await assert.rejects(pending, /bundle is unavailable/);
  assert.ok(Object.values(gmail.secrets).every((value) => value.every((byte) => byte === 0)));
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.ok(lateCredential);
  assert.ok(privateKey.every((byte) => byte === 0));
});
