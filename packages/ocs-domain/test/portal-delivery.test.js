import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalCaptureIntent, createProviderDeliveryIntent, isPortalDeliveryState, leaseProviderDeliveryIntent, recordProviderDelivery, recordProviderDeliveryFailure } from '../src/portal-delivery.js';

const fingerprint = 'a'.repeat(64);
const base = {
  agencyId: '11111111-1111-4111-8111-111111111111',
  policyholderId: '22222222-2222-4222-8222-222222222222',
  kind: 'portal_step_up',
  channel: 'sms',
  templateKey: 'portal.step_up.v1',
  idempotencyKey: 'portal-step-up-intent-0001',
};
const provider = () => createProviderDeliveryIntent({ ...base, destinationFingerprint: fingerprint, payloadReference: 'challenge:synthetic-1', contact: { channel: 'sms', status: 'verified', fingerprint } });

test('provider delivery requires a matching verified contact and stores only its fingerprint', () => {
  const intent = provider();
  assert.equal(intent.state, 'queued');
  assert.equal(intent.simulation, false);
  assert.equal(Object.hasOwn(intent, 'destination'), false);
  assert.equal(Object.hasOwn(intent, 'body'), false);
  assert.throws(() => createProviderDeliveryIntent({ ...base, destinationFingerprint: fingerprint, payloadReference: 'challenge:synthetic-1', contact: { channel: 'sms', status: 'unverified', fingerprint } }), error => error.code === 'UNVERIFIED_DELIVERY_DESTINATION');
  assert.throws(() => createProviderDeliveryIntent({ ...base, destinationFingerprint: fingerprint, payloadReference: 'challenge:synthetic-1', contact: { channel: 'email', status: 'verified', fingerprint } }), error => error.code === 'UNVERIFIED_DELIVERY_DESTINATION');
  assert.throws(() => createProviderDeliveryIntent({ ...base, destinationFingerprint: 'b'.repeat(64), payloadReference: 'challenge:synthetic-1', contact: { channel: 'sms', status: 'verified', fingerprint } }), error => error.code === 'UNVERIFIED_DELIVERY_DESTINATION');
});

test('local capture is explicitly simulated and rejects recipient, content, and payload data', () => {
  const capture = createLocalCaptureIntent(base);
  assert.equal(capture.state, 'simulated');
  assert.equal(capture.simulation, true);
  for (const key of ['destination', 'contact', 'body', 'payloadReference', 'destinationFingerprint']) {
    assert.throws(() => createLocalCaptureIntent({ ...base, [key]: 'synthetic-value' }), error => error.code === 'LOCAL_CAPTURE_CONTAINS_RECIPIENT');
  }
  assert.equal(isPortalDeliveryState('simulated'), true);
  assert.equal(isPortalDeliveryState('delivered'), true);
  assert.equal(isPortalDeliveryState('sent'), false);
});

test('provider delivery requires an active lease and a provider receipt', () => {
  const now = 1_800_000_000_000;
  const leased = leaseProviderDeliveryIntent(provider(), { leaseId: 'worker-lease-0000001', now, leaseMs: 30_000 });
  assert.equal(leased.state, 'leased');
  assert.equal(leased.attempts, 1);
  assert.equal(leased.leaseExpiresAt, '2027-01-15T08:00:30.000Z');
  assert.equal(recordProviderDelivery(leased, { leaseId: leased.leaseId, providerMessageId: 'provider-receipt-1', now }).state, 'delivered');
  assert.throws(() => recordProviderDelivery(leased, { leaseId: 'wrong-lease-00000001', providerMessageId: 'provider-receipt-1', now }), error => error.code === 'INVALID_DELIVERY_COMPLETION');
  assert.throws(() => recordProviderDelivery(leased, { leaseId: leased.leaseId, now }), error => error.code === 'INVALID_DELIVERY_COMPLETION');
  assert.throws(() => recordProviderDelivery({ ...leased, leaseExpiresAt: '1' }, { leaseId: leased.leaseId, providerMessageId: 'provider-receipt-1', now }), error => error.code === 'INVALID_DELIVERY_COMPLETION');
  assert.throws(() => recordProviderDelivery(leased, { leaseId: leased.leaseId, providerMessageId: 'provider-receipt-1', now: now + 30_000 }), error => error.code === 'DELIVERY_LEASE_EXPIRED');
  assert.throws(() => recordProviderDeliveryFailure(leased, { leaseId: leased.leaseId, retryable: true, now: now + 30_000 }), error => error.code === 'DELIVERY_LEASE_EXPIRED');
  assert.throws(() => leaseProviderDeliveryIntent(provider(), { leaseId: 'worker-lease-0000001', now: Number.MAX_SAFE_INTEGER, leaseMs: 30_000 }), error => error.code === 'INVALID_DELIVERY_LEASE');
  assert.throws(() => leaseProviderDeliveryIntent(createLocalCaptureIntent(base), { leaseId: 'worker-lease-0000001' }), error => error.code === 'DELIVERY_NOT_LEASABLE');
});

test('provider failures retry only while within the bounded attempt budget', () => {
  const now = 1_800_000_000_000;
  const leased = leaseProviderDeliveryIntent(provider(), { leaseId: 'worker-lease-0000001', now });
  assert.equal(recordProviderDeliveryFailure(leased, { leaseId: leased.leaseId, retryable: true, now }).state, 'retry');
  assert.equal(recordProviderDeliveryFailure(leased, { leaseId: leased.leaseId, retryable: false, now }).state, 'failed');
  assert.equal(recordProviderDeliveryFailure({ ...leased, attempts: 5 }, { leaseId: leased.leaseId, retryable: true, now }).state, 'failed');
});
