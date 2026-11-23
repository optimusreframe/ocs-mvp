import test from 'node:test';
import assert from 'node:assert/strict';
import { aiUsageProgressPercent, formatAiUsageReservationStatus, formatAiUsageUsdMicros } from './ai-usage-dashboard.js';

test('AI usage display formats microdollars without floating-point drift', () => {
  assert.equal(formatAiUsageUsdMicros('0'), '$0.00');
  assert.equal(formatAiUsageUsdMicros('52500'), '$0.05');
  assert.equal(formatAiUsageUsdMicros('80500000'), '$80.50');
  assert.equal(formatAiUsageUsdMicros('9007199254740993'), '$9,007,199,254.74');
  assert.throws(() => formatAiUsageUsdMicros('-1'), /unsigned microdollar/);
  assert.throws(() => formatAiUsageUsdMicros(1), /unsigned microdollar/);
});

test('AI usage progress uses integer ratios and remains unbounded when the tenant is over budget', () => {
  assert.equal(aiUsageProgressPercent({ monthlyBudgetMicros: '100000000', committedMicros: '81250000' }), 81.25);
  assert.equal(aiUsageProgressPercent({ monthlyBudgetMicros: '100000000', committedMicros: '120000000' }), 120);
  assert.equal(aiUsageProgressPercent({ monthlyBudgetMicros: '0', committedMicros: '0' }), 0);
  assert.throws(() => aiUsageProgressPercent({ monthlyBudgetMicros: '1.5', committedMicros: '0' }), /summary is invalid/);
});

test('AI usage reservation status identifies provider-started amounts without implying settlement', () => {
  assert.equal(formatAiUsageReservationStatus({activeReservations:'2',providerStartedReservations:'1',providerStartedReservedMicros:'52500',settledReservations:'4'}),
    '2 active · 1 provider-started awaiting settlement ($0.05 held) · 4 settled · USD · provider execution disabled.');
  assert.throws(() => formatAiUsageReservationStatus({activeReservations:'1',providerStartedReservations:'-1',providerStartedReservedMicros:'0',settledReservations:'0'}), /status is invalid/);
});
