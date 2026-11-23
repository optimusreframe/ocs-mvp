import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import { createPortalProductionClient } from './portal-production-client.js';

const origin = 'https://ocs.example.invalid';
const agencyId = 'd2311000-0000-4000-8000-000000000001';
const credentials = { method: 'claim_zip', claimNumber: 'SYNTHETIC-2312', zipCode: '33101' };
const contact = { method: 'contact_zip_last_name', contact: 'synthetic@example.invalid', zipCode: '33101-1234', lastName: 'Synthetic' };
const flags = { synthetic: false, externalServices: false };
const session = { authenticated: true, ...flags };
const expiresAt = '2030-01-01T00:00:00.000Z';
const channels = [{ channel: 'email', maskedDestination: 's***@e***.invalid' }, { channel: 'sms', maskedDestination: '***1234' }];
const options = { channelSelectionRequired: true, ...flags, channels };
const challenge = { stepUpRequired: true, ...flags, deliveryChannel: 'email', deliveryStatus: 'queued', expiresAt };
const ok = (body, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
function harness(replies = [], onChange) {
  const calls = [];
  const client = createPortalProductionClient({ origin, onChange, fetchImpl: async (url, init) => {
    calls.push({ url, init });
    assert.ok(replies.length, `Unexpected ${init.method} ${url}`);
    const reply = replies.shift();
    return typeof reply === 'function' ? reply(url, init) : reply;
  } });
  return { client, calls, replies };
}
const fresh = (more = [], onChange) => harness([ok({ agencyId }), ok({}, 401), ...more], onChange);
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const rejects = (promise, code) => assert.rejects(promise, failure => failure.code === code);

for (const badOrigin of [undefined, 'http://localhost:4180', 'https://ocs.example.invalid/', 'https://user:pass@ocs.example.invalid', 'https://ocs.example.invalid/#portal', 'javascript:void(0)']) {
  test(`production client refuses noncanonical HTTPS authority ${String(badOrigin)}`, () => {
    assert.throws(() => createPortalProductionClient({ origin: badOrigin }), { code: 'invalid-origin' });
  });
}

test('configuration binds only tenant; missing session permits login without authenticating', async () => {
  const { client, calls } = fresh();
  await client.initialize();
  assert.equal(client.snapshot.status, 'anonymous');
  assert.equal(client.snapshot.agencyId, agencyId);
  assert.deepEqual(client.snapshot.channels, []);
  assert.equal(calls.length, 2);
  assert.throws(() => client.initialize(), { code: 'invalid-state' });
  for (const { url, init } of calls) {
    assert.equal(new URL(url).origin, origin);
    assert.equal(init.credentials, 'same-origin');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    assert.equal(init.referrerPolicy, 'no-referrer');
    assert.deepEqual(init.headers, { accept: 'application/json' });
    assert.equal(init.body, undefined);
  }
});

for (const body of [null, [], {}, { agencyId: agencyId.toUpperCase() }, { agencyId: 'invalid' }, { agencyId, ready: true }, { agencyId, synthetic: true }, { agencyId: ` ${agencyId}` }]) {
  test(`invalid configuration fails closed: ${JSON.stringify(body)}`, async () => {
    const { client, calls } = harness([ok(body)]);
    await rejects(client.initialize(), 'invalid-response');
    assert.equal(client.snapshot.status, 'unavailable');
    assert.equal(client.snapshot.agencyId, null);
    assert.equal(calls.length, 1);
    assert.throws(() => client.chooseChannels(credentials), { code: 'invalid-state' });
  });
}

for (const failureResponse of [ok({}, 503), ok({}, 404), ok({}, 302), new Response('{}', { headers: { 'content-type': 'text/html' } }), new Response('{', { headers: { 'content-type': 'application/json' } })]) {
  test(`configuration transport fails closed (${failureResponse.status}, ${failureResponse.headers.get('content-type')})`, async () => {
    const { client, calls } = harness([failureResponse]);
    await assert.rejects(client.initialize());
    assert.equal(client.snapshot.agencyId, null);
    assert.equal(client.snapshot.status, 'unavailable');
    assert.equal(calls.length, 1);
  });
}

for (const changed of [{ redirected: true }, { url: 'https://foreign.example.invalid/v1/auth/portal/configuration' }, { url: `${origin}/v1/auth/portal/session` }]) {
  test(`redirected or substituted response rejected ${JSON.stringify(changed)}`, async () => {
    const response = ok({ agencyId });
    Object.entries(changed).forEach(([key, value]) => Object.defineProperty(response, key, { value }));
    const { client } = harness([response]);
    await rejects(client.initialize(), 'invalid-response');
    assert.equal(client.snapshot.agencyId, null);
  });
}

test('network errors discard raw details and never fall back to demo agency', async () => {
  const { client, calls } = harness([() => { throw new Error('private synthetic transport diagnostic'); }]);
  await assert.rejects(client.initialize(), failure => failure.code === 'network-error' && !failure.message.includes('private'));
  assert.equal(calls.length, 1);
  assert.equal(client.snapshot.agencyId, null);
});

for (const input of [credentials, contact]) {
  test(`verified channel choice and queued step-up protocol: ${input.method}`, async () => {
    const { client, calls } = fresh([ok(options), ok(challenge), ok({}, 401), ok({ ...session, expiresAt }), ok(null, 204)]);
    await client.initialize();
    const before = client.snapshot.generation;
    await client.chooseChannels(input);
    assert.equal(client.snapshot.status, 'selecting-channel');
    assert.ok(client.snapshot.generation > before);
    assert.deepEqual(client.snapshot.channels, channels);
    assert.ok(Object.isFrozen(client.snapshot.channels[0]));
    assert.equal(client.snapshot.deliveryChannel, undefined);
    for (const channel of ['', undefined, 'fax']) assert.throws(() => client.sendCode(channel), { code: 'invalid-channel' });
    assert.equal(calls.length, 3);
    assert.deepEqual(JSON.parse(calls[2].init.body), input);
    assert.equal(calls[2].url, `${origin}/v1/auth/portal/login/${agencyId}`);
    await client.sendCode('email');
    assert.equal(client.snapshot.status, 'challenge');
    assert.deepEqual(client.snapshot.channels, []);
    assert.deepEqual(JSON.parse(calls[3].init.body), { ...input, deliveryChannel: 'email' });
    assert.throws(() => client.verify('12345'), { code: 'invalid-code' });
    await assert.rejects(client.verify('000000'), { status: 401 });
    assert.equal(client.snapshot.status, 'challenge');
    await client.verify('123456');
    assert.equal(client.snapshot.status, 'authenticated');
    assert.deepEqual(JSON.parse(calls[5].init.body), { code: '123456' });
    assert.equal(JSON.stringify(client.snapshot).includes(input.zipCode), false);
    assert.equal(JSON.stringify(client.snapshot).includes('123456'), false);
    await client.logout();
    assert.equal(client.snapshot.status, 'anonymous');
    assert.equal(calls[6].init.body, undefined);
    assert.equal(calls[6].init.method, 'POST');
  });
}

test('single verified channel is still never selected automatically; empty list sends nothing', async () => {
  for (const list of [[], [channels[1]]]) {
    const { client, calls } = fresh([ok({ ...options, channels: list })]);
    await client.initialize();
    await client.chooseChannels(credentials);
    assert.equal(client.snapshot.status, 'selecting-channel');
    assert.deepEqual(client.snapshot.channels, list);
    assert.throws(() => client.sendCode('email'), { code: 'invalid-channel' });
    assert.equal(calls.length, 3);
  }
});

for (const input of [{ ...credentials, agencyId }, { ...credentials, deliveryChannel: 'sms' }, { ...credentials, zipCode: 33101 }, { ...credentials, claimNumber: '' }, { ...contact, lastName: '' }, { ...contact, contact: 'x' }, { method: 'password' }]) {
  test(`invalid credentials never enter transport ${JSON.stringify(input)}`, async () => {
    const { client, calls } = fresh();
    await client.initialize();
    assert.throws(() => client.chooseChannels(input), { code: 'invalid-credentials' });
    assert.equal(calls.length, 2);
    assert.equal(client.snapshot.status, 'anonymous');
  });
}

for (const invalid of [{ ...options, synthetic: true }, { ...options, demoCode: '123456' }, { ...options, channels: [channels[0], channels[0]] }, { ...options, channels: [{ channel: 'fax', maskedDestination: '***1234' }] }, { ...options, channels: [{ ...channels[0], token: 'hidden' }] }, { ...options, channelSelectionRequired: false }]) {
  test(`channel options reject demo or malformed protocol ${JSON.stringify(invalid)}`, async () => {
    const { client } = fresh([ok(invalid), ok(null, 204)]);
    await client.initialize();
    await rejects(client.chooseChannels(credentials), 'invalid-response');
    assert.equal(client.snapshot.status, 'revocation-required');
    assert.throws(() => client.refreshSession(), { code: 'invalid-state' });
    await client.logout();
    assert.equal(client.snapshot.status, 'anonymous');
  });
}

for (const invalid of [{ ...challenge, synthetic: true }, { ...challenge, demoCode: '123456' }, { ...challenge, deliveryStatus: 'delivered' }, { ...challenge, deliveryChannel: 'sms' }, { ...challenge, expiresAt: 'tomorrow' }]) {
  test(`challenge rejects synthetic, extra fields, wrong channel or delivery status ${JSON.stringify(invalid)}`, async () => {
    const { client } = fresh([ok(options), ok(invalid)]);
    await client.initialize();
    await client.chooseChannels(credentials);
    await rejects(client.sendCode('email'), 'invalid-response');
    assert.equal(client.snapshot.status, 'revocation-required');
    assert.throws(() => client.verify('123456'), { code: 'invalid-state' });
  });
}

for (const invalid of [{ ...session, synthetic: true }, { ...session, externalServices: true }, { ...session, token: 'hidden' }, { ...session, authenticated: false }]) {
  test(`restore rejects unconfirmed or demo sessions ${JSON.stringify(invalid)}`, async () => {
    const { client } = harness([ok({ agencyId }), ok(invalid)]);
    await rejects(client.initialize(), 'invalid-response');
    assert.equal(client.snapshot.status, 'unavailable');
  });
}

test('session refresh redacts confirmation immediately and fails closed on network loss', async () => {
  const wait = deferred();
  const { client } = harness([ok({ agencyId }), ok(session), () => wait.promise]);
  await client.initialize();
  assert.equal(client.snapshot.status, 'authenticated');
  const generation = client.snapshot.generation;
  const refresh = client.refreshSession();
  assert.equal(client.snapshot.status, 'checking-session');
  assert.ok(client.snapshot.generation > generation);
  wait.resolve(ok({}, 503));
  await assert.rejects(refresh, { status: 503 });
  assert.equal(client.snapshot.status, 'unavailable');
});

test('logout drains in-flight step-up, redacts synchronously and revokes after late cookie-producing response', async () => {
  const late = deferred();
  const states = [];
  const { client, calls } = fresh([ok(options), ok(challenge), () => late.promise, ok(null, 204)], state => states.push(state.status));
  await client.initialize(); await client.chooseChannels(credentials); await client.sendCode('email');
  const verifying = client.verify('123456');
  await Promise.resolve();
  assert.throws(() => client.verify('123456'), { code: 'invalid-state' });
  const logout = client.logout();
  assert.equal(logout, client.logout());
  assert.equal(client.snapshot.status, 'signing-out');
  assert.deepEqual(client.snapshot.channels, []);
  assert.equal(calls.length, 5);
  assert.throws(() => client.chooseChannels(credentials), { code: 'invalid-state' });
  late.resolve(ok({ ...session, expiresAt }));
  await verifying;
  await logout;
  assert.equal(calls[5].url, `${origin}/v1/auth/portal/logout`);
  assert.equal(client.snapshot.status, 'anonymous');
  assert.equal(states.includes('authenticated'), false);
});

test('logout during configuration never restores identity or starts a session request', async () => {
  const late = deferred();
  const { client, calls } = harness([() => late.promise, ok(null, 204)]);
  const configuring = client.initialize(); await Promise.resolve();
  const logout = client.logout();
  late.resolve(ok({ agencyId }));
  await configuring; await logout;
  assert.equal(client.snapshot.status, 'unconfigured');
  assert.equal(client.snapshot.agencyId, null);
  assert.equal(calls.length, 2);
});

test('failed logout remains blocked until confirmed retry; render exceptions cannot prevent revocation', async () => {
  const { client, calls } = fresh([ok({}, 503), ok(null, 204)], () => { throw new Error('renderer failed'); });
  await client.initialize();
  await assert.rejects(client.logout(), { status: 503 });
  assert.equal(client.snapshot.status, 'logout-failed');
  for (const action of [() => client.refreshSession(), () => client.chooseChannels(credentials), () => client.initialize()]) assert.throws(action, { code: 'invalid-state' });
  await client.logout();
  assert.equal(client.snapshot.status, 'anonymous');
  assert.equal(calls.length, 4);
});

test('dispose fences late session response and is never reported as confirmed server revocation', async () => {
  const late = deferred();
  const { client, calls } = harness([ok({ agencyId }), () => late.promise]);
  const pending = client.initialize();
  while (calls.length < 2) await new Promise(resolve => setImmediate(resolve));
  client.dispose();
  late.resolve(ok(session));
  await pending;
  assert.equal(client.snapshot.status, 'disposed');
  assert.equal(client.snapshot.agencyId, null);
  assert.equal(calls.length, 2);
  await rejects(client.logout(), 'invalid-state');
});

test('ambiguous step-up transport failure requires revocation, never anonymous retry', async () => {
  const { client } = fresh([ok(options), ok(challenge), () => { throw new Error('lost after cookie'); }]);
  await client.initialize(); await client.chooseChannels(credentials); await client.sendCode('email');
  await rejects(client.verify('123456'), 'network-error');
  assert.equal(client.snapshot.status, 'revocation-required');
  assert.throws(() => client.chooseChannels(credentials), { code: 'invalid-state' });
});

test('actual loopback HTTP to production constructor binds nondemo tenant then denies unavailable delivery', async t => {
  const { createProductionApiFixture } = await import('../server/test/production-database-pool-fixture.js');
  const fixture = await createProductionApiFixture();
  t.after(() => fixture.close());
  const address = new URL(await fixture.app.listen({ host: '127.0.0.1', port: 0 }));
  const calls = [];
  // Test adapter preserves production Host/Origin over loopback HTTP. No browser or TLS evidence.
  const fetchImpl = (url, init) => new Promise((resolve, reject) => {
    calls.push({ url, init });
    const request = http.request({ hostname: '127.0.0.1', port: address.port, path: new URL(url).pathname, method: init.method,
      headers: { ...init.headers, host: new URL(origin).host, ...(init.method === 'POST' ? { origin } : {}) } }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => resolve(new Response(response.statusCode === 204 ? null : Buffer.concat(chunks), { status: response.statusCode, headers: response.headers })));
    });
    request.on('error', reject); request.end(init.body);
  });
  const client = createPortalProductionClient({ origin, fetchImpl });
  await client.initialize();
  assert.equal(client.snapshot.agencyId, fixture.agencyId);
  assert.equal(client.snapshot.status, 'anonymous');
  await assert.rejects(client.chooseChannels(credentials), { status: 503 });
  assert.equal(client.snapshot.status, 'revocation-required');
  await client.logout();
  assert.equal(client.snapshot.status, 'anonymous');
  assert.equal(calls.length, 4);
  assert.equal(calls[2].url, `${origin}/v1/auth/portal/login/${fixture.agencyId}`);
});

for (const invalid of [{ ...session, expiresAt, synthetic: true }, { ...session, expiresAt, demoCode: '123456' }, { ...session }, { ...session, expiresAt: 'invalid' }, { ...session, expiresAt, authenticated: false }]) {
  test(`step-up confirmation rejects ambiguous identity ${JSON.stringify(invalid)}`, async () => {
    const { client } = fresh([ok(options), ok(challenge), ok(invalid)]);
    await client.initialize(); await client.chooseChannels(credentials); await client.sendCode('email');
    await rejects(client.verify('123456'), 'invalid-response');
    assert.equal(client.snapshot.status, 'revocation-required');
  });
}

for (const stage of ['options', 'challenge', 'restore']) {
  test(`late ${stage} response cannot reopen access after logout`, async () => {
    const late = deferred();
    const replies = stage === 'restore' ? [ok({ agencyId }), () => late.promise, ok(null, 204)]
      : [ok({ agencyId }), ok({}, 401), ...(stage === 'challenge' ? [ok(options)] : []), () => late.promise, ok(null, 204)];
    const { client, calls } = harness(replies);
    let pending;
    if (stage === 'restore') {
      pending = client.initialize();
      while (calls.length < 2) await new Promise(resolve => setImmediate(resolve));
    } else {
      await client.initialize();
      if (stage === 'challenge') await client.chooseChannels(credentials);
      pending = stage === 'options' ? client.chooseChannels(credentials) : client.sendCode('email');
      await Promise.resolve();
    }
    const logout = client.logout();
    late.resolve(ok(stage === 'options' ? options : stage === 'challenge' ? challenge : session));
    await pending; await logout;
    assert.equal(client.snapshot.status, 'anonymous');
    assert.deepEqual(client.snapshot.channels, []);
    assert.equal(calls.at(-1).url, `${origin}/v1/auth/portal/logout`);
  });
}

test('mutating caller credentials cannot change the second request after channel choice', async () => {
  const { client, calls } = fresh([ok(options), ok(challenge)]);
  const input = { ...credentials };
  await client.initialize(); await client.chooseChannels(input);
  input.claimNumber = 'OTHER-SYNTHETIC';
  await client.sendCode('email');
  assert.equal(JSON.parse(calls[3].init.body).claimNumber, credentials.claimNumber);
});

test('renderer-triggered logout observes the pending mutation before any cookie-producing response', async () => {
  let client; let logout;
  const late = deferred();
  const h = fresh([ok(options), ok(challenge), () => late.promise, ok(null, 204)], state => {
    if (state.status === 'verifying') logout = client.logout();
  });
  client = h.client;
  await client.initialize(); await client.chooseChannels(credentials); await client.sendCode('email');
  const pending = client.verify('123456');
  await Promise.resolve();
  assert.equal(client.snapshot.status, 'signing-out');
  assert.equal(h.calls.length, 5);
  late.resolve(ok({ ...session, expiresAt }));
  await pending; await logout;
  assert.equal(client.snapshot.status, 'anonymous');
  assert.equal(h.calls[5].url, `${origin}/v1/auth/portal/logout`);
});

test('logout published to renderer is already deduplicated before callback reentry', async () => {
  let client; let nested;
  const h = fresh([ok(null, 204)], state => {
    if (state.status === 'signing-out') nested = client.logout();
  });
  client = h.client;
  await client.initialize();
  const logout = client.logout();
  assert.equal(logout, nested);
  await logout;
  assert.equal(h.calls.length, 3);
});
