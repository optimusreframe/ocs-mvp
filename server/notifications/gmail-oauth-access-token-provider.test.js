import assert from 'node:assert/strict';
import test from 'node:test';
import { createGmailOAuthAccessTokenProvider, GOOGLE_OAUTH_TOKEN_ENDPOINT } from './gmail-oauth-access-token-provider.js';
import { PortalDeliveryProviderError, PortalDeliveryWorkerRestartRequiredError } from './portal-delivery-provider-error.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const credentialVersion = 'gmail-credential-v3';
const credentials = Object.freeze({
  clientId: 'synthetic-client-id.apps.example.invalid',
  clientSecret: 'synthetic-client-secret-value',
  refreshToken: 'synthetic-refresh-token-value',
});

test('Gmail OAuth refresh uses the fixed endpoint and caches only a bounded access token in memory', async () => {
  let calls = 0;
  let clock = 1_800_000_000_000;
  const provider = createGmailOAuthAccessTokenProvider({
    ...credentials,
    now: () => clock,
    fetchImpl: async (url, request) => {
      calls += 1;
      assert.equal(url, GOOGLE_OAUTH_TOKEN_ENDPOINT);
      assert.equal(request.method, 'POST');
      assert.equal(request.redirect, 'error');
      assert.equal(request.headers['content-type'], 'application/x-www-form-urlencoded');
      const body = new URLSearchParams(request.body);
      assert.equal(body.get('grant_type'), 'refresh_token');
      assert.equal(body.get('client_id'), credentials.clientId);
      assert.equal(body.get('client_secret'), credentials.clientSecret);
      assert.equal(body.get('refresh_token'), credentials.refreshToken);
      return new Response(JSON.stringify({ access_token: 'synthetic-bearer-access-token', token_type: 'Bearer', expires_in: 3600 }), { status: 200 });
    },
  });
  assert.equal(await provider.getAccessToken(), 'synthetic-bearer-access-token');
  assert.equal(await provider.getAccessToken(), 'synthetic-bearer-access-token');
  assert.equal(calls, 1);
  clock += 3_540_001;
  assert.equal(await provider.getAccessToken(), 'synthetic-bearer-access-token');
  assert.equal(calls, 2);
  provider.clear();
  await assert.rejects(provider.getAccessToken(), (error) => error instanceof PortalDeliveryProviderError && error.code === 'provider_rejected');
});

test('Gmail OAuth refresh fails closed on revoked credentials and never reflects provider details', async () => {
  const marker = 'private-google-response-marker';
  const provider = createGmailOAuthAccessTokenProvider({
    ...credentials,
    fetchImpl: async () => new Response(JSON.stringify({ error: 'invalid_grant', error_description: marker }), { status: 400 }),
  });
  await assert.rejects(provider.getAccessToken(), (error) => error instanceof PortalDeliveryProviderError
    && error.code === 'provider_rejected' && !error.message.includes(marker));
});

test('Gmail OAuth refresh treats network and rate-limit failures as bounded retries', async () => {
  for (const fetchImpl of [async () => { throw new Error('secret network detail'); }, async () => new Response('provider detail', { status: 429 })]) {
    const provider = createGmailOAuthAccessTokenProvider({ ...credentials, fetchImpl });
    await assert.rejects(provider.getAccessToken(), (error) => error instanceof PortalDeliveryProviderError
      && error.code === 'provider_retryable' && !error.message.includes('secret network detail'));
  }
});

test('Gmail OAuth will not use an unpersisted refresh-token rotation', async () => {
  const provider = createGmailOAuthAccessTokenProvider({
    ...credentials,
    fetchImpl: async () => new Response(JSON.stringify({
      access_token: 'synthetic-bearer-access-token', token_type: 'Bearer', expires_in: 3600,
      refresh_token: 'synthetic-rotated-refresh-token',
    }), { status: 200 }),
  });
  await assert.rejects(provider.getAccessToken(), (error) => error instanceof PortalDeliveryWorkerRestartRequiredError
    && error.code === 'PORTAL_DELIVERY_RESTART_REQUIRED');
  await assert.rejects(provider.getAccessToken(), (error) => error instanceof PortalDeliveryProviderError && error.code === 'provider_rejected');
});

test('Gmail OAuth persists a rotated refresh token with tenant/version CAS before returning the access token', async () => {
  let clock = 1_800_000_000_000;
  let tokenCalls = 0;
  let persisted;
  let rotationBuffer;
  const provider = createGmailOAuthAccessTokenProvider({
    ...credentials, agencyId, credentialVersion, refreshTokenSecretVersionId: 'refresh-v1', now: () => clock, timeoutMs: 1000,
    async fetchImpl(url, request) {
      assert.equal(url, GOOGLE_OAUTH_TOKEN_ENDPOINT);
      tokenCalls += 1;
      if (tokenCalls === 1) return new Response(JSON.stringify({
        access_token: 'synthetic-first-access-token', token_type: 'Bearer', expires_in: 3600,
        refresh_token: 'synthetic-rotated-refresh-token',
      }), { status: 200 });
      assert.equal(new URLSearchParams(request.body).get('refresh_token'), 'synthetic-rotated-refresh-token');
      return new Response(JSON.stringify({ access_token: 'synthetic-second-access-token', token_type: 'Bearer', expires_in: 3600 }), { status: 200 });
    },
    rotationStore: { async persistRefreshToken(input) {
      assert.equal(input.agencyId, agencyId);
      assert.equal(input.provider, 'gmail');
      assert.equal(input.expectedCredentialVersion, credentialVersion);
      assert.equal(input.priorSecretVersionId, 'refresh-v1');
      assert.match(input.nextCredentialVersion, /^gmail-[0-9a-f-]{36}$/);
      assert.match(input.rotationId, /^[0-9a-f-]{36}$/);
      assert.equal(input.refreshToken.toString(), 'synthetic-rotated-refresh-token');
      rotationBuffer = input.refreshToken;
      persisted = Object.freeze({
        agencyId: input.agencyId,
        rotationId: input.rotationId,
        expectedCredentialVersion: input.expectedCredentialVersion,
        credentialVersion: input.nextCredentialVersion,
        secretVersionId: 'refresh-v2',
        persisted: true,
      });
      return persisted;
    } },
  });
  assert.equal(await provider.getAccessToken(), 'synthetic-first-access-token');
  assert.ok(rotationBuffer.every((byte) => byte === 0), 'the temporary byte buffer is wiped after persistence');
  assert.ok(persisted);
  clock += 3_600_001;
  assert.equal(await provider.getAccessToken(), 'synthetic-second-access-token');
  assert.equal(tokenCalls, 2);
  provider.clear();
});

test('Gmail OAuth rejects rotation CAS conflict, malformed receipt, and persistence failure without using the new token', async () => {
  for (const [name, persistRefreshToken] of [
    ['CAS conflict', async () => ({ persisted: false })],
    ['wrong receipt scope', async (input) => ({
      agencyId: '22222222-2222-4222-8222-222222222222', rotationId: input.rotationId,
      expectedCredentialVersion: input.expectedCredentialVersion, credentialVersion: input.nextCredentialVersion, persisted: true,
    })],
    ['store failure', async () => { throw new Error('synthetic secret store detail'); }],
  ]) {
    let calls = 0;
    const provider = createGmailOAuthAccessTokenProvider({
      ...credentials, agencyId, credentialVersion, refreshTokenSecretVersionId: 'refresh-v1',
      fetchImpl: async () => {
        calls += 1;
        return new Response(JSON.stringify({
          access_token: 'synthetic-access-token', token_type: 'Bearer', expires_in: 3600,
          refresh_token: 'synthetic-rotated-refresh-token',
        }), { status: 200 });
      },
      rotationStore: { persistRefreshToken },
    });
    await assert.rejects(provider.getAccessToken(), (error) => error instanceof PortalDeliveryWorkerRestartRequiredError
      && !error.message.includes('synthetic secret store detail'), name);
    await assert.rejects(provider.getAccessToken(), (error) => error instanceof PortalDeliveryProviderError && error.code === 'provider_rejected');
    assert.equal(calls, 1);
  }
});

test('Gmail OAuth shutdown aborts a late rotation persistence result and wipes its temporary token bytes', async () => {
  let rotationInput;
  let finishRotation;
  const provider = createGmailOAuthAccessTokenProvider({
    ...credentials, agencyId, credentialVersion, refreshTokenSecretVersionId: 'refresh-v1',
    fetchImpl: async () => new Response(JSON.stringify({
      access_token: 'synthetic-access-token', token_type: 'Bearer', expires_in: 3600,
      refresh_token: 'synthetic-rotated-refresh-token',
    }), { status: 200 }),
    rotationStore: { persistRefreshToken(input) {
      rotationInput = input;
      return new Promise((resolve) => { finishRotation = resolve; });
    } },
  });
  const pending = provider.getAccessToken();
  while (!rotationInput) await new Promise((resolve) => setImmediate(resolve));
  provider.clear();
  assert.equal(rotationInput.signal.aborted, true);
  await assert.rejects(pending, (error) => error instanceof PortalDeliveryWorkerRestartRequiredError);
  assert.ok(rotationInput.refreshToken.every((byte) => byte === 0));
  finishRotation({
    agencyId, rotationId: rotationInput.rotationId,
    expectedCredentialVersion: rotationInput.expectedCredentialVersion,
    credentialVersion: rotationInput.nextCredentialVersion, persisted: true,
    secretVersionId: 'refresh-v2',
  });
  await assert.rejects(provider.getAccessToken(), (error) => error instanceof PortalDeliveryProviderError && error.code === 'provider_rejected');
});

test('Gmail OAuth persistence timeout rejects a late store receipt without returning an access token', async () => {
  let rotationInput;
  let finishRotation;
  const provider = createGmailOAuthAccessTokenProvider({
    ...credentials, agencyId, credentialVersion, refreshTokenSecretVersionId: 'refresh-v1', timeoutMs: 100,
    fetchImpl: async () => new Response(JSON.stringify({
      access_token: 'synthetic-access-token', token_type: 'Bearer', expires_in: 3600,
      refresh_token: 'synthetic-rotated-refresh-token',
    }), { status: 200 }),
    rotationStore: { persistRefreshToken(input) {
      rotationInput = input;
      return new Promise((resolve) => { finishRotation = resolve; });
    } },
  });
  await assert.rejects(provider.getAccessToken(), (error) => error instanceof PortalDeliveryWorkerRestartRequiredError);
  assert.equal(rotationInput.signal.aborted, true);
  assert.ok(rotationInput.refreshToken.every((byte) => byte === 0));
  finishRotation({
    agencyId, rotationId: rotationInput.rotationId,
    expectedCredentialVersion: rotationInput.expectedCredentialVersion,
    credentialVersion: rotationInput.nextCredentialVersion, persisted: true,
    secretVersionId: 'refresh-v2',
  });
  await assert.rejects(provider.getAccessToken(), (error) => error instanceof PortalDeliveryProviderError && error.code === 'provider_rejected');
});

test('Gmail credential revocation fences an access-token refresh already in flight', async () => {
  let resolveFetch;
  let refreshSignal;
  const provider = createGmailOAuthAccessTokenProvider({
    ...credentials,
    fetchImpl: (_url, request) => new Promise((resolve) => { resolveFetch = resolve; refreshSignal = request.signal; }),
  });
  const pending = provider.getAccessToken();
  await new Promise((resolve) => setImmediate(resolve));
  provider.clear();
  assert.equal(refreshSignal.aborted, true);
  resolveFetch(new Response(JSON.stringify({ access_token: 'synthetic-bearer-access-token', token_type: 'Bearer', expires_in: 3600 }), { status: 200 }));
  await assert.rejects(pending, (error) => error instanceof PortalDeliveryProviderError && error.code === 'provider_rejected');
  await assert.rejects(provider.getAccessToken(), (error) => error instanceof PortalDeliveryProviderError && error.code === 'provider_rejected');
});

test('Gmail OAuth requires explicit credentials and an injected transport', () => {
  assert.throws(() => createGmailOAuthAccessTokenProvider(credentials), /configuration is invalid/);
  assert.throws(() => createGmailOAuthAccessTokenProvider({ ...credentials, fetchImpl: async () => new Response('{}'), refreshToken: 'bad' }), /configuration is invalid/);
});
