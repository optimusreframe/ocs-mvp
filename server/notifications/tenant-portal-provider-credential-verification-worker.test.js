import assert from 'node:assert/strict';
import test from 'node:test';
import { createTenantPortalProviderCredentialVerificationWorker } from './tenant-portal-provider-credential-verification-worker.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const otherAgencyId = '22222222-2222-4222-8222-222222222222';
const verificationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const jobId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const leaseToken = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function evidence(status = 'verified') {
  return Object.freeze({
    agencyId,
    provider: 'gmail',
    credentialVersion: 'synthetic-credential-v4',
    credentialRowVersion: 8,
    status,
    secretVersionCount: status === 'verified' ? 2 : 1,
    activationPermitted: false,
    checkedAt: '2026-11-02T17:00:00.000Z',
  });
}

function persisted(id, result = 'verified') {
  return {
    verificationId: id,
    provider: 'gmail',
    credentialVersion: 'synthetic-credential-v4',
    result,
    credentialStatus: result === 'verified' ? 'active' : 'awaiting_verification',
    credentialRowVersion: 9,
    recordedAt: '2026-11-02T17:00:01.000Z',
  };
}

function worker({ preflight = async () => evidence(), record = async ({ verificationId: id, verification }) => persisted(id, verification.status), timeoutMs = 100 } = {}) {
  const calls = { preflight: [], record: [] };
  const service = createTenantPortalProviderCredentialVerificationWorker({
    preflight: { verify: async (request) => { calls.preflight.push(request); return preflight(request); } },
    verificationRepository: { recordForJob: async (request) => { calls.record.push(request); return record(request); } },
    timeoutMs,
  });
  return { service, calls };
}

function run(service, options = {}) {
  return service.run({ agencyId, provider: 'gmail', jobId, leaseToken, verificationId, ...options });
}

test('one-shot worker chains preflight and persistence, returning only minimized result metadata', async () => {
  const { service, calls } = worker();
  const result = await run(service);
  assert.deepEqual(result, {
    verificationId, provider: 'gmail', credentialVersion: 'synthetic-credential-v4', result: 'verified',
    credentialStatus: 'active', credentialRowVersion: 9, recordedAt: '2026-11-02T17:00:01.000Z', activationPermitted: false,
  });
  assert.equal(calls.preflight.length, 1);
  assert.equal(calls.record.length, 1);
  assert.deepEqual(calls.record[0].verification, evidence());
  assert.equal(JSON.stringify(result).includes('secret'), false);
});

test('a failed provider probe persists evidence but never activates the credential', async () => {
  const failedEvidence = evidence('failed');
  const { service } = worker({ preflight: async () => failedEvidence });
  const result = await run(service);
  assert.equal(result.result, 'failed');
  assert.equal(result.credentialStatus, 'awaiting_verification');
  assert.equal(result.activationPermitted, false);
});

test('caller cancellation aborts the injected preflight and does not persist evidence', async () => {
  const { service, calls } = worker({ preflight: async ({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('private adapter detail')), { once: true });
  }) });
  const controller = new AbortController();
  const pending = run(service, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, (error) => {
    assert.equal(error.code, 'PORTAL_PROVIDER_VERIFICATION_ABORTED');
    assert.equal(error.stage, 'preflight');
    assert.equal(error.message.includes('private adapter detail'), false);
    return true;
  });
  assert.equal(calls.record.length, 0);
});

test('global timeout during persistence retains only minimized evidence for same-ID safe replay', async () => {
  let firstCalls = 0;
  const seenEvidence = [];
  const { service, calls } = worker({ timeoutMs: 100, record: async ({ verificationId: id, verification }) => {
    seenEvidence.push(verification);
    firstCalls += 1;
    if (firstCalls === 1) await new Promise((resolve) => setTimeout(resolve, 130));
    return persisted(id, verification.status);
  } });
  await assert.rejects(run(service), (error) => {
    assert.equal(error.code, 'PORTAL_PROVIDER_VERIFICATION_TIMED_OUT');
    assert.equal(error.verificationId, verificationId);
    assert.equal(error.stage, 'persistence');
    return true;
  });
  await new Promise((resolve) => setTimeout(resolve, 40));
  const replay = await run(service);
  assert.equal(replay.credentialStatus, 'active');
  assert.equal(calls.preflight.length, 1, 'retry reuses the exact minimized evidence and does not repeat a provider probe');
  assert.equal(calls.record.length, 2);
  assert.deepEqual(seenEvidence[0], seenEvidence[1]);
});

test('same-ID concurrent requests are coalesced and cannot cross agency/provider scope', async () => {
  let release;
  const { service, calls } = worker({ preflight: async () => new Promise((resolve) => { release = () => resolve(evidence()); }) });
  const first = run(service);
  const replay = run(service);
  assert.equal(first, replay);
  assert.throws(() => run(service, { agencyId: otherAgencyId }), (error) => {
    assert.equal(error.code, 'PORTAL_PROVIDER_VERIFICATION_REPLAY_CONFLICT');
    return true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  release();
  await first;
  assert.equal(calls.preflight.length, 1);
  assert.equal(calls.record.length, 1);
});

test('malformed inputs and unsafe evidence fail closed without raw errors', async () => {
  let records = 0;
  const { service } = worker({ preflight: async () => ({ ...evidence(), activationPermitted: true }), record: async () => { records += 1; return persisted(verificationId); } });
  assert.throws(() => run(service, { agencyId: 'bad' }), TypeError);
  assert.throws(() => run(service, { provider: 'smtp' }), TypeError);
  assert.throws(() => run(service, { verificationId: 'not-an-id' }), TypeError);
  assert.throws(() => service.run({ agencyId, provider: 'gmail', verificationId }), TypeError, 'a lease is required before any provider probe');
  await assert.rejects(run(service), (error) => {
    assert.equal(error.code, 'PORTAL_PROVIDER_VERIFICATION_UNAVAILABLE');
    assert.equal(error.stage, 'preflight');
    return true;
  });
  assert.equal(records, 0);
});
