import { setTimeout as delay } from 'node:timers/promises';
import { decryptPortalDeliveryPayload } from './portal-delivery-envelope.js';
import { decidePortalDeliveryOutcome } from './portal-delivery-outcome.js';
import { PortalDeliveryWorkerInterruptedError, PortalDeliveryWorkerRestartRequiredError } from './portal-delivery-provider-error.js';

const WORKER_ACTOR_ID = '00000000-0000-4000-8000-000000000021';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const channels = Object.freeze({ email: 'gmail-portal-delivery', sms: 'vonage-portal-delivery' });
const OBSERVABLE_STATUSES = new Set(['idle', 'interrupted', 'delivered', 'retry', 'failed', 'review_required']);

export class PortalDeliveryWorkerError extends Error {
  constructor(code = 'PORTAL_DELIVERY_WORKER_FAILED') {
    super('Portal delivery worker could not complete the current operation.');
    this.name = 'PortalDeliveryWorkerError';
    this.code = code;
  }
}

function validateSignal(signal) {
  if (signal !== undefined && (!signal || typeof signal.addEventListener !== 'function' || typeof signal.aborted !== 'boolean')) {
    throw new TypeError('Portal delivery worker cancellation signal is invalid.');
  }
}

function validateProvider(provider, expectedKind) {
  if (!provider || typeof provider.send !== 'function'
    || ![undefined, expectedKind].includes(provider.kind)) {
    throw new TypeError(`Portal delivery worker requires the ${expectedKind} provider adapter.`);
  }
  const timeoutMs = provider.timeoutMs ?? 10_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) {
    throw new TypeError('Portal delivery provider timeout is invalid.');
  }
  return timeoutMs;
}

function validateLease(lease, agencyId, workerActorId) {
  return Boolean(lease && UUID.test(lease.intentId ?? '') && UUID.test(lease.leaseToken ?? '')
    && lease.leaseActorId === workerActorId && ['portal_step_up', 'customer_welcome'].includes(lease.kind)
    && ['email', 'sms'].includes(lease.channel) && Number.isSafeInteger(lease.attempt) && lease.attempt >= 1 && lease.attempt <= 5
    && typeof lease.encryptionKeyId === 'string' && Buffer.isBuffer(lease.nonce) && Buffer.isBuffer(lease.tag)
    && Buffer.isBuffer(lease.ciphertext) && lease.leaseExpiresAt instanceof Date
    && Number.isFinite(lease.leaseExpiresAt.getTime()) && UUID.test(agencyId));
}

function expectedProviderReceipt(channel, receipt) {
  return channel === 'email'
    ? typeof receipt === 'string' && /^gmail:[A-Za-z0-9_-]{1,194}$/.test(receipt)
    : typeof receipt === 'string' && new RegExp(`^vonage:${UUID.source.slice(1, -1)}$`, 'i').test(receipt);
}

function decisionForProviderResult({ result, error, lease, now }) {
  const outcome = decidePortalDeliveryOutcome({ result, error, attempt: lease.attempt, now });
  if (outcome.status === 'delivered' && !expectedProviderReceipt(lease.channel, outcome.providerReceipt)) {
    return Object.freeze({ status: 'review_required', failureCode: 'provider_ambiguous' });
  }
  return outcome;
}

function repositoryOutcome(decision) {
  if (decision.status === 'delivered') return { outcome: 'accepted', providerReceipt: decision.providerReceipt };
  if (decision.status === 'retry' || decision.failureCode === 'attempts_exhausted') return { outcome: 'provider_retryable', providerReceipt: null };
  if (decision.failureCode === 'provider_rejected') return { outcome: 'provider_rejected', providerReceipt: null };
  return { outcome: 'provider_ambiguous', providerReceipt: null };
}

/**
 * Processes one already-enqueued provider intent. All effects are injected;
 * this module does not create a pool, read credentials, or contact providers by itself.
 */
export function createPortalDeliveryWorker({
  agencyId,
  repository,
  keyring,
  providers,
  workerActorId = WORKER_ACTOR_ID,
  leaseSeconds = 120,
  now = () => new Date(),
} = {}) {
  if (!UUID.test(agencyId ?? '') || workerActorId !== WORKER_ACTOR_ID
    || !repository || typeof repository.listEncryptionKeyUsage !== 'function'
    || typeof repository.lease !== 'function' || typeof repository.finish !== 'function'
    || !(keyring instanceof Map) || !providers || typeof providers !== 'object') {
    throw new TypeError('Portal delivery worker requires a tenant, the fixed worker identity, a repository, keyring, and providers.');
  }
  if (!Number.isSafeInteger(leaseSeconds) || leaseSeconds < 30 || leaseSeconds > 900 || typeof now !== 'function') {
    throw new TypeError('Portal delivery worker bounds are invalid.');
  }
  const emailTimeout = validateProvider(providers.email, channels.email);
  const smsTimeout = validateProvider(providers.sms, channels.sms);
  if (leaseSeconds * 1000 < Math.max(emailTimeout, smsTimeout) + 15_000) {
    throw new TypeError('Portal delivery lease must exceed the longest provider timeout by at least 15 seconds.');
  }

  async function finish(lease, decision) {
    const completion = repositoryOutcome(decision);
    try {
      const row = await repository.finish({
        agencyId,
        intentId: lease.intentId,
        leaseToken: lease.leaseToken,
        outcome: completion.outcome,
        providerReceipt: completion.providerReceipt,
      });
      if (!row || row.intentId !== lease.intentId) throw new Error('completion receipt mismatch');
      return Object.freeze({ status: row.status, intentId: row.intentId, attempt: row.attempt });
    } catch {
      // A provider may already have accepted the request. Never retry locally;
      // the durable lease expiry sends this intent to manual reconciliation.
      throw new PortalDeliveryWorkerError('PORTAL_DELIVERY_COMPLETION_UNCONFIRMED');
    }
  }

  async function processOne({ signal } = {}) {
    validateSignal(signal);
    if (signal?.aborted) return Object.freeze({ status: 'interrupted' });
    let keyUsage;
    try { keyUsage = await repository.listEncryptionKeyUsage({ agencyId }); }
    catch { throw new PortalDeliveryWorkerError('PORTAL_DELIVERY_KEY_USAGE_UNAVAILABLE'); }
    if (!Array.isArray(keyUsage) || keyUsage.some((entry) => !entry
      || typeof entry.keyId !== 'string' || !/^[A-Za-z0-9._-]{1,32}$/.test(entry.keyId)
      || typeof entry.retainedCiphertexts !== 'string' || !/^\d{1,19}$/.test(entry.retainedCiphertexts)
      || BigInt(entry.retainedCiphertexts) < 1n)) {
      throw new PortalDeliveryWorkerError('PORTAL_DELIVERY_KEY_USAGE_UNAVAILABLE');
    }
    if (keyUsage.some((entry) => !Buffer.isBuffer(keyring.get(entry.keyId)) || keyring.get(entry.keyId).length !== 32)) {
      throw new PortalDeliveryWorkerError('PORTAL_DELIVERY_ENCRYPTION_KEY_UNAVAILABLE');
    }
    let lease;
    try { lease = await repository.lease({ agencyId, leaseSeconds }); }
    catch { throw new PortalDeliveryWorkerError('PORTAL_DELIVERY_LEASE_FAILED'); }
    if (!lease) return Object.freeze({ status: 'idle' });
    if (!validateLease(lease, agencyId, workerActorId)) throw new PortalDeliveryWorkerError('PORTAL_DELIVERY_LEASE_INVALID');
    if (signal?.aborted) return Object.freeze({ status: 'interrupted', intentId: lease.intentId });

    let payload;
    try {
      payload = decryptPortalDeliveryPayload({
        keyId: lease.encryptionKeyId,
        nonce: lease.nonce,
        tag: lease.tag,
        ciphertext: lease.ciphertext,
      }, {
        agencyId,
        intentId: lease.intentId,
        keyring,
        channel: lease.channel,
        kind: lease.kind,
        expectedKeyId: lease.encryptionKeyId,
      });
    } catch {
      return finish(lease, { status: 'review_required', failureCode: 'provider_ambiguous' });
    }
    if (signal?.aborted) return Object.freeze({ status: 'interrupted', intentId: lease.intentId });

    const provider = lease.channel === 'email' ? providers.email : providers.sms;
    let providerResult;
    let providerError;
    try {
      providerResult = await provider.send({
        intentId: lease.intentId,
        kind: lease.kind,
        channel: lease.channel,
        destination: payload.destination,
        body: payload.body,
        signal,
      });
    } catch (error) {
      providerError = error;
    }
    if (providerError instanceof PortalDeliveryWorkerRestartRequiredError) throw providerError;
    if (providerError instanceof PortalDeliveryWorkerInterruptedError) {
      return Object.freeze({ status: 'interrupted', intentId: lease.intentId });
    }
    const decision = decisionForProviderResult({ result: providerResult, error: providerError, lease, now: now() });
    return finish(lease, decision);
  }

  async function run({ signal, pollIntervalMs = 1000, onResult = () => {} } = {}) {
    validateSignal(signal);
    if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 100 || pollIntervalMs > 60_000 || typeof onResult !== 'function') {
      throw new TypeError('Portal delivery worker run options are invalid.');
    }
    let processed = 0;
    const observe = (status) => {
      const observation = Object.freeze({
        eventType: 'portal.delivery',
        status: OBSERVABLE_STATUSES.has(status) ? status : 'failed',
      });
      try { onResult(observation); } catch {
        // An injected observer must not turn a confirmed delivery into a retry.
      }
    };
    while (!signal?.aborted) {
      const result = await processOne({ signal });
      if (result.status === 'interrupted' && signal?.aborted) {
        observe('interrupted');
        break;
      }
      if (result.status !== 'idle') processed += 1;
      observe(result.status);
      if (result.status === 'idle' && !signal?.aborted) {
        try { await delay(pollIntervalMs, undefined, { signal }); }
        catch (error) { if (error?.name !== 'AbortError') throw error; }
      }
    }
    return Object.freeze({ status: 'stopped', processed });
  }

  return Object.freeze({ processOne, run });
}
