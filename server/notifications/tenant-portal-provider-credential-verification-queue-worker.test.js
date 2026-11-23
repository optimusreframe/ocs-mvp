import assert from 'node:assert/strict';
import test from 'node:test';
import { createTenantPortalProviderCredentialVerificationQueueWorker } from './tenant-portal-provider-credential-verification-queue-worker.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const jobId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const leaseToken = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const verificationId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const lease = { agencyId, jobId, provider: 'gmail', credentialVersion: 'synthetic-v1', credentialRowVersion: 1,
  attemptCount: 1, leaseActorId: '00000000-0000-4000-8000-000000000021', leaseToken,
  leaseExpiresAt: '2026-11-02T17:01:00.000Z', verificationId };
const observationKeys = new Set(['eventType', 'status', 'provider', 'result', 'stage']);

function assertObservationContract(event) {
  assert.equal(event.eventType, 'portal.provider_credential_verification');
  assert.ok(['idle', 'stopped', 'completed', 'failed', 'interrupted'].includes(event.status));
  assert.ok(Object.keys(event).every((key) => observationKeys.has(key)));
  if (event.provider !== undefined) assert.ok(['gmail', 'vonage'].includes(event.provider));
  if (event.result !== undefined) assert.ok(['verified', 'failed'].includes(event.result));
  if (event.stage !== undefined) assert.ok(['lease', 'preflight', 'completion'].includes(event.stage));
  if (event.status === 'completed') assert.ok(event.provider && event.result);
  if (['failed', 'interrupted'].includes(event.status)) assert.ok(event.stage);
}

test('queue worker leases, probes injected evidence, records under that lease, and completes the same job', async () => {
  const calls = [];
  const observations = [];
  let observationMutationRejected = false;
  const worker = createTenantPortalProviderCredentialVerificationQueueWorker({
    jobRepository: {
      lease: async (request) => { calls.push(['lease', request]); return lease; },
      complete: async (request) => { calls.push(['complete', request]); return {
        jobId, status: 'completed', provider: 'gmail', result: 'verified', credentialRowVersion: 2,
      }; },
    },
    preflight: { verify: async (request) => {
      calls.push(['preflight', request]);
      return { agencyId, provider: 'gmail', credentialVersion: 'synthetic-v1', credentialRowVersion: 1,
        status: 'verified', secretVersionCount: 2, activationPermitted: false, checkedAt: '2026-11-02T17:00:00.000Z' };
    } },
    verificationRepository: { recordForJob: async (request) => {
      calls.push(['record', request]);
      return { verificationId, provider: 'gmail', credentialVersion: 'synthetic-v1', result: 'verified',
        credentialStatus: 'active', credentialRowVersion: 2, recordedAt: '2026-11-02T17:00:01.000Z' };
    } },
  });
  const result = await worker.run({ agencyId, onResult: (event) => {
    observations.push(event);
    try { event.status = 'failed'; } catch { observationMutationRejected = true; }
    throw new Error('observer failure must not alter completed work');
  } });
  assert.equal(result.status, 'completed');
  assert.equal(result.job.jobId, jobId);
  assert.equal(result.evidence.activationPermitted, false);
  assert.deepEqual(calls.map(([stage]) => stage), ['lease', 'preflight', 'record', 'complete']);
  assert.deepEqual(calls[2][1], {
    agencyId, jobId, leaseToken, verificationId,
    verification: {
      agencyId, provider: 'gmail', credentialVersion: 'synthetic-v1', credentialRowVersion: 1,
      status: 'verified', secretVersionCount: 2, activationPermitted: false, checkedAt: '2026-11-02T17:00:00.000Z',
    },
  });
  assert.deepEqual(calls[3][1], { agencyId, jobId, leaseToken, verificationId });
  assert.deepEqual(observations, [{
    eventType: 'portal.provider_credential_verification', status: 'completed', provider: 'gmail', result: 'verified',
  }]);
  observations.forEach(assertObservationContract);
  assert.equal(Object.isFrozen(observations[0]), true);
  assert.equal(observationMutationRejected, true);
  assert.equal(result.status, 'completed', 'observer mutation/failure must not change the completed worker result');
  assert.doesNotMatch(JSON.stringify(observations), /agencyId|jobId|leaseToken|verificationId|credentialVersion/);
});

test('queue worker returns idle without running provider preflight when there is no job', async () => {
  let probes = 0;
  const observations = [];
  const worker = createTenantPortalProviderCredentialVerificationQueueWorker({
    jobRepository: { lease: async () => null, complete: async () => assert.fail('no job must not complete') },
    preflight: { verify: async () => { probes += 1; } },
    verificationRepository: { recordForJob: async () => assert.fail('no job must not record') },
  });
  assert.deepEqual(await worker.run({ agencyId, onResult: (event) => observations.push(event) }), { status: 'idle', agencyId });
  assert.equal(probes, 0);
  assert.deepEqual(observations, [{ eventType: 'portal.provider_credential_verification', status: 'idle' }]);
  observations.forEach(assertObservationContract);
});

test('queue worker absorbs asynchronous observer rejection after completing the verification job',async()=>{
  let completed=0;
  const worker=createTenantPortalProviderCredentialVerificationQueueWorker({
    jobRepository:{lease:async()=>lease,complete:async()=>{completed++;return{jobId,status:'completed',provider:'gmail',result:'verified',credentialRowVersion:2};}},
    preflight:{verify:async()=>({agencyId,provider:'gmail',credentialVersion:'synthetic-v1',credentialRowVersion:1,status:'verified',secretVersionCount:1,activationPermitted:false,checkedAt:'2026-11-02T17:00:01.000Z'})},
    verificationRepository:{recordForJob:async()=>({verificationId,provider:'gmail',credentialVersion:'synthetic-v1',result:'verified',credentialStatus:'active',credentialRowVersion:2,recordedAt:'2026-11-02T17:00:02.000Z'})},
  });
  const result=await worker.run({agencyId,onResult:async()=>{throw new Error('synthetic async observer failure');}});
  assert.equal(result.status,'completed');assert.equal(completed,1);
});

test('queue worker does not lease or probe when shutdown is already requested', async () => {
  const controller = new AbortController();
  controller.abort();
  let leases = 0;
  const observations = [];
  const worker = createTenantPortalProviderCredentialVerificationQueueWorker({
    jobRepository: {
      lease: async () => { leases += 1; return lease; },
      complete: async () => assert.fail('stopped worker must not complete a job'),
    },
    preflight: { verify: async () => assert.fail('stopped worker must not probe') },
    verificationRepository: { recordForJob: async () => assert.fail('stopped worker must not record evidence') },
  });
  assert.deepEqual(await worker.run({ agencyId, signal: controller.signal, onResult: (event) => observations.push(event) }), { status: 'stopped', agencyId });
  assert.equal(leases, 0);
  assert.deepEqual(observations, [{ eventType: 'portal.provider_credential_verification', status: 'stopped' }]);
  observations.forEach(assertObservationContract);
});

test('worker failure observation contains only a fixed stage and no raw errors or identifiers', async () => {
  const observations = [];
  const worker = createTenantPortalProviderCredentialVerificationQueueWorker({
    jobRepository: { lease: async () => lease, complete: async () => assert.fail('failed preflight must not complete') },
    preflight: { verify: async () => { throw Object.assign(new Error('provider token and customer@example.invalid'), { code: 'PROVIDER_RAW_ERROR' }); } },
    verificationRepository: { recordForJob: async () => assert.fail('failed preflight must not persist') },
  });
  await assert.rejects(worker.run({ agencyId, onResult: (event) => observations.push(event) }), {
    code: 'PORTAL_PROVIDER_VERIFICATION_UNAVAILABLE',
  });
  assert.deepEqual(observations, [{
    eventType: 'portal.provider_credential_verification', status: 'failed', provider: 'gmail', stage: 'preflight',
  }]);
  observations.forEach(assertObservationContract);
  assert.doesNotMatch(JSON.stringify(observations), /agencyId|jobId|leaseToken|verificationId|token|customer|PROVIDER_RAW_ERROR/);
});

test('lease and completion failures preserve the closed observation field and value contract', async () => {
  const failureCases = [
    {
      stage: 'lease',
      jobRepository: { lease: async () => { throw new Error('postgres://private-host/provider-secret'); }, complete: async () => assert.fail('lease failure must not complete') },
      preflight: { verify: async () => assert.fail('lease failure must not probe') },
      verificationRepository: { recordForJob: async () => assert.fail('lease failure must not record') },
      expected: { eventType: 'portal.provider_credential_verification', status: 'failed', stage: 'lease' },
    },
    {
      stage: 'completion',
      jobRepository: { lease: async () => lease, complete: async () => { throw new Error('raw Vonage response and private customer@example.invalid'); } },
      preflight: { verify: async () => ({ agencyId, provider: 'gmail', credentialVersion: 'synthetic-v1', credentialRowVersion: 1,
        status: 'verified', secretVersionCount: 2, activationPermitted: false, checkedAt: '2026-11-02T17:00:00.000Z' }) },
      verificationRepository: { recordForJob: async () => ({ verificationId, provider: 'gmail', credentialVersion: 'synthetic-v1',
        result: 'verified', credentialStatus: 'active', credentialRowVersion: 2, recordedAt: '2026-11-02T17:00:01.000Z' }) },
      expected: { eventType: 'portal.provider_credential_verification', status: 'failed', provider: 'gmail', stage: 'completion' },
    },
  ];
  for (const item of failureCases) {
    const observations = [];
    const worker = createTenantPortalProviderCredentialVerificationQueueWorker(item);
    await assert.rejects(worker.run({ agencyId, onResult: (event) => observations.push(event) }));
    assert.deepEqual(observations, [item.expected], `${item.stage} failure must keep the same closed event contract`);
    observations.forEach(assertObservationContract);
    assert.doesNotMatch(JSON.stringify(observations), /agencyId|jobId|leaseToken|verificationId|private-host|provider-secret|Vonage response|customer/);
  }
});

test('shutdown racing with lease acquisition leaves the job uncompleted for fenced expiry recovery', async () => {
  const controller = new AbortController();
  const calls = [];
  const observations = [];
  const worker = createTenantPortalProviderCredentialVerificationQueueWorker({
    jobRepository: {
      lease: async () => { calls.push('lease'); controller.abort(); return lease; },
      complete: async () => { calls.push('complete'); return assert.fail('aborted job must not complete'); },
    },
    preflight: { verify: async () => { calls.push('preflight'); return assert.fail('aborted job must not probe'); } },
    verificationRepository: { recordForJob: async () => { calls.push('record'); return assert.fail('aborted job must not record'); } },
  });
  await assert.rejects(worker.run({ agencyId, signal: controller.signal, onResult: (event) => observations.push(event) }), { code: 'PORTAL_PROVIDER_VERIFICATION_ABORTED' });
  assert.deepEqual(calls, ['lease']);
  assert.deepEqual(observations, [{
    eventType: 'portal.provider_credential_verification', status: 'interrupted', provider: 'gmail', stage: 'preflight',
  }]);
  observations.forEach(assertObservationContract);
});

test('queue worker rejects mismatched job evidence and never claims successful completion', async () => {
  const worker = createTenantPortalProviderCredentialVerificationQueueWorker({
    jobRepository: {
      lease: async () => lease,
      complete: async () => ({ jobId, status: 'completed', provider: 'vonage', result: 'failed', credentialRowVersion: 2 }),
    },
    preflight: { verify: async () => ({ agencyId, provider: 'gmail', credentialVersion: 'synthetic-v1',
      credentialRowVersion: 1, status: 'verified', secretVersionCount: 2, activationPermitted: false,
      checkedAt: '2026-11-02T17:00:00.000Z' }) },
    verificationRepository: { recordForJob: async () => ({ verificationId, provider: 'gmail', credentialVersion: 'synthetic-v1',
      result: 'verified', credentialStatus: 'active', credentialRowVersion: 2, recordedAt: '2026-11-02T17:00:01.000Z' }) },
  });
  await assert.rejects(worker.run({ agencyId }), /completion is inconsistent/);
});
