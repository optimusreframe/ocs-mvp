import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AI_MODEL_PROPOSALS,
  assertAiModelExecutionApproved,
  assertAiReservationCoversTokenCaps,
  calculateAiWorstCaseReservationMicros,
  DomainError,
  getAiModelProposal,
} from '../src/index.js';

test('public Claude rate snapshots are proposals and the execution catalog is closed', () => {
  assert.equal(AI_MODEL_PROPOSALS.length, 2);
  for (const entry of AI_MODEL_PROPOSALS) {
    assert.equal(entry.provider, 'anthropic');
    assert.equal(entry.status, 'proposed');
    assert.equal(entry.enabled, false);
    assert.equal(entry.approvedAt, null);
    assert.match(entry.sourceUrl, /^https:\/\/platform\.claude\.com\//);
    assert.match(entry.modelSourceUrl, /^https:\/\/platform\.claude\.com\//);
    assert.throws(() => assertAiModelExecutionApproved(entry.provider, entry.model), (error) => error instanceof DomainError && error.code === 'PRECONDITION_FAILED');
  }
  assert.throws(() => assertAiModelExecutionApproved({
    provider: 'anthropic', model: 'attacker-supplied', status: 'approved', enabled: true,
    approvedAt: '2026-11-04T00:00:00.000Z', sourceCheckedAt: '2026-11-04',
  }), (error) => error instanceof DomainError && error.code === 'PRECONDITION_FAILED');
  assert.equal(getAiModelProposal('anthropic', 'claude-haiku-5-5').maxInputTokens, 100_000);
  assert.equal(getAiModelProposal('openai', 'gpt-6-luna'), null);
});

test('worst-case reservation uses the highest input category and exact ceiling arithmetic', () => {
  const haiku = getAiModelProposal('anthropic', 'claude-haiku-5-5');
  const sonnet = getAiModelProposal('anthropic', 'claude-sonnet-5-5');
  assert.equal(calculateAiWorstCaseReservationMicros({
    pricing: haiku, maxInputTokens: haiku.maxInputTokens, maxOutputTokens: haiku.maxOutputTokens,
  }), 22_048);
  assert.equal(calculateAiWorstCaseReservationMicros({
    pricing: sonnet, maxInputTokens: sonnet.maxInputTokens, maxOutputTokens: sonnet.maxOutputTokens,
  }), 440_960);
  assert.equal(calculateAiWorstCaseReservationMicros({
    pricing: { ...haiku, ratesPerMillionMicros: { input: 1, cachedInput: 1, cacheWrite: 1, output: 1 } },
    maxInputTokens: 1, maxOutputTokens: 1,
  }), 1, 'fractional microdollars round upward');
});

test('reservation validation refuses caps without exact worst-case coverage', () => {
  const proposal = getAiModelProposal('anthropic', 'claude-haiku-5-5');
  assert.deepEqual(assertAiReservationCoversTokenCaps({
    pricing: proposal, reservationCostMicros: 22_048,
    maxInputTokens: proposal.maxInputTokens, maxOutputTokens: proposal.maxOutputTokens,
  }), { requiredMicros: 22_048, reservationCostMicros: 22_048, covered: true });
  assert.throws(() => assertAiReservationCoversTokenCaps({
    pricing: proposal, reservationCostMicros: 22_047,
    maxInputTokens: proposal.maxInputTokens, maxOutputTokens: proposal.maxOutputTokens,
  }), (error) => error instanceof DomainError && error.code === 'PRECONDITION_FAILED');
  assert.throws(() => calculateAiWorstCaseReservationMicros({
    pricing: proposal, maxInputTokens: 100_001, maxOutputTokens: proposal.maxOutputTokens,
  }), (error) => error instanceof DomainError && error.code === 'INVALID_INPUT');
});
