import { DomainError } from './errors.js';

const CHANNELS = new Set(['email', 'sms']);
const INTENT_KINDS = new Set(['portal_step_up', 'customer_welcome']);
const STATES = new Set(['queued', 'leased', 'delivered', 'simulated', 'retry', 'failed', 'cancelled']);
const fail = (code, message, status = 400) => { throw new DomainError(code, message, status); };
const boundedText = (value, min, max) => typeof value === 'string' && value.length >= min && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);

/**
 * Build a provider-bound delivery intent. The destination is supplied only
 * after the server has checked that the exact contact value is verified.
 * Message content is referenced, never copied into this domain object.
 */
export function createProviderDeliveryIntent(input) {
  if (!input || Object.keys(input).some((key) => !['agencyId', 'policyholderId', 'kind', 'channel', 'templateKey', 'idempotencyKey', 'contact', 'destinationFingerprint', 'payloadReference'].includes(key))) fail('INVALID_DELIVERY_INTENT', 'Delivery intent contains unsupported fields.');
  if (!input || !CHANNELS.has(input.channel) || !INTENT_KINDS.has(input.kind)) fail('INVALID_DELIVERY_INTENT', 'Delivery channel or intent kind is not allowed.');
  if (!boundedText(input.idempotencyKey, 16, 200)) fail('INVALID_DELIVERY_INTENT', 'A bounded idempotency key is required.');
  if (!boundedText(input.agencyId, 1, 80) || !boundedText(input.policyholderId, 1, 80)) fail('INVALID_DELIVERY_INTENT', 'Tenant and policyholder references are required.');
  if (!boundedText(input.templateKey, 1, 100) || !boundedText(input.payloadReference, 1, 160)) fail('INVALID_DELIVERY_INTENT', 'A known template and payload reference are required.');
  if (input.contact?.status !== 'verified' || input.contact.channel !== input.channel || !/^[a-f0-9]{64}$/.test(input.contact.fingerprint ?? '') || input.contact.fingerprint !== input.destinationFingerprint) {
    fail('UNVERIFIED_DELIVERY_DESTINATION', 'Delivery requires a verified contact whose current value matches the destination fingerprint.', 409);
  }
  if (!/^[a-f0-9]{64}$/.test(input.destinationFingerprint)) fail('INVALID_DELIVERY_INTENT', 'A keyed HMAC-SHA-256 destination fingerprint is required.');
  return Object.freeze({
    agencyId: input.agencyId,
    policyholderId: input.policyholderId,
    kind: input.kind,
    channel: input.channel,
    destinationFingerprint: input.destinationFingerprint,
    templateKey: input.templateKey,
    payloadReference: input.payloadReference,
    idempotencyKey: input.idempotencyKey,
    state: 'queued',
    simulation: false,
    attempts: 0,
  });
}

/** Local capture carries no recipient address or message body and can never be delivered. */
export function createLocalCaptureIntent(input) {
  if (!input || typeof input !== 'object') fail('INVALID_DELIVERY_INTENT', 'A local capture intent is required.');
  if (['destination', 'contact', 'body', 'payloadReference', 'destinationFingerprint'].some((key) => Object.hasOwn(input, key))) fail('LOCAL_CAPTURE_CONTAINS_RECIPIENT', 'Local capture must not contain a destination, contact, message body, payload reference, or destination fingerprint.');
  if (Object.keys(input).some((key) => !['agencyId', 'policyholderId', 'kind', 'channel', 'templateKey', 'idempotencyKey'].includes(key))) fail('INVALID_DELIVERY_INTENT', 'Local capture contains unsupported fields.');
  if (!CHANNELS.has(input.channel) || !INTENT_KINDS.has(input.kind)) fail('INVALID_DELIVERY_INTENT', 'Delivery channel or intent kind is not allowed.');
  if (!boundedText(input.idempotencyKey, 16, 200) || !boundedText(input.agencyId, 1, 80) || !boundedText(input.policyholderId, 1, 80)) fail('INVALID_DELIVERY_INTENT', 'A bounded idempotency key and local references are required.');
  if (!boundedText(input.templateKey, 1, 100)) fail('INVALID_DELIVERY_INTENT', 'A known template is required.');
  return Object.freeze({
    agencyId: input.agencyId,
    policyholderId: input.policyholderId,
    kind: input.kind,
    channel: input.channel,
    templateKey: input.templateKey,
    idempotencyKey: input.idempotencyKey,
    state: 'simulated',
    simulation: true,
    attempts: 0,
  });
}

export function leaseProviderDeliveryIntent(intent, { leaseId, now = Date.now(), leaseMs = 30_000, maxAttempts = 5 } = {}) {
  if (!intent || intent.simulation || !['queued', 'retry'].includes(intent.state)) fail('DELIVERY_NOT_LEASABLE', 'Only queued provider intents can be leased.', 409);
  if (!boundedText(leaseId, 16, 200) || !Number.isSafeInteger(now) || !Number.isInteger(leaseMs) || leaseMs < 1_000 || leaseMs > 300_000 || !Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10 || !Number.isSafeInteger(now + leaseMs) || !Number.isFinite(new Date(now + leaseMs).getTime())) fail('INVALID_DELIVERY_LEASE', 'A bounded lease identity, duration, clock, and retry limit are required.');
  if (!Number.isInteger(intent.attempts) || intent.attempts < 0 || intent.attempts >= maxAttempts) fail('DELIVERY_ATTEMPTS_EXHAUSTED', 'The delivery intent exhausted its retry budget.', 409);
  return Object.freeze({ ...intent, state: 'leased', attempts: intent.attempts + 1, leaseId, leaseExpiresAt: new Date(now + leaseMs).toISOString() });
}

function requireActiveProviderLease(intent, leaseId, now, code, message) {
  if (!intent || intent.simulation || intent.state !== 'leased' || intent.leaseId !== leaseId) fail(code, message, 409);
  const expiresAt = typeof intent.leaseExpiresAt === 'string' ? Date.parse(intent.leaseExpiresAt) : Number.NaN;
  if (!Number.isSafeInteger(now) || !Number.isFinite(expiresAt) || new Date(expiresAt).toISOString() !== intent.leaseExpiresAt) fail(code, message, 409);
  if (now >= expiresAt) fail('DELIVERY_LEASE_EXPIRED', 'The provider delivery lease expired before its result was recorded.', 409);
}

export function recordProviderDelivery(intent, { leaseId, providerMessageId, now = Date.now() } = {}) {
  requireActiveProviderLease(intent, leaseId, now, 'INVALID_DELIVERY_COMPLETION', 'A matching active provider lease and provider receipt are required.');
  if (!boundedText(providerMessageId, 1, 200)) fail('INVALID_DELIVERY_COMPLETION', 'A matching active provider lease and provider receipt are required.', 409);
  return Object.freeze({ ...intent, state: 'delivered', leaseId: undefined, leaseExpiresAt: undefined, providerMessageId });
}

export function recordProviderDeliveryFailure(intent, { leaseId, retryable = false, maxAttempts = 5, now = Date.now() } = {}) {
  requireActiveProviderLease(intent, leaseId, now, 'INVALID_DELIVERY_FAILURE', 'A matching active provider lease and bounded retry policy are required.');
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 20) fail('INVALID_DELIVERY_FAILURE', 'A matching active provider lease and bounded retry policy are required.', 409);
  return Object.freeze({ ...intent, state: retryable && intent.attempts < maxAttempts ? 'retry' : 'failed', leaseId: undefined, leaseExpiresAt: undefined });
}

export const isPortalDeliveryState = (value) => STATES.has(value);
