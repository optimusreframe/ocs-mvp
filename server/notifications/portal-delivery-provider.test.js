import assert from 'node:assert/strict';
import test from 'node:test';
import { GMAIL_SEND_ENDPOINT, createGmailPortalDeliveryProvider } from './gmail-portal-delivery-provider.js';
import { createGmailOAuthAccessTokenProvider, GOOGLE_OAUTH_TOKEN_ENDPOINT } from './gmail-oauth-access-token-provider.js';
import { PortalDeliveryProviderError, PortalDeliveryWorkerInterruptedError, PortalDeliveryWorkerRestartRequiredError,
  providerFailureForStatus, readBoundedProviderJson } from './portal-delivery-provider-error.js';
import { VONAGE_MESSAGES_ENDPOINT, createVonagePortalDeliveryProvider } from './vonage-portal-delivery-provider.js';
import { generateKeyPairSync } from 'node:crypto';
import { createVonageJwtAuthorizationProvider } from './vonage-jwt-authorization-provider.js';

const intentId = '22222222-2222-4222-8222-222222222222';

test('Gmail adapter sends a bounded MIME message through the fixed endpoint with a mock transport', async () => {
  const calls = [];
  const provider = createGmailPortalDeliveryProvider({
    accessToken: 'synthetic-access-token-for-tests',
    fromAddress: 'claims@example.invalid',
    fetchImpl: async (...args) => { calls.push(args); return new Response(JSON.stringify({ id: 'gmail-demo-message-01' }), { status: 200 }); },
  });
  const result = await provider.send({ intentId, kind: 'portal_step_up', destination: 'DEMO@example.invalid', body: 'Demo code: 123456' });
  assert.deepEqual(result, { status: 'accepted', providerReceipt: 'gmail:gmail-demo-message-01' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], GMAIL_SEND_ENDPOINT);
  const request = calls[0][1];
  assert.equal(request.method, 'POST');
  assert.equal(request.redirect, 'error');
  assert.equal(request.headers.authorization, 'Bearer synthetic-access-token-for-tests');
  const raw = Buffer.from(JSON.parse(request.body).raw, 'base64url').toString('utf8');
  assert.match(raw, /To: demo@example\.invalid/);
  assert.match(raw, /Subject: Your OCS portal verification code/);
  assert.match(raw, /Message-ID: <ocs-22222222-2222-4222-8222-222222222222@example\.invalid>/);
  assert.match(raw, /Content-Transfer-Encoding: base64/);
  assert.match(raw, /RGVtbyBjb2RlOiAxMjM0NTY=/);
});

test('Gmail adapter rejects unsafe inputs and maps provider failures to fixed codes', async () => {
  const provider = createGmailPortalDeliveryProvider({ accessToken: 'synthetic-access-token-for-tests', fromAddress: 'claims@example.invalid', fetchImpl: async () => new Response('sensitive provider detail', { status: 429 }) });
  await assert.rejects(provider.send({ intentId, kind: 'customer_welcome', destination: 'victim@example.invalid\r\nBcc: other@example.invalid', body: 'x' }), /destination is invalid/);
  await assert.rejects(provider.send({ intentId, kind: 'customer_welcome', destination: 'client@example.invalid', body: 'x' }), error => error instanceof PortalDeliveryProviderError && error.code === 'provider_retryable' && !error.message.includes('sensitive'));
  const rejected = createGmailPortalDeliveryProvider({ accessToken: 'synthetic-access-token-for-tests', fromAddress: 'claims@example.invalid', fetchImpl: async () => new Response('private provider response', { status: 403 }) });
  await assert.rejects(rejected.send({ intentId, kind: 'customer_welcome', destination: 'client@example.invalid', body: 'welcome' }), error => error.code === 'provider_rejected' && !error.message.includes('private'));
  assert.throws(() => createGmailPortalDeliveryProvider({ accessToken: 'bad token', fromAddress: 'claims@example.invalid', fetchImpl: async () => new Response('{}') }), /configuration is invalid/);
});

test('Gmail delivery consumes an explicit OAuth refresh provider before the bounded send request', async () => {
  const calls = [];
  const tokens = createGmailOAuthAccessTokenProvider({
    clientId: 'synthetic-client-id.apps.example.invalid',
    clientSecret: 'synthetic-client-secret-value',
    refreshToken: 'synthetic-refresh-token-value',
    fetchImpl: async (...args) => {
      calls.push(['oauth', ...args]);
      return new Response(JSON.stringify({ access_token: 'synthetic-oauth-access-token', token_type: 'Bearer', expires_in: 3600 }), { status: 200 });
    },
  });
  const provider = createGmailPortalDeliveryProvider({
    accessTokenProvider: tokens,
    fromAddress: 'claims@example.invalid',
    fetchImpl: async (...args) => {
      calls.push(['gmail', ...args]);
      return new Response(JSON.stringify({ id: 'oauth-demo-receipt' }), { status: 200 });
    },
  });
  assert.deepEqual(await provider.send({ intentId, kind: 'portal_step_up', destination: 'client@example.invalid', body: '123456' }),
    { status: 'accepted', providerReceipt: 'gmail:oauth-demo-receipt' });
  assert.equal(calls.length, 2);
  assert.equal(calls[0][1], GOOGLE_OAUTH_TOKEN_ENDPOINT);
  assert.equal(calls[1][1], GMAIL_SEND_ENDPOINT);
  assert.equal(calls[1][2].headers.authorization, 'Bearer synthetic-oauth-access-token');
  assert.throws(() => createGmailPortalDeliveryProvider({
    accessToken: 'synthetic-static-access-token', accessTokenProvider: tokens,
    fromAddress: 'claims@example.invalid', fetchImpl: async () => new Response('{}'),
  }), /configuration is invalid/);
});

test('Gmail adapter preserves worker restart and interruption signals without starting transport', async () => {
  for (const failure of [new PortalDeliveryWorkerRestartRequiredError(), new PortalDeliveryWorkerInterruptedError()]) {
    let gmailCalls = 0;
    const provider = createGmailPortalDeliveryProvider({
      accessTokenProvider: {
        kind: 'gmail-oauth-refresh-token',
        async getAccessToken() { throw failure; },
      },
      fromAddress: 'claims@example.invalid',
      fetchImpl: async () => { gmailCalls += 1; return new Response('{}'); },
    });
    await assert.rejects(provider.send({ intentId, kind: 'portal_step_up', destination: 'client@example.invalid', body: '123456' }),
      error => error === failure);
    assert.equal(gmailCalls, 0);
  }
});

test('Vonage adapter sends a constrained SMS through its fixed endpoint with a mock transport', async () => {
  const calls = [];
  const messageId = '33333333-3333-4333-8333-333333333333';
  const provider = createVonagePortalDeliveryProvider({
    apiKey: 'demo-api-key-01', apiSecret: 'synthetic-vonage-secret', senderId: '15555550100',
    fetchImpl: async (...args) => { calls.push(args); return new Response(JSON.stringify({ message_uuid: messageId }), { status: 202 }); },
  });
  const result = await provider.send({ intentId, kind: 'customer_welcome', destination: '+15555550123', body: 'Welcome to your OCS portal.' });
  assert.deepEqual(result, { status: 'accepted', providerReceipt: `vonage:${messageId}` });
  assert.equal(calls[0][0], VONAGE_MESSAGES_ENDPOINT);
  const request = calls[0][1];
  assert.equal(request.method, 'POST');
  assert.equal(request.redirect, 'error');
  assert.equal(request.headers.authorization, `Basic ${Buffer.from('demo-api-key-01:synthetic-vonage-secret').toString('base64')}`);
  assert.deepEqual(JSON.parse(request.body), { channel: 'sms', message_type: 'text', to: '15555550123', from: '15555550100', text: 'Welcome to your OCS portal.', client_ref: intentId });
});

test('Vonage adapter accepts only its explicit short-lived JWT auth provider for app-level delivery', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const authorizationProvider = createVonageJwtAuthorizationProvider({
    applicationId: '44444444-4444-4444-8444-444444444444',
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    now: () => 1_800_000_000,
    newJti: () => '55555555-5555-4555-8555-555555555555',
  });
  let request;
  const provider = createVonagePortalDeliveryProvider({
    authorizationProvider, senderId: 'OCS-DEMO',
    fetchImpl: async (_url, options) => { request = options; return new Response(JSON.stringify({ message_uuid: '33333333-3333-4333-8333-333333333333' }), { status: 202 }); },
  });
  await provider.send({ intentId, kind: 'portal_step_up', destination: '+15555550123', body: '123456' });
  assert.match(request.headers.authorization, /^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.throws(() => createVonagePortalDeliveryProvider({
    apiKey: 'demo-api-key-01', apiSecret: 'synthetic-vonage-secret', authorizationProvider,
    senderId: 'OCS-DEMO', fetchImpl: async () => new Response('{}'),
  }), /configuration is invalid/);
});

test('Vonage adapter refuses unsafe payloads and never returns provider body details', async () => {
  const provider = createVonagePortalDeliveryProvider({ apiKey: 'demo-api-key-01', apiSecret: 'synthetic-vonage-secret', senderId: 'OCS-DEMO', fetchImpl: async () => new Response('sensitive provider detail', { status: 400 }) });
  await assert.rejects(provider.send({ intentId, kind: 'portal_step_up', destination: '+15555550123', body: `x${'x'.repeat(3200)}` }), /message is invalid/);
  await assert.rejects(provider.send({ intentId, kind: 'portal_step_up', destination: '+15555550123', body: 'demo' }), error => error instanceof PortalDeliveryProviderError && error.code === 'provider_rejected' && !error.message.includes('sensitive'));
  assert.throws(() => createVonagePortalDeliveryProvider({ apiKey: 'demo-api-key-01', apiSecret: 'bad secret', senderId: 'OCS-DEMO', fetchImpl: async () => new Response('{}') }), /configuration is invalid/);
});

test('both provider adapters propagate cancellation into the injected transport', async () => {
  const controller = new AbortController();
  const provider = createGmailPortalDeliveryProvider({
    accessToken: 'synthetic-access-token-for-tests', fromAddress: 'claims@example.invalid',
    fetchImpl: async (_url, request) => {
      assert.equal(request.signal.aborted, false);
      const aborted = new Promise((resolve, reject) => {
        const fail = () => reject(new Error('aborted'));
        if (request.signal.aborted) fail();
        else request.signal.addEventListener('abort', fail, { once: true });
      });
      controller.abort();
      await aborted;
    },
  });
  await assert.rejects(provider.send({ intentId, kind: 'portal_step_up', destination: 'client@example.invalid', body: '123456', signal: controller.signal }), error => error.code === 'provider_ambiguous');
});

test('pre-cancelled delivery never calls either provider endpoint', async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  const gmail = createGmailPortalDeliveryProvider({ accessToken: 'synthetic-access-token-for-tests', fromAddress: 'claims@example.invalid', fetchImpl: async () => { calls += 1; return new Response('{}'); } });
  const vonage = createVonagePortalDeliveryProvider({ apiKey: 'demo-api-key-01', apiSecret: 'synthetic-vonage-secret', senderId: 'OCS-DEMO', fetchImpl: async () => { calls += 1; return new Response('{}'); } });
  await assert.rejects(gmail.send({ intentId, kind: 'portal_step_up', destination: 'client@example.invalid', body: '123456', signal: controller.signal }), error => error.code === 'provider_ambiguous');
  await assert.rejects(vonage.send({ intentId, kind: 'portal_step_up', destination: '+15555550123', body: '123456', signal: controller.signal }), error => error.code === 'provider_ambiguous');
  assert.equal(calls, 0);
});

test('provider statuses separate explicit retryable rejection from ambiguous outcomes', () => {
  assert.equal(providerFailureForStatus(429), 'provider_retryable');
  assert.equal(providerFailureForStatus(403), 'provider_rejected');
  for (const status of [408, 500, 502, 503, 599, undefined]) assert.equal(providerFailureForStatus(status), 'provider_ambiguous');
});

test('provider JSON response reader cancels an oversized stream before reading the whole body', async () => {
  let chunksRead = 0;
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) {
      chunksRead += 1;
      controller.enqueue(new Uint8Array(8192));
    },
    cancel() { cancelled = true; },
  });
  await assert.rejects(readBoundedProviderJson(new Response(body), { maxBytes: 1024 }),
    (error) => error instanceof PortalDeliveryProviderError && error.code === 'provider_ambiguous');
  assert.equal(chunksRead, 1);
  assert.equal(cancelled, true);
});

test('Gmail receipt fits the bounded durable outbox receipt column', async () => {
  const accepted = createGmailPortalDeliveryProvider({
    accessToken: 'synthetic-access-token-for-tests',
    fromAddress: 'claims@example.invalid',
    fetchImpl: async () => new Response(JSON.stringify({ id: 'a'.repeat(194) }), { status: 200 }),
  });
  const tooLong = createGmailPortalDeliveryProvider({
    accessToken: 'synthetic-access-token-for-tests',
    fromAddress: 'claims@example.invalid',
    fetchImpl: async () => new Response(JSON.stringify({ id: 'a'.repeat(195) }), { status: 200 }),
  });
  assert.equal((await accepted.send({ intentId, kind: 'customer_welcome', destination: 'client@example.invalid', body: 'welcome' })).providerReceipt.length, 200);
  await assert.rejects(tooLong.send({ intentId, kind: 'customer_welcome', destination: 'client@example.invalid', body: 'welcome' }), error => error.code === 'provider_ambiguous');
});
