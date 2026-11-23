import assert from 'node:assert/strict';
import test from 'node:test';
import { AI_POLICY_DEFAULTS, DomainError, resolveApprovedAiModelUsageBinding, transitionAiModelApproval, validateAiPolicySettings } from '../src/index.js';

const actorId = '82111111-1111-4111-8111-111111111111';
const now = new Date('2026-11-04T12:00:00.000Z');
const decide = (record, request, monthlyBudget = 100) => transitionAiModelApproval(record, request, { actorId, monthlyBudget, now });

test('agency model proposals are versionable decisions and never turn on execution', () => {
  const proposed = decide(null, { action: 'propose', provider: 'anthropic', model: 'claude-haiku-5-5' });
  assert.equal(proposed.status, 'proposed');
  assert.equal(proposed.proposedBy, actorId);
  assert.equal(proposed.proposedAt, now.toISOString());
  assert.equal(proposed.maxRequestCostMicros, 22_048);
  const approved = decide(proposed, { action: 'approve' });
  assert.equal(approved.status, 'approved');
  assert.equal(approved.decidedBy, actorId);
  assert.equal(approved.decidedAt, now.toISOString());
  assert.equal(validateAiPolicySettings({ ...AI_POLICY_DEFAULTS, modelApproval: approved }).modelApproval.status, 'approved');
  assert.throws(() => decide(proposed, { action: 'approve' }, 0), (error) => error instanceof DomainError && error.code === 'PRECONDITION_FAILED');
  assert.throws(() => decide(proposed, { action: 'reject', decisionReason: 'no' }), (error) => error instanceof DomainError && error.code === 'INVALID_INPUT');
  assert.equal(decide(proposed, { action: 'reject', decisionReason: 'Needs a privacy review.' }).status, 'rejected');
});

test('approval snapshots cannot be forged, changed after decision, or made affordable by lowering budget', () => {
  const proposed = decide(null, { action: 'propose', provider: 'anthropic', model: 'claude-sonnet-5-5' });
  const approved = decide(proposed, { action: 'approve' });
  assert.throws(() => validateAiPolicySettings({ ...AI_POLICY_DEFAULTS, monthlyBudget: 0, modelApproval: approved }), (error) => error instanceof DomainError && error.code === 'PRECONDITION_FAILED');
  assert.throws(() => validateAiPolicySettings({ ...AI_POLICY_DEFAULTS, modelApproval: { ...proposed, maxRequestCostMicros: 1 } }), (error) => error instanceof DomainError && error.code === 'INVALID_INPUT');
  assert.throws(() => decide(approved, { action: 'reject', decisionReason: 'changed' }), (error) => error instanceof DomainError && error.code === 'PRECONDITION_FAILED');
});

test('approved model usage binding requires current catalog pricing, exact caps, and current approval age', () => {
  const proposed = decide(null, { action: 'propose', provider: 'anthropic', model: 'claude-haiku-5-5' });
  const approved = decide(proposed, { action: 'approve' });
  const binding = resolveApprovedAiModelUsageBinding(approved, { monthlyBudget: 100, now });
  assert.deepEqual({ provider: binding.provider, model: binding.model, rateCardVersion: binding.rateCardVersion,
    sourceCheckedAt: binding.sourceCheckedAt, maxInputTokens: binding.maxInputTokens,
    maxOutputTokens: binding.maxOutputTokens, maxRequestCostMicros: binding.maxRequestCostMicros }, {
    provider: 'anthropic', model: 'claude-haiku-5-5', rateCardVersion: 'anthropic-claude-haiku-5-5-2026-11-04',
    sourceCheckedAt: '2026-11-04', maxInputTokens: 100_000, maxOutputTokens: 4_096, maxRequestCostMicros: 22_048,
  });
  assert.equal(Object.isFrozen(binding.ratesPerMillionMicros), true);
  assert.throws(() => resolveApprovedAiModelUsageBinding(approved, { monthlyBudget: 100, now: new Date('2026-12-15T00:00:00Z') }),
    (error) => error instanceof DomainError && error.code === 'PRECONDITION_FAILED');
  assert.throws(() => transitionAiModelApproval(proposed, { action: 'approve' }, {
    actorId, monthlyBudget: 100, now: new Date('2026-12-15T00:00:00Z'),
  }), (error) => error instanceof DomainError && error.code === 'PRECONDITION_FAILED');
});
