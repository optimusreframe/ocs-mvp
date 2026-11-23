import test from 'node:test';
import assert from 'node:assert/strict';
import { cancelPolicyExtractionJob, completePolicyExtractionJob, DomainError, failPolicyExtractionJob, leasePolicyExtractionJob, validatePolicyExtractionJob } from '../src/index.js';

const at = new Date('2026-10-25T12:00:00.000Z');
const workerActorId = '00000000-0000-4000-8000-000000000019';
const job = (overrides = {}) => ({ id: 'job-a', agencyId: 'agency-a', clientId: 'client-a', documentId: 'document-a',
  sourceContentSha256: 'a'.repeat(64), requestedBy: 'user-a', status: 'queued', attempts: 0,
  availableAt: at.toISOString(), leaseActorId: null, leaseToken: null, leaseExpiresAt: null, draftId: null, engine: null, failureCode: null,
  createdAt: at.toISOString(), updatedAt: at.toISOString(), ...overrides });
const context = (actorId = 'user-a', permissions = ['documents.extract']) => ({ agencyId: 'agency-a', actor: { id: actorId }, permissions });
const domainError = (fn, code) => assert.throws(fn, error => error instanceof DomainError && error.code === code);

test('policy extraction job lifecycle leases, completes with verified source and allowlisted engine metadata', () => {
  const leased = leasePolicyExtractionJob(job(), 'lease-a', { workerActorId, now: at, idFactory: () => 'event-lease' });
  assert.equal(leased.job.status, 'processing');
  assert.equal(leased.job.attempts, 1);
  assert.equal(leased.job.leaseToken, 'lease-a');
  assert.equal(leased.job.leaseActorId, workerActorId);
  assert.equal(leased.events[0].actorId, workerActorId);
  assert.equal(validatePolicyExtractionJob(leased.job), true);
  const completed = completePolicyExtractionJob(leased.job, 'lease-a', { draftId: 'draft-a', sourceContentSha256: 'a'.repeat(64),
    engine: { provider: 'openai', model: 'demo-model', version: 'demo-v1' } }, { now: at, idFactory: () => 'event-done' });
  assert.equal(completed.job.status, 'succeeded');
  assert.equal(completed.job.leaseToken, null);
  assert.equal(completed.job.leaseActorId, null);
  assert.equal(completed.events[0].actorId, workerActorId);
  assert.deepEqual(completed.job.engine, { provider: 'openai', model: 'demo-model', version: 'demo-v1' });
  assert.deepEqual(completed.events[0].changes, { status: 'succeeded', attempt: 1, draftId: 'draft-a', engine: completed.job.engine });
  assert.equal(validatePolicyExtractionJob(completed.job), true);
});

test('job completion rejects stale leases, altered sources, and unapproved engines', () => {
  const leased = leasePolicyExtractionJob(job(), 'lease-a', { workerActorId, now: at }).job;
  domainError(() => completePolicyExtractionJob(leased, 'other-lease', { draftId: 'draft-a', sourceContentSha256: 'a'.repeat(64), engine: { provider: 'openai', model: 'x', version: 'v1' } }, { now: at }), 'LEASE_LOST');
  domainError(() => completePolicyExtractionJob(leased, 'lease-a', { draftId: 'draft-a', sourceContentSha256: 'b'.repeat(64), engine: { provider: 'openai', model: 'x', version: 'v1' } }, { now: at }), 'PRECONDITION_FAILED');
  domainError(() => completePolicyExtractionJob(leased, 'lease-a', { draftId: 'draft-a', sourceContentSha256: 'a'.repeat(64), engine: { provider: 'unknown', model: 'x', version: 'v1' } }, { now: at }), 'PRECONDITION_FAILED');
  domainError(() => completePolicyExtractionJob(leased, 'lease-a', { draftId: 'draft-a', sourceContentSha256: 'a'.repeat(64), engine: { provider: 'openai', model: 'x', version: 'v1' } }, { now: new Date('2026-10-25T12:06:00.000Z') }), 'LEASE_EXPIRED');
});

test('leases require a canonical worker actor identity so processing transitions remain attributable', () => {
  domainError(() => leasePolicyExtractionJob(job(), 'lease-a', { now: at }), 'VALIDATION_ERROR');
  domainError(() => leasePolicyExtractionJob(job(), 'lease-a', { workerActorId: 'worker-demo', now: at }), 'VALIDATION_ERROR');
  const leased=leasePolicyExtractionJob(job(), 'lease-a', { workerActorId, now: at });
  assert.equal(leased.job.leaseActorId, workerActorId);
  assert.equal(leased.events[0].actorId, workerActorId);
});

test('retry policy uses bounded backoff and terminal failure codes without retaining provider detail', () => {
  const leased = leasePolicyExtractionJob(job(), 'lease-a', { workerActorId, now: at }).job;
  const retry = failPolicyExtractionJob(leased, 'lease-a', 'timeout', { now: at, idFactory: () => 'event-retry' });
  assert.equal(retry.job.status, 'queued');
  assert.equal(retry.job.failureCode, 'timeout');
  assert.equal(Date.parse(retry.job.availableAt) - at.valueOf(), 15000);
  assert.equal(Object.hasOwn(retry.job, 'providerError'), false);
  const finalAttempt = leasePolicyExtractionJob({ ...retry.job, attempts: 4 }, 'lease-b', { workerActorId, now: new Date(retry.job.availableAt) }).job;
  const failed = failPolicyExtractionJob(finalAttempt, 'lease-b', 'provider_unavailable', { now: new Date(Date.parse(finalAttempt.leaseExpiresAt) - 1), maxAttempts: 5 });
  assert.equal(failed.job.status, 'failed');
  assert.equal(failed.job.failureCode, 'provider_unavailable');
});

test('only queued jobs can be cancelled by requester or manager in the same agency', () => {
  const cancelled = cancelPolicyExtractionJob(job(), context(), { now: at, idFactory: () => 'event-cancel' });
  assert.equal(cancelled.job.status, 'cancelled');
  assert.equal(validatePolicyExtractionJob(cancelled.job), true);
  domainError(() => cancelPolicyExtractionJob(job(), context('other-user'), { now: at }), 'FORBIDDEN');
  domainError(() => cancelPolicyExtractionJob(job(), context('user-a', []), { now: at }), 'FORBIDDEN');
  domainError(() => cancelPolicyExtractionJob(job({ agencyId: 'agency-other' }), context(), { now: at }), 'NOT_FOUND');
  domainError(() => cancelPolicyExtractionJob(job({ status: 'processing', attempts: 1, leaseActorId: workerActorId, leaseToken: 'lease-a', leaseExpiresAt: new Date(at.valueOf() + 60000).toISOString() }), context(), { now: at }), 'PRECONDITION_FAILED');
});

test('job projection invariants reject inconsistent terminal and lease states', () => {
  assert.equal(validatePolicyExtractionJob(job()), true);
  assert.equal(validatePolicyExtractionJob(job({ status: 'processing' })), false);
  assert.equal(validatePolicyExtractionJob(job({ status: 'succeeded', draftId: 'draft-a' })), false);
  assert.equal(validatePolicyExtractionJob(job({ status: 'cancelled' })), false);
});
