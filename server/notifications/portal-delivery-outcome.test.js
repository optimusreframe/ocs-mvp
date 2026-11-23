import assert from 'node:assert/strict';
import test from 'node:test';
import { decidePortalDeliveryOutcome } from './portal-delivery-outcome.js';

const now = new Date('2026-11-02T12:00:00.000Z');

test('only a validated provider acceptance becomes delivered', () => {
  assert.deepEqual(decidePortalDeliveryOutcome({ result: { status: 'accepted', providerReceipt: 'gmail:msg-1' }, attempt: 1, now }), {
    status: 'delivered', providerReceipt: 'gmail:msg-1',
  });
  assert.deepEqual(decidePortalDeliveryOutcome({ result: { status: 'accepted', providerReceipt: 'bad receipt\n' }, attempt: 1, now }), {
    status: 'review_required', failureCode: 'provider_ambiguous',
  });
});

test('timeout, network failure, 5xx and malformed responses require reconciliation', () => {
  for (const error of [undefined, { code: 'provider_ambiguous' }, { code: 'unknown' }]) {
    assert.deepEqual(decidePortalDeliveryOutcome({ error, attempt: 1, now }), {
      status: 'review_required', failureCode: 'provider_ambiguous',
    });
  }
});

test('explicit rejection fails without retry while explicit 429 uses bounded backoff', () => {
  assert.deepEqual(decidePortalDeliveryOutcome({ error: { code: 'provider_rejected' }, attempt: 1, now }), {
    status: 'failed', failureCode: 'provider_rejected',
  });
  assert.deepEqual(decidePortalDeliveryOutcome({ error: { code: 'provider_retryable' }, attempt: 2, now }), {
    status: 'retry', failureCode: 'provider_retryable', retryAfterSeconds: 60,
    availableAt: '2026-11-02T12:01:00.000Z',
  });
  assert.deepEqual(decidePortalDeliveryOutcome({ error: { code: 'provider_retryable' }, attempt: 5, now }), {
    status: 'failed', failureCode: 'attempts_exhausted',
  });
});

test('retry policy bounds attempt counts and rejects invalid context', () => {
  assert.throws(() => decidePortalDeliveryOutcome({ error: {}, attempt: 0, now }), /context is invalid/);
  assert.throws(() => decidePortalDeliveryOutcome({ error: {}, attempt: 1, maxAttempts: 6, now }), /context is invalid/);
});
