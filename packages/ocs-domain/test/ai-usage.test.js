import assert from 'node:assert/strict';
import test from 'node:test';
import { aiUsageAlertLevel, authorizeAiUsageReservation, calculateAiUsageCostMicros, settleAiUsageReservation } from '../src/ai-usage.js';
import { DomainError } from '../src/errors.js';

const pricing = {
  provider: 'openai', model: 'synthetic-model-v1', rateCardVersion: 'official-rate-snapshot-2026-11', currency: 'USD',
  ratesPerMillionMicros: { input: 50_000, cachedInput: 5_000, cacheWrite: 62_500, output: 250_000 },
};

test('AI usage cost calculation uses each token category and rounds up to microdollars', () => {
  assert.equal(calculateAiUsageCostMicros({
    usage: { inputTokens: 1_000_000, cachedInputTokens: 100_000, cacheWriteTokens: 20_000, outputTokens: 10_000 }, pricing,
  }), 50_000 + 500 + 1_250 + 2_500);
  assert.equal(calculateAiUsageCostMicros({ usage: { inputTokens: 1 }, pricing }), 1, 'fractional microdollars round up');
});

test('AI cost calculator rejects unknown pricing, missing rates, negative counts, and zero usage', () => {
  for (const run of [
    () => calculateAiUsageCostMicros({ usage: { inputTokens: -1 }, pricing }),
    () => calculateAiUsageCostMicros({ usage: { inputTokens: 0 }, pricing }),
    () => calculateAiUsageCostMicros({ usage: { inputTokens: 1, sensitiveText: 'secret' }, pricing }),
    () => calculateAiUsageCostMicros({ usage: { inputTokens: 1 }, pricing: { ...pricing, ratesPerMillionMicros: { input: 1 } } }),
    () => calculateAiUsageCostMicros({ usage: { inputTokens: 1 }, pricing: { ...pricing, currency: 'EUR' } }),
  ]) assert.throws(run, DomainError);
});

test('tenant budget reservation includes settled charges and concurrent open reservations', () => {
  assert.deepEqual(authorizeAiUsageReservation({ monthlyBudgetMicros: 1_000_000, settledSpendMicros: 300_000,
    activeReservationsMicros: 400_000, proposedReservationMicros: 300_000 }),
  { allowed: true, reason: null, committedMicros: 1_000_000, remainingMicros: 0 });
  assert.deepEqual(authorizeAiUsageReservation({ monthlyBudgetMicros: 1_000_000, settledSpendMicros: 300_000,
    activeReservationsMicros: 400_001, proposedReservationMicros: 300_000 }),
  { allowed: false, reason: 'budget_exceeded', committedMicros: 700_001, remainingMicros: 299_999 });
  assert.equal(authorizeAiUsageReservation({ monthlyBudgetMicros: 0, settledSpendMicros: 0,
    activeReservationsMicros: 0, proposedReservationMicros: 1 }).reason, 'budget_disabled');
  assert.throws(() => authorizeAiUsageReservation({ monthlyBudgetMicros: Number.MAX_SAFE_INTEGER,
    settledSpendMicros: Number.MAX_SAFE_INTEGER, activeReservationsMicros: 1, proposedReservationMicros: 1 }), DomainError);
});

test('AI reservation settlement exposes overruns for reconciliation without hiding actual charges', () => {
  assert.deepEqual(settleAiUsageReservation({ reservedMicros: 20, actualMicros: 30 }),
    { reservedMicros: 20, actualMicros: 30, reservationExceeded: true, overrunMicros: 10 });
  assert.deepEqual(settleAiUsageReservation({ reservedMicros: 20, actualMicros: 10 }),
    { reservedMicros: 20, actualMicros: 10, reservationExceeded: false, overrunMicros: 0 });
});

test('AI usage alert thresholds are monotonic and computed without floating point', () => {
  assert.equal(aiUsageAlertLevel({ budgetMicros: 10_000, spendMicros: 7_500, alert75: 75, alert90: 90 }), 'warning');
  assert.equal(aiUsageAlertLevel({ budgetMicros: 10_000, spendMicros: 9_000, alert75: 75, alert90: 90 }), 'critical');
  assert.equal(aiUsageAlertLevel({ budgetMicros: 10_000, spendMicros: 10_001, alert75: 75, alert90: 90 }), 'critical');
  assert.equal(aiUsageAlertLevel({ budgetMicros: 0, spendMicros: 4, alert75: 75, alert90: 90 }), 'none');
  assert.throws(() => aiUsageAlertLevel({ budgetMicros: 100, spendMicros: 1, alert75: 90, alert90: 75 }), DomainError);
});
