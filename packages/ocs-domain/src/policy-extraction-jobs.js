import { randomUUID } from 'node:crypto';
import { fail } from './errors.js';

const RETRYABLE = new Set(['provider_unavailable', 'timeout', 'rate_limited', 'worker_interrupted']);
const FAILURE_CODES = new Set([...RETRYABLE, 'provider_rejected', 'invalid_result', 'source_changed', 'permission_changed', 'cancelled']);
const validReference = (value) => typeof value === 'string' && value.length > 0 && value.length <= 200 && !/[\u0000-\u001f\u007f]/.test(value);
const validActorId = (value) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const HASH = /^[0-9a-f]{64}$/;

function validDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.valueOf())) fail('VALIDATION_ERROR', 'A valid job timestamp is required.');
  return date;
}

function requireLease(job, leaseToken, now) {
  if (!validatePolicyExtractionJob(job) || job.status !== 'processing' || !validReference(leaseToken) || job.leaseToken !== leaseToken) {
    fail('LEASE_LOST', 'The extraction job lease is no longer valid.', 409);
  }
  if (validDate(now) >= validDate(job.leaseExpiresAt)) fail('LEASE_EXPIRED', 'The extraction job lease expired.', 409);
}

function event(job, actorId, type, occurredAt, changes, idFactory) {
  return Object.freeze({
    id: idFactory(), agencyId: job.agencyId, actorId, type, objectType: 'policy_extraction_job', objectId: job.id,
    occurredAt: occurredAt.toISOString(), changes: Object.freeze(changes),
  });
}

export function leasePolicyExtractionJob(job, leaseToken, { workerActorId, now = new Date(), leaseSeconds = 300, maxAttempts = 5, idFactory = randomUUID } = {}) {
  const at = validDate(now);
  if (!validatePolicyExtractionJob(job) || job.status !== 'queued' || validDate(job.availableAt) > at) fail('PRECONDITION_FAILED', 'Only an available queued extraction job can be leased.', 409);
  if (!validActorId(workerActorId) || !validReference(leaseToken) || !Number.isSafeInteger(leaseSeconds) || leaseSeconds < 30 || leaseSeconds > 900
    || !Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) fail('VALIDATION_ERROR', 'Extraction lease settings are invalid.');
  if (!Number.isSafeInteger(job.attempts) || job.attempts < 0 || job.attempts >= maxAttempts) fail('PRECONDITION_FAILED', 'The extraction job exhausted its attempt limit.', 409);
  const updated = Object.freeze({ ...job, status: 'processing', attempts: job.attempts + 1,
    leaseActorId: workerActorId, leaseToken, leaseExpiresAt: new Date(at.valueOf() + leaseSeconds * 1000).toISOString(), failureCode: null, updatedAt: at.toISOString() });
  const audit = event(job, workerActorId, 'policy.extraction_job.leased', at,
    { status: 'processing', attempt: updated.attempts }, idFactory);
  return Object.freeze({ job: updated, events: Object.freeze([audit]) });
}

export function completePolicyExtractionJob(job, leaseToken, result, { now = new Date(), idFactory = randomUUID } = {}) {
  const at = validDate(now);
  requireLease(job, leaseToken, at);
  if (!result || !validReference(result.draftId) || result.sourceContentSha256 !== job.sourceContentSha256
    || !result.engine || typeof result.engine !== 'object' || Array.isArray(result.engine) || Object.keys(result.engine).length !== 3
    || !['provider', 'model', 'version'].every(key => Object.hasOwn(result.engine, key))
    || !['openai', 'anthropic'].includes(result.engine.provider)
    || typeof result.engine.model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$/.test(result.engine.model)
    || typeof result.engine.version !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$/.test(result.engine.version)) {
    fail('PRECONDITION_FAILED', 'The extraction result does not match the leased source and approved engine metadata.', 422);
  }
  const updated = Object.freeze({ ...job, status: 'succeeded', draftId: result.draftId,
    engine: Object.freeze({ provider: result.engine.provider, model: result.engine.model, version: result.engine.version }),
    leaseActorId: null, leaseToken: null, leaseExpiresAt: null, failureCode: null, updatedAt: at.toISOString() });
  const audit = event(job, job.leaseActorId, 'policy.extraction_job.succeeded', at,
    { status: 'succeeded', attempt: job.attempts, draftId: result.draftId, engine: updated.engine }, idFactory);
  return Object.freeze({ job: updated, events: Object.freeze([audit]) });
}

export function failPolicyExtractionJob(job, leaseToken, failureCode, { now = new Date(), maxAttempts = 5, baseDelaySeconds = 15, idFactory = randomUUID } = {}) {
  const at = validDate(now);
  requireLease(job, leaseToken, at);
  if (!FAILURE_CODES.has(failureCode) || failureCode === 'cancelled'
    || !Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10
    || !Number.isSafeInteger(baseDelaySeconds) || baseDelaySeconds < 1 || baseDelaySeconds > 300) {
    fail('VALIDATION_ERROR', 'The extraction failure code or retry policy is invalid.');
  }
  const retry = RETRYABLE.has(failureCode) && job.attempts < maxAttempts;
  const delay = Math.min(3600, baseDelaySeconds * (2 ** Math.min(job.attempts - 1, 8)));
  const updated = Object.freeze({ ...job, status: retry ? 'queued' : 'failed', failureCode,
    availableAt: retry ? new Date(at.valueOf() + delay * 1000).toISOString() : job.availableAt,
    leaseActorId: null, leaseToken: null, leaseExpiresAt: null, updatedAt: at.toISOString() });
  const audit = event(job, job.leaseActorId, retry ? 'policy.extraction_job.retry_scheduled' : 'policy.extraction_job.failed', at,
    { status: updated.status, attempt: job.attempts, failureCode, ...(retry ? { retryAfterSeconds: delay } : {}) }, idFactory);
  return Object.freeze({ job: updated, events: Object.freeze([audit]) });
}

export function cancelPolicyExtractionJob(job, context, { now = new Date(), idFactory = randomUUID } = {}) {
  if (!context?.actor?.id || !context.agencyId || job?.agencyId !== context.agencyId) fail('NOT_FOUND', 'The requested extraction job was not found.', 404);
  if (!validatePolicyExtractionJob(job)) fail('VALIDATION_ERROR', 'The extraction job state is invalid.');
  if (!Array.isArray(context.permissions) || !context.permissions.includes('documents.extract')) fail('FORBIDDEN', 'This action is not permitted.', 403);
  if (job.requestedBy !== context.actor.id && !context.permissions.includes('documents.review_extraction')) fail('FORBIDDEN', 'Only the requester or an authorized manager can cancel this job.', 403);
  if (job.status !== 'queued') fail('PRECONDITION_FAILED', 'Only queued extraction jobs can be cancelled.', 409);
  const at = validDate(now);
  const updated = Object.freeze({ ...job, status: 'cancelled', failureCode: 'cancelled', updatedAt: at.toISOString() });
  const audit = event(job, context.actor.id, 'policy.extraction_job.cancelled', at, { status: 'cancelled' }, idFactory);
  return Object.freeze({ job: updated, events: Object.freeze([audit]) });
}

export function validatePolicyExtractionJob(job) {
  if (!job || !validReference(job.id) || !validReference(job.agencyId) || !validReference(job.clientId)
    || !validReference(job.documentId) || !validReference(job.requestedBy)
    || !HASH.test(job.sourceContentSha256 ?? '') || !['queued', 'processing', 'succeeded', 'failed', 'cancelled'].includes(job.status)
    || !Number.isSafeInteger(job.attempts) || job.attempts < 0 || job.attempts > 10
    || !['provider_unavailable', 'timeout', 'rate_limited', 'worker_interrupted', 'provider_rejected', 'invalid_result', 'source_changed', 'permission_changed', 'cancelled', null].includes(job.failureCode)
    || (job.draftId !== null && !validReference(job.draftId))
    || (job.leaseActorId !== null && !validActorId(job.leaseActorId))
    || ((job.leaseToken === null) !== (job.leaseExpiresAt === null))) return false;
  try { validDate(job.availableAt); validDate(job.createdAt); validDate(job.updatedAt); if (job.leaseExpiresAt !== null) validDate(job.leaseExpiresAt); }
  catch { return false; }
  if (job.status !== 'succeeded' && job.engine !== null) return false;
  if (job.status === 'processing') return Boolean(job.attempts > 0 && validActorId(job.leaseActorId) && validReference(job.leaseToken) && job.leaseExpiresAt && job.draftId === null);
  if (job.leaseActorId !== null || job.leaseToken !== null || job.leaseExpiresAt !== null) return false;
  if (job.status === 'succeeded') return Boolean(job.draftId && job.engine && !Array.isArray(job.engine) && Object.keys(job.engine).length === 3
    && ['provider', 'model', 'version'].every(key => Object.hasOwn(job.engine, key))
    && ['openai', 'anthropic'].includes(job.engine.provider)
    && typeof job.engine.model === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$/.test(job.engine.model)
    && typeof job.engine.version === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$/.test(job.engine.version));
  if (job.status === 'cancelled') return job.failureCode === 'cancelled' && job.draftId === null;
  if (job.status === 'failed') return Boolean(job.failureCode && job.failureCode !== 'cancelled' && job.draftId === null);
  return job.draftId === null && (job.failureCode === null || RETRYABLE.has(job.failureCode));
}
