import test from 'node:test';
import assert from 'node:assert/strict';
import { cancelClaimExportJob, completeClaimExportJob, createClaimExportJob, failClaimExportJob, leaseClaimExportJob, normalizeClaimExportFilters, validateClaimExportJob } from '../src/claim-export-jobs.js';

const tenant = '11111111-1111-4111-8111-111111111111';
const user = '22222222-2222-4222-8222-222222222222';
const membership = '33333333-3333-4333-8333-333333333333';
const worker = '44444444-4444-4444-8444-444444444444';
const jobId = '55555555-5555-4555-8555-555555555555';
const leaseId = '66666666-6666-4666-8666-666666666666';
const exportId = '77777777-7777-4777-8777-777777777777';
const claimId = '88888888-8888-4888-8888-888888888888';
const at = new Date('2026-10-26T12:00:00.000Z');
const base = (filters = {}) => createClaimExportJob({ id: jobId, agencyId: tenant, createdBy: user, membershipId: membership, filters, now: at });
const lease = (job, now = at) => leaseClaimExportJob(job, leaseId, { workerActorId: worker, now });

test('claim export filters accept only paired bounded dates and known filter values', () => {
  assert.deepEqual(normalizeClaimExportFilters({ fromDate: '2026-01-01', toDate: '2026-12-31', lossType: 'wind', region: 'FL' }), {
    fromDate: '2026-01-01', toDate: '2026-12-31', assigneeMembershipId: null, lossType: 'wind', region: 'FL',
  });
  for (const filters of [{ fromDate: '2026-01-01' }, { fromDate: '2026-02-30', toDate: '2026-03-01' },
    { fromDate: '2027-01-01', toDate: '2026-01-01' }, { fromDate: '2025-01-01', toDate: '2026-02-02' },
    { lossType: 'unknown' }, { region: 'Florida' }, { extra: 'hidden' }]) {
    assert.throws(() => normalizeClaimExportFilters(filters));
  }
});

test('claim export jobs move from queued to leased to ready with bounded private artifact metadata', () => {
  const created = base({ region: 'FL' });
  assert.equal(validateClaimExportJob(created), true);
  const leased = lease(created).job;
  const completed = completeClaimExportJob(leased, leaseId, {
    id: exportId, claimIds: [claimId], rowCount: 1, byteSize: 128,
    contentSha256: 'a'.repeat(64), expiresAt: '2026-10-26T13:00:00.000Z',
  }, { now: at }).job;
  assert.equal(completed.status, 'ready');
  assert.equal(completed.exportId, exportId);
  assert.equal(validateClaimExportJob(completed), true);
  assert.deepEqual(completeClaimExportJob(leased, leaseId, {
    id: exportId, claimIds: [claimId], rowCount: 1, byteSize: 128,
    contentSha256: 'a'.repeat(64), expiresAt: '2026-10-26T13:00:00.000Z',
  }, { now: at }).events[0].changes, { status: 'ready', attempt: 1 });
  assert.throws(() => completeClaimExportJob(leased, leaseId, {
    id: exportId, claimIds: [claimId], rowCount: 2, byteSize: 128,
    contentSha256: 'a'.repeat(64), expiresAt: '2026-10-26T13:00:00.000Z',
  }, { now: at }));
});

test('claim export leases are due-time, tenant-bound, attempt-bounded, and recoverable after expiry', () => {
  const waiting = base();
  assert.throws(() => leaseClaimExportJob(waiting, leaseId, { workerActorId: worker, now: new Date(at.valueOf() - 1) }));
  const first = lease(waiting).job;
  assert.equal(first.attempts, 1);
  assert.throws(() => completeClaimExportJob(first, '99999999-9999-4999-8999-999999999999', {}, { now: at }));
  const reclaimed = leaseClaimExportJob(first, '99999999-9999-4999-8999-999999999999', { workerActorId: worker, now: new Date(at.valueOf() + 300_000) }).job;
  assert.equal(reclaimed.attempts, 2);
  assert.equal(reclaimed.status, 'processing');
});

test('transient failures retry with bounded exponential delay; permanent scope failure is terminal', () => {
  const leased = lease(base()).job;
  const retry = failClaimExportJob(leased, leaseId, 'storage_unavailable', { now: at }).job;
  assert.equal(retry.status, 'queued');
  assert.equal(retry.availableAt, '2026-10-26T12:00:15.000Z');
  const terminalLease = leaseClaimExportJob(retry, '99999999-9999-4999-8999-999999999999', { workerActorId: worker, now: new Date(at.valueOf() + 15_000) }).job;
  const failed = failClaimExportJob(terminalLease, '99999999-9999-4999-8999-999999999999', 'permission_changed', { now: new Date(at.valueOf() + 15_000) }).job;
  assert.equal(failed.status, 'failed');
  assert.equal(failed.failureCode, 'permission_changed');
  const noRows = failClaimExportJob(lease(base()).job, leaseId, 'no_rows', { now: at }).job;
  assert.equal(noRows.status, 'failed');
  assert.equal(noRows.failureCode, 'no_rows');
});

test('only queued jobs can be cancelled by their requester or export manager', () => {
  const queued = base();
  const context = { agencyId: tenant, actor: { id: user }, permissions: ['claims.read'] };
  assert.throws(() => cancelClaimExportJob(queued, { ...context, agencyId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }), error => error.status === 404);
  assert.throws(() => cancelClaimExportJob(queued, { ...context, permissions: [] }), error => error.status === 403);
  assert.throws(() => cancelClaimExportJob(queued, { ...context, actor: { id: worker } }), error => error.status === 403);
  assert.equal(cancelClaimExportJob(queued, context, { now: at }).job.status, 'cancelled');
  assert.throws(() => cancelClaimExportJob(lease(queued).job, context, { now: at }), error => error.status === 409);
});
