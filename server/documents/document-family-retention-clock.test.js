import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createDocumentFamilyRetentionClock as createClock } from './document-family-retention-clock.js';
import { fixture, agency, document, stamp, rehash } from './document-family-disposition-test-fixture.js';
import { createDocumentFamilyDispositionPlan as plan } from './document-family-disposition-plan.js';
import { createDocumentFamilyAuthorizationTerms as createTerms } from './document-family-authorization-model.js';
import { createDocumentFamilyInventorySnapshot as snap } from './document-family-retention-inventory.js';

const id = n => 'a2234000-1111-4111-8111-' + String(n).padStart(12, '0');
const keys = generateKeyPairSync('ed25519'), otherKeys = generateKeyPairSync('ed25519');
function terms({ start = '2026-11-18T00:00:00.123456Z', days = 1 } = {}) {
  const input = fixture(), inventory = input.inventory.inventory;
  inventory.policy.retentionDays = days;
  inventory.archiveEvidence.latestFact.observedAt = start;
  inventory.archiveEvidence.archiveTransitionObservedAt = start;
  rehash(input);
  const p = plan(input), policy = inventory.policy;
  return createTerms({ dispositionInput: input,
    planRecord: { kind: 'ocs-document-family-disposition-record-v1', private: true, executionAllowed: false, id: id(1), agencyId: agency, documentId: document,
      recordedActorId: '00000000-0000-4000-8000-000000000019', recordedAt: start, planCurrent: true, plan: p },
    blobPolicy: { ...policy, agencyId: agency, dataClass: 'document_blob', current: true },
    metadataPolicy: { agencyId: agency, draftId: id(2), approvalId: id(3), dataClass: 'document_metadata', policyVersion: 1, retentionDays: days + 1, hasLegalBasis: true, approved: true, current: true },
    intent: { planId: id(1), planFingerprint: p.planFingerprint, terminalKind: 'archive_transition', terminalFactId: inventory.archiveEvidence.latestFact.id,
      blobPolicyApprovalId: policy.approvalId, metadataPolicyApprovalId: id(3), disposition: 'preserve_existing_lineage' } });
}
const runtime = () => ({ agencyId: agency, deploymentId: id(4), workerKind: 'document-blob-retention', workerRuntimeId: id(5), deploymentGeneration: 1, leaseId: id(6), generation: 1, leaseDurationMs: 30000 });
const encode = v => Buffer.from(JSON.stringify(snap(v).inventory));
function envelope(challenge, { observedAt = '2026-11-19T00:00:00.123456Z', uncertaintyMicros = 0, mutate = () => {}, privateKey = keys.privateKey, transform = x => x } = {}) {
  const v = structuredClone({ ...challenge, kind: 'ocs-document-family-retention-clock-response-v1', observedAt, uncertaintyMicros });
  mutate(v);
  const payload = transform(encode(v));
  return { keyId: 'test-clock', payload, signature: sign(null, payload, privateKey) };
}
function harness(options = {}) {
  let now = 0n, live = true, leaseCurrent = true;
  const calls = [], runtimeCalls = [];
  const config = { agencyId: agency, authorityId: 'synthetic-clock-authority', resourceId: 'synthetic:tenant-clock', trustedPublicKeys: new Map([['test-clock', keys.publicKey]]),
    current: () => live, monotonicNow: () => now, maxRoundTripMs: 100, maxSampleAgeMs: 1000, maxUncertaintyMicros: 10,
    readSignedTime: async (c, o) => { calls.push([c, o]); return envelope(c); },
    assertRuntimeLeaseCurrent: async (l, o) => { runtimeCalls.push([l, o]); return leaseCurrent; }, ...options };
  const clock = createClock(config);
  const input = { reservationId: id(7), consumeEventId: id(8), terms: terms(), runtimeLease: runtime() };
  const expected = { reservationId: input.reservationId, consumeEventId: input.consumeEventId, termsFingerprint: input.terms.termsFingerprint, runtimeLease: input.runtimeLease };
  return { clock, config, input, expected, calls, runtimeCalls, setNow: v => { now = v; }, setLive: v => { live = v; }, setRuntime: v => { leaseCurrent = v; } };
}
const rejects = (promise, code) => assert.rejects(promise, e => e.code === 'DOCUMENT_FAMILY_CLOCK_' + code && e.message === 'Document family retention time is unavailable.');

test('fresh signed time uses the exact terms threshold and is only a frozen observation', async () => {
  const h = harness(), token = await h.clock.sample(h.input), observation = await h.clock.check(token, h.expected);
  assert.deepEqual(Object.keys(token), ['kind']); assert.ok(Object.isFrozen(token));
  assert.equal(observation.lowerBoundAt, h.input.terms.blobEligibleCandidateAt);
  assert.equal(observation.blobThresholdReached, true); assert.equal(observation.metadataReviewThresholdReached, false);
  for (const k of ['executionAllowed', 'effectAuthorization', 'metadataErasureAllowed']) assert.equal(observation[k], false);
  assert.ok(Object.isFrozen(observation.scope.runtimeLease)); assert.equal(h.calls.length, 1); assert.equal(h.runtimeCalls.length, 3);
  assert.equal(observation.scope.consumeEventId, h.input.consumeEventId); assert.equal(observation.scope.termsFingerprint, h.input.terms.termsFingerprint);
  assert.ok(!JSON.stringify(observation).includes('signature')); assert.ok(!JSON.stringify(observation).includes('nonce'));
  assert.match(h.calls[0][0].nonce, /^[a-f0-9]{64}$/); assert.ok(Object.isFrozen(h.calls[0][0].scope));
  assert.ok(h.calls[0][1].signal instanceof AbortSignal);
});

test('one microsecond of signed uncertainty prevents premature retention eligibility', async () => {
  const h = harness({ readSignedTime: async c => envelope(c, { uncertaintyMicros: 1 }) });
  const token = await h.clock.sample(h.input), o = await h.clock.check(token, h.expected);
  assert.equal(o.lowerBoundAt, '2026-11-19T00:00:00.123455Z'); assert.equal(o.blobThresholdReached, false);
  h.setNow(900000000n); assert.equal((await h.clock.check(token, h.expected)).blobThresholdReached, false);
});

test('independent metadata threshold may be reached without granting metadata erasure', async () => {
  const h = harness({ readSignedTime: async c => envelope(c, { observedAt: '2026-11-20T00:00:00.123457Z', uncertaintyMicros: 1 }) });
  const o = await h.clock.check(await h.clock.sample(h.input), h.expected);
  assert.equal(o.metadataReviewThresholdReached, true); assert.equal(o.metadataErasureAllowed, false);
});

test('scope, nonce, resource, authority and protocol are authenticated exact challenge fields', async () => {
  for (const mutate of [v => v.nonce = '0'.repeat(64), v => v.scope.reservationId = id(99), v => v.scope.consumeEventId = id(99),
    v => v.scope.documentId = id(99), v => v.scope.agencyId = id(99), v => v.scope.termsFingerprint = '0'.repeat(64),
    v => v.scope.runtimeLease.generation++, v => v.scope.runtimeLease.leaseId = id(99), v => v.resourceId = 'other', v => v.authorityId = 'other',
    v => v.kind = 'other', v => v.executionAllowed = true]) {
    const h = harness({ readSignedTime: async c => envelope(c, { mutate }) }); await rejects(h.clock.sample(h.input), 'INVALID');
  }
});

test('each request has a fresh nonce and a prior signed response cannot be replayed', async () => {
  let old, first;
  const h = harness({ readSignedTime: async c => { first ??= c.nonce; return old ??= envelope(c); } });
  await h.clock.sample(h.input); await rejects(h.clock.sample(h.input), 'INVALID'); assert.ok(first);
});

test('foreign signature, unknown pin, modified bytes and alternate JSON encodings fail', async () => {
  for (const response of [c => envelope(c, { privateKey: otherKeys.privateKey }), c => ({ ...envelope(c), keyId: 'unknown' }),
    c => { const e = envelope(c); e.signature[0] ^= 1; return e; },
    c => envelope(c, { transform: b => Buffer.from(' ' + b) }),
    c => envelope(c, { transform: b => Buffer.from(b.toString().replace('{', '{"kind":"duplicate",')) }),
    c => envelope(c, { transform: () => Buffer.from([0xff, 0xfe]) }),
    c => envelope(c, { transform: () => Buffer.alloc(8193, 'x') })]) {
    const h = harness({ readSignedTime: async c => response(c) }); await assert.rejects(h.clock.sample(h.input));
  }
});

test('invalid timestamps, noncanonical UTC and excessive uncertainty never mint a sample', async () => {
  for (const observedAt of ['2026-02-30T00:00:00.000000Z', '2026-11-19T00:00:60.000000Z', '2026-11-19T00:00:00.1234567Z',
    '2026-11-19T00:00:00.123456+00:00', '2026-11-19T00:00:00Z', '0000-01-01T00:00:00.000000Z']) {
    const h = harness({ readSignedTime: async c => envelope(c, { observedAt }) }); await rejects(h.clock.sample(h.input), 'INVALID');
  }
  for (const uncertaintyMicros of [-1, 11, 0.5, '1', null]) {
    const h = harness({ readSignedTime: async c => envelope(c, { uncertaintyMicros }) }); await rejects(h.clock.sample(h.input), 'INVALID');
  }
  const h = harness({ readSignedTime: async c => envelope(c, { observedAt: '0001-01-01T00:00:00.000000Z', uncertaintyMicros: 1 }) });
  await rejects(h.clock.sample(h.input), 'INVALID');
});

test('negative Unix epoch preserves the last microsecond and calendar boundaries', async () => {
  const h = harness({ readSignedTime: async c => envelope(c, { observedAt: '1969-12-31T23:59:59.999999Z', uncertaintyMicros: 1 }) });
  const o = await h.clock.check(await h.clock.sample(h.input), h.expected);
  assert.equal(o.lowerBoundAt, '1969-12-31T23:59:59.999998Z'); assert.equal(o.blobThresholdReached, false);
});

test('configuration requires explicit separate public pins and bounded operational limits', () => {
  const base = harness().config;
  for (const field of ['agencyId', 'authorityId', 'resourceId', 'trustedPublicKeys', 'readSignedTime', 'assertRuntimeLeaseCurrent', 'current', 'maxRoundTripMs', 'maxSampleAgeMs', 'maxUncertaintyMicros']) {
    const config = { ...base }; delete config[field]; assert.throws(() => createClock(config));
  }
  for (const pins of [new Map(), new Map([['bad', keys.privateKey]]), new Map([['bad', keys.privateKey.export({ format: 'pem', type: 'pkcs8' })]]),
    new Map([['a', keys.publicKey], ['b', keys.publicKey]]), new Map([['bad', generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey]])]) assert.throws(() => createClock({ ...base, trustedPublicKeys: pins }));
  for (const [k, v] of [['maxRoundTripMs', 0], ['maxRoundTripMs', 30001], ['maxSampleAgeMs', 300001], ['maxUncertaintyMicros', -1], ['maxUncertaintyMicros', 60000001]]) assert.throws(() => createClock({ ...base, [k]: v }));
});

test('mutable pin map is captured once and cannot substitute an authority after construction', async () => {
  const pins = new Map([['test-clock', keys.publicKey]]), h = harness({ trustedPublicKeys: pins });
  pins.set('test-clock', otherKeys.publicKey); pins.clear();
  assert.equal((await h.clock.check(await h.clock.sample(h.input), h.expected)).blobThresholdReached, true);
});

test('request and nested terms/lease are captured before the first async dependency', async () => {
  let release, entered;
  const waiting = new Promise(r => { release = r; });
  const ready = new Promise(r => { entered = r; });
  const h = harness({ assertRuntimeLeaseCurrent: async () => { entered(); await waiting; return true; } });
  const input = structuredClone(h.input), pending = h.clock.sample(input); await ready;
  input.reservationId = id(99); input.terms.termsFingerprint = 'f'.repeat(64); input.runtimeLease.generation = 99;
  release(); const token = await pending;
  const observation = await h.clock.check(token, h.expected); assert.equal(observation.scope.reservationId, h.input.reservationId);
});

test('accessors and authority fields on sample inputs/envelopes are rejected without invoking getters', async () => {
  let invoked = 0;
  const h = harness(), input = { ...h.input }; Object.defineProperty(input, 'terms', { enumerable: true, get() { invoked++; return h.input.terms; } });
  await rejects(h.clock.sample(input), 'INVALID'); assert.equal(invoked, 0);
  const leaseInput = structuredClone(h.input); Object.defineProperty(leaseInput.runtimeLease, 'generation', { enumerable: true, get() { invoked++; return 1; } });
  await assert.rejects(h.clock.sample(leaseInput)); assert.equal(invoked, 0);
  const envelopeClock = harness({ readSignedTime: async c => { const e = envelope(c); Object.defineProperty(e, 'payload', { enumerable: true, get() { invoked++; return encode({}); } }); return e; } });
  await rejects(envelopeClock.clock.sample(envelopeClock.input), 'INVALID'); assert.equal(invoked, 0);
  await rejects(h.clock.sample({ ...h.input, executionAllowed: true }), 'INVALID');
});

test('tenant, runtime kind, generation, selectors and tampered terms fail before clock IO', async () => {
  const h = harness();
  for (const mutate of [i => i.runtimeLease.agencyId = id(99), i => i.runtimeLease.workerKind = 'policy-extraction', i => i.runtimeLease.generation = 0,
    i => i.runtimeLease.leaseDurationMs = 0, i => i.reservationId = 'bad', i => i.consumeEventId = null, i => i.terms.blobEligibleCandidateAt = stamp]) {
    const i = structuredClone(h.input); mutate(i); await assert.rejects(h.clock.sample(i));
  }
  assert.equal(h.calls.length, 0);
});

test('opaque tokens require exact provenance and cannot be reconstructed from observed JSON', async () => {
  const h = harness(), token = await h.clock.sample(h.input), other = harness();
  for (const fake of [{}, structuredClone(token), JSON.parse(JSON.stringify(token)), await other.clock.sample(other.input)]) await rejects(h.clock.check(fake, h.expected), 'INVALID');
  const o = await h.clock.check(token, h.expected); await rejects(h.clock.check(o, h.expected), 'INVALID');
  for (const change of [{ reservationId: id(99) }, { consumeEventId: id(99) }, { termsFingerprint: 'f'.repeat(64) }, { runtimeLease: { ...runtime(), generation: 2 } }]) await rejects(h.clock.check(token, { ...h.expected, ...change }), 'INVALID');
});

test('runtime source is rechecked before clock IO, after response, and on every observation', async () => {
  const h = harness(); h.setRuntime(false); await rejects(h.clock.sample(h.input), 'CONTEXT_CHANGED'); assert.equal(h.calls.length, 0);
  h.setRuntime(true); const token = await h.clock.sample(h.input); h.setRuntime(false); await rejects(h.clock.check(token, h.expected), 'CONTEXT_CHANGED');
  let n = 0;
  const revoked = harness({ assertRuntimeLeaseCurrent: async () => ++n === 1 }); await rejects(revoked.clock.sample(revoked.input), 'CONTEXT_CHANGED');
  const truthy = harness({ assertRuntimeLeaseCurrent: async () => ({ current: true }) }); await rejects(truthy.clock.sample(truthy.input), 'CONTEXT_CHANGED');
});

test('current retirement and disposal invalidate returned and in-flight samples', async () => {
  const h = harness(), token = await h.clock.sample(h.input); h.setLive(false); await rejects(h.clock.check(token, h.expected), 'CONTEXT_CHANGED');
  h.setLive(true); h.clock.dispose(); await rejects(h.clock.check(token, h.expected), 'CONTEXT_CHANGED'); await rejects(h.clock.sample(h.input), 'CONTEXT_CHANGED');
  let release, enter;
  const ready = new Promise(r => { enter = r; }), waiting = new Promise(r => { release = r; });
  const delayed = harness({ readSignedTime: async c => { enter(); await waiting; return envelope(c); } });
  const pending = delayed.clock.sample(delayed.input); await ready; delayed.clock.dispose(); release(); await rejects(pending, 'CONTEXT_CHANGED');
});

test('age includes authority roundtrip and later runtime recheck; no refresh from check', async () => {
  let authorityCalls = 0;
  const h = harness({ readSignedTime: async c => { authorityCalls++; h.setNow(50000000n); return envelope(c); } });
  const token = await h.clock.sample(h.input); h.setNow(1000000000n); await h.clock.check(token, h.expected);
  h.setNow(1000000001n); await rejects(h.clock.check(token, h.expected), 'EXPIRED');
  assert.equal(authorityCalls, 1); // Checking freshness does not ask the time authority again.
  let n = 0;
  const delayed = harness({ assertRuntimeLeaseCurrent: async () => { if (++n === 3) delayed.setNow(1000000001n); return true; } });
  await rejects(delayed.clock.check(await delayed.clock.sample(delayed.input), delayed.expected), 'EXPIRED');
});

test('total emission time includes the post-response runtime check and rejects expired responses', async () => {
  let n = 0;
  const h = harness({ assertRuntimeLeaseCurrent: async () => { if (++n === 2) h.setNow(100000001n); return true; } });
  await rejects(h.clock.sample(h.input), 'EXPIRED');
});

test('monotonic rollback or invalid monotonic source retires the whole instance', async () => {
  const h = harness(); h.setNow(100n); const token = await h.clock.sample(h.input); h.setNow(99n);
  await rejects(h.clock.check(token, h.expected), 'CONTEXT_CHANGED'); h.setNow(101n); await rejects(h.clock.check(token, h.expected), 'CONTEXT_CHANGED');
  for (const value of [NaN, -1n, 0]) { const bad = harness({ monotonicNow: () => value }); await rejects(bad.clock.sample(bad.input), 'CONTEXT_CHANGED'); }
});

test('aborted callers stop before IO and revoke in-flight clock response admission', async () => {
  const h = harness(), before = new AbortController(); before.abort(); await rejects(h.clock.sample({ ...h.input, signal: before.signal }), 'ABORTED'); assert.equal(h.calls.length, 0);
  let enter; const ready = new Promise(r => { enter = r; });
  const waiting = harness({ readSignedTime: async () => { enter(); return new Promise(() => {}); } }), controller = new AbortController();
  const pending = waiting.clock.sample({ ...waiting.input, signal: controller.signal }); await ready; controller.abort(); await rejects(pending, 'ABORTED');
});

test('clock and runtime providers ignoring cancellation are bounded and late outcomes never mint a token', async () => {
  let late, calls = 0, adapterSignal;
  const h = harness({ maxRoundTripMs: 5, readSignedTime: (c, { signal }) => { calls++; adapterSignal = signal; return new Promise(resolve => { late = () => resolve(envelope(c)); }); } });
  await rejects(h.clock.sample(h.input), 'TIMEOUT'); assert.equal(adapterSignal.aborted, true); assert.equal(calls, 1); late(); await new Promise(r => setImmediate(r));
  const stalled = harness({ maxRoundTripMs: 5, assertRuntimeLeaseCurrent: async () => new Promise(() => {}) });
  await rejects(stalled.clock.sample(stalled.input), 'TIMEOUT'); assert.equal(stalled.calls.length, 0);
});

test('provider errors cannot expose messages or spoof internal error codes', async () => {
  const h = harness({ readSignedTime: async () => { throw Object.assign(Error('secret provider endpoint and raw response'), { code: 'DOCUMENT_FAMILY_CLOCK_INVALID' }); } });
  await rejects(h.clock.sample(h.input), 'UNAVAILABLE');
});

test('system wall clock cannot advance a retention threshold', async () => {
  const original = Date.now;
  try {
    Date.now = () => Number.MAX_SAFE_INTEGER;
    const h = harness({ readSignedTime: async c => envelope(c, { uncertaintyMicros: 1 }) });
    const o = await h.clock.check(await h.clock.sample(h.input), h.expected);
    assert.equal(o.blobThresholdReached, false); assert.equal(o.lowerBoundAt, '2026-11-19T00:00:00.123455Z');
  } finally { Date.now = original; }
});

test('check captures selectors and runtime generation before async lease validation', async () => {
  let release, enter, block = false;
  const ready = new Promise(r => { enter = r; }), waiting = new Promise(r => { release = r; });
  const h = harness({ assertRuntimeLeaseCurrent: async () => { if (block) { enter(); await waiting; } return true; } });
  const token = await h.clock.sample(h.input), expected = structuredClone(h.expected); block = true;
  const pending = h.clock.check(token, expected); await ready;
  expected.reservationId = id(99); expected.termsFingerprint = 'f'.repeat(64); expected.runtimeLease.generation++;
  release(); assert.equal((await pending).scope.runtimeLease.generation, 1);
});

test('a response queued after abort or a late provider rejection cannot authorize a fresh request', async () => {
  let rejectLate, enter, calls = 0;
  const ready = new Promise(r => { enter = r; }), controller = new AbortController();
  const h = harness({ readSignedTime: async () => { calls++; enter(); return new Promise((_, reject) => { rejectLate = reject; }); } });
  const pending = h.clock.sample({ ...h.input, signal: controller.signal }); await ready; controller.abort();
  await rejects(pending, 'ABORTED'); rejectLate(Error('late raw vendor failure'));
  await new Promise(r => setImmediate(r)); assert.equal(calls, 1);
});

test('default monotonic source works without any application UTC clock', async () => {
  const config = harness().config; delete config.monotonicNow;
  const clock = createClock(config), h = harness();
  const token = await clock.sample(h.input), o = await clock.check(token, h.expected);
  assert.equal(o.blobThresholdReached, true); clock.dispose();
});
