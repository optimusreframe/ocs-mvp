import { randomUUID } from 'node:crypto';
import { fail } from './errors.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{64}$/;
const LOSS_TYPES = new Set(['water', 'mold', 'wind', 'hurricane', 'fire', 'other']);
const FILTER_KEYS = new Set(['fromDate', 'toDate', 'assigneeMembershipId', 'lossType', 'region']);
const RETRYABLE_FAILURES = new Set(['storage_unavailable', 'worker_interrupted']);
const FAILURE_CODES = new Set([...RETRYABLE_FAILURES, 'permission_changed', 'source_changed', 'limit_exceeded', 'no_rows']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function validUuid(value) { return typeof value === 'string' && UUID.test(value); }

function asDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.valueOf())) fail('VALIDATION_ERROR', 'A valid claim export job timestamp is required.');
  return date;
}

function validDateOnly(value) {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

export function normalizeClaimExportFilters(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => !FILTER_KEYS.has(key))) {
    fail('VALIDATION_ERROR', 'Claim export filters contain unsupported fields.');
  }
  const filters = {
    fromDate: value.fromDate ?? null,
    toDate: value.toDate ?? null,
    assigneeMembershipId: value.assigneeMembershipId ?? null,
    lossType: value.lossType ?? null,
    region: value.region ?? null,
  };
  if (Boolean(filters.fromDate) !== Boolean(filters.toDate)
    || (filters.fromDate && (!validDateOnly(filters.fromDate) || !validDateOnly(filters.toDate)))) {
    fail('VALIDATION_ERROR', 'Both export dates must be valid and supplied together.');
  }
  if (filters.fromDate) {
    const from = Date.parse(`${filters.fromDate}T00:00:00.000Z`);
    const to = Date.parse(`${filters.toDate}T00:00:00.000Z`);
    if (to < from || to - from > 366 * 86_400_000) fail('VALIDATION_ERROR', 'The export date range must be ordered and no longer than 366 days.');
  }
  if (filters.assigneeMembershipId !== null && !validUuid(filters.assigneeMembershipId)) fail('VALIDATION_ERROR', 'The export assignee is invalid.');
  if (filters.lossType !== null && !LOSS_TYPES.has(filters.lossType)) fail('VALIDATION_ERROR', 'The export loss type is invalid.');
  if (filters.region !== null && (typeof filters.region !== 'string' || !/^[A-Z]{2}$/.test(filters.region))) fail('VALIDATION_ERROR', 'The export region is invalid.');
  return Object.freeze(filters);
}

function event(job, actorId, type, at, changes, idFactory) {
  return Object.freeze({ id: idFactory(), agencyId: job.agencyId, actorId, type,
    objectType: 'claim_export_job', objectId: job.id, occurredAt: at.toISOString(), changes: Object.freeze(changes) });
}

export function createClaimExportJob({ id = randomUUID(), agencyId, createdBy, membershipId, filters = {}, now = new Date() } = {}) {
  const at = asDate(now);
  if (![id, agencyId, createdBy, membershipId].every(validUuid)) fail('VALIDATION_ERROR', 'Claim export job requires tenant-bound actor and membership identities.');
  return Object.freeze({ id, agencyId, createdBy, membershipId, filters: normalizeClaimExportFilters(filters),
    status: 'queued', attempts: 0, availableAt: at.toISOString(), leaseActorId: null, leaseToken: null,
    leaseExpiresAt: null, failureCode: null, exportId: null, createdAt: at.toISOString(), updatedAt: at.toISOString() });
}

function requireActiveLease(job, leaseToken, at) {
  if (!validateClaimExportJob(job) || job.status !== 'processing' || job.leaseToken !== leaseToken || !validUuid(leaseToken)) {
    fail('LEASE_LOST', 'The claim export job lease is no longer valid.', 409);
  }
  if (at >= asDate(job.leaseExpiresAt)) fail('LEASE_EXPIRED', 'The claim export job lease expired.', 409);
}

export function leaseClaimExportJob(job, leaseToken, { workerActorId, now = new Date(), leaseSeconds = 300, maxAttempts = 5, idFactory = randomUUID } = {}) {
  const at = asDate(now);
  const canLease = job?.status === 'queued' && asDate(job.availableAt) <= at;
  const canReclaim = job?.status === 'processing' && job.leaseExpiresAt && asDate(job.leaseExpiresAt) <= at;
  if (!validateClaimExportJob(job) || (!canLease && !canReclaim)) fail('PRECONDITION_FAILED', 'Only an available claim export job can be leased.', 409);
  if (!validUuid(workerActorId) || !validUuid(leaseToken) || !Number.isSafeInteger(leaseSeconds) || leaseSeconds < 30 || leaseSeconds > 900
    || !Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10 || job.attempts >= maxAttempts) {
    fail('VALIDATION_ERROR', 'Claim export worker lease settings are invalid.');
  }
  const updated = Object.freeze({ ...job, status: 'processing', attempts: job.attempts + 1,
    leaseActorId: workerActorId, leaseToken, leaseExpiresAt: new Date(at.valueOf() + leaseSeconds * 1000).toISOString(),
    failureCode: null, updatedAt: at.toISOString() });
  const audit = event(job, workerActorId, canReclaim ? 'claim_export_job.lease_reclaimed' : 'claim_export_job.leased', at,
    { status: 'processing', attempt: updated.attempts }, idFactory);
  return Object.freeze({ job: updated, events: Object.freeze([audit]) });
}

export function completeClaimExportJob(job, leaseToken, artifact, { now = new Date(), idFactory = randomUUID } = {}) {
  const at = asDate(now);
  requireActiveLease(job, leaseToken, at);
  const expiresAt = artifact?.expiresAt ? asDate(artifact.expiresAt) : null;
  if (!artifact || !validUuid(artifact.id) || !HASH.test(artifact.contentSha256 ?? '')
    || !Number.isSafeInteger(artifact.byteSize) || artifact.byteSize < 1 || artifact.byteSize > 1_048_576
    || !Number.isSafeInteger(artifact.rowCount) || artifact.rowCount < 1 || artifact.rowCount > 1000
    || !Array.isArray(artifact.claimIds) || artifact.claimIds.length !== artifact.rowCount
    || artifact.claimIds.some((id) => !validUuid(id)) || new Set(artifact.claimIds).size !== artifact.claimIds.length
    || !expiresAt || expiresAt <= at || expiresAt - at > 24 * 60 * 60 * 1000) {
    fail('VALIDATION_ERROR', 'The private claim export artifact is invalid.');
  }
  const updated = Object.freeze({ ...job, status: 'ready', exportId: artifact.id, leaseActorId: null,
    leaseToken: null, leaseExpiresAt: null, failureCode: null, updatedAt: at.toISOString() });
  const audit = event(job, job.leaseActorId, 'claim_export_job.succeeded', at,
    { status: 'ready', attempt: job.attempts }, idFactory);
  return Object.freeze({ job: updated, events: Object.freeze([audit]) });
}

export function failClaimExportJob(job, leaseToken, failureCode, { now = new Date(), maxAttempts = 5, baseDelaySeconds = 15, idFactory = randomUUID } = {}) {
  const at = asDate(now);
  requireActiveLease(job, leaseToken, at);
  if (!FAILURE_CODES.has(failureCode) || !Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10
    || !Number.isSafeInteger(baseDelaySeconds) || baseDelaySeconds < 1 || baseDelaySeconds > 300) {
    fail('VALIDATION_ERROR', 'The claim export failure code or retry policy is invalid.');
  }
  const retry = RETRYABLE_FAILURES.has(failureCode) && job.attempts < maxAttempts;
  const delay = Math.min(3600, baseDelaySeconds * (2 ** Math.min(job.attempts - 1, 8)));
  const updated = Object.freeze({ ...job, status: retry ? 'queued' : 'failed', failureCode,
    availableAt: retry ? new Date(at.valueOf() + delay * 1000).toISOString() : job.availableAt,
    leaseActorId: null, leaseToken: null, leaseExpiresAt: null, updatedAt: at.toISOString() });
  const audit = event(job, job.leaseActorId, retry ? 'claim_export_job.retry_scheduled' : 'claim_export_job.failed', at,
    { status: updated.status, attempt: job.attempts, failureCode, ...(retry ? { retryAfterSeconds: delay } : {}) }, idFactory);
  return Object.freeze({ job: updated, events: Object.freeze([audit]) });
}

export function cancelClaimExportJob(job, context, { now = new Date(), idFactory = randomUUID } = {}) {
  if (!context?.actor?.id || context.agencyId !== job?.agencyId || !validUuid(context.actor.id)) fail('NOT_FOUND', 'The requested claim export job was not found.', 404);
  if (!validateClaimExportJob(job)) fail('VALIDATION_ERROR', 'The claim export job state is invalid.');
  if (!Array.isArray(context.permissions) || !context.permissions.includes('claims.read')) fail('FORBIDDEN', 'This action is not permitted.', 403);
  if (job.createdBy !== context.actor.id && !context.permissions.includes('claims.export.manage')) fail('FORBIDDEN', 'Only the requester or an authorized manager can cancel this export.', 403);
  if (job.status !== 'queued') fail('PRECONDITION_FAILED', 'Only queued claim export jobs can be cancelled.', 409);
  const at = asDate(now);
  const updated = Object.freeze({ ...job, status: 'cancelled', failureCode: 'cancelled', updatedAt: at.toISOString() });
  const audit = event(job, context.actor.id, 'claim_export_job.cancelled', at, { status: 'cancelled' }, idFactory);
  return Object.freeze({ job: updated, events: Object.freeze([audit]) });
}

export function validateClaimExportJob(job) {
  if (!job || ![job.id, job.agencyId, job.createdBy, job.membershipId].every(validUuid)
    || !['queued', 'processing', 'ready', 'failed', 'cancelled'].includes(job.status)
    || !Number.isSafeInteger(job.attempts) || job.attempts < 0 || job.attempts > 10
    || ![null, 'storage_unavailable', 'worker_interrupted', 'permission_changed', 'source_changed', 'limit_exceeded', 'no_rows', 'cancelled'].includes(job.failureCode)
    || (job.exportId !== null && !validUuid(job.exportId))
    || ((job.leaseToken === null) !== (job.leaseExpiresAt === null))) return false;
  try {
    asDate(job.availableAt); asDate(job.createdAt); asDate(job.updatedAt);
    if (job.leaseExpiresAt !== null) asDate(job.leaseExpiresAt);
    normalizeClaimExportFilters(job.filters);
  } catch { return false; }
  if (job.status === 'processing') return Boolean(job.attempts > 0 && validUuid(job.leaseActorId) && validUuid(job.leaseToken) && job.leaseExpiresAt && job.exportId === null);
  if (job.leaseActorId !== null || job.leaseToken !== null || job.leaseExpiresAt !== null) return false;
  if (job.status === 'ready') return Boolean(job.exportId && job.failureCode === null);
  if (job.status === 'cancelled') return job.failureCode === 'cancelled' && job.exportId === null;
  if (job.status === 'failed') return Boolean(job.failureCode && job.failureCode !== 'cancelled' && job.exportId === null);
  return job.exportId === null && (job.failureCode === null || RETRYABLE_FAILURES.has(job.failureCode));
}
