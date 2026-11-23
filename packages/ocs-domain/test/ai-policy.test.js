import assert from 'node:assert/strict';
import test from 'node:test';
import { AI_POLICY_DEFAULTS, canProposeAiScope, DomainError, validateAiPolicySettings } from '../src/index.js';

const invalid = (input) => assert.throws(() => validateAiPolicySettings(input), (error) => error instanceof DomainError && error.code === 'INVALID_INPUT');

test('AI policy settings normalize to an explicit provider-off default and allowlisted scopes', () => {
  assert.deepEqual(validateAiPolicySettings({}), AI_POLICY_DEFAULTS);
  const custom = validateAiPolicySettings({ provider: 'anthropic', model: 'demo-advanced', monthlyBudget: 250, alert75: 70, alert90: 95, capabilities: { search: false, financialChange: true }, knowledge: { syntheticClaims: false } });
  assert.equal(custom.provider, 'anthropic');
  assert.equal(custom.model, 'demo-advanced');
  assert.deepEqual(custom.capabilities, { ...AI_POLICY_DEFAULTS.capabilities, search: false, financialChange: true });
  assert.deepEqual(custom.knowledge, { approvedTemplates: true, syntheticClaims: false, internalNotes: false });
});

test('AI policy rejects provider execution, unknown model, invalid budget, and unsafe alert thresholds', () => {
  invalid({ provider: 'connected' });
  invalid({ model: 'claude-live' });
  invalid({ monthlyBudget: 5001 });
  invalid({ monthlyBudget: 1.5 });
  invalid({ alert75: 90, alert90: 90 });
  invalid({ alert75: -1, alert90: 99 });
  invalid({ capabilities: { exportAll: true } });
  invalid({ knowledge: { rawEmails: true } });
  invalid({ executionEnabled: true });
});

test('AI proposal scope authorization is shared, tenant-policy gated, role-aware, and fail-closed', () => {
  const policyCapabilities = { ...AI_POLICY_DEFAULTS.capabilities, search: true, internalTask: true, emailDraft: true, smsDraft: true, callNote: true, documentGeneration: true, portalPublish: true, signaturePacket: true, workflowChange: true, financialChange: true };
  assert.equal(canProposeAiScope('search', { policyCapabilities, actorCapabilities: ['claims.read'] }), true);
  assert.equal(canProposeAiScope('search', { policyCapabilities, actorCapabilities: ['tasks.read'] }), true);
  assert.equal(canProposeAiScope('search', { policyCapabilities, actorCapabilities: ['tasks.write'] }), false);
  assert.equal(canProposeAiScope('internalTask', { policyCapabilities, actorCapabilities: ['tasks.write', 'approvals.write'] }), true);
  assert.equal(canProposeAiScope('internalTask', { policyCapabilities, actorCapabilities: ['tasks.write'] }), false);
  assert.equal(canProposeAiScope('emailDraft', { policyCapabilities: { ...policyCapabilities, emailDraft: false }, actorCapabilities: ['approvals.write'] }), false);
  assert.equal(canProposeAiScope('portalPublish', { policyCapabilities, actorCapabilities: ['approvals.write', 'documents.publish'] }), true);
  assert.equal(canProposeAiScope('portalPublish', { policyCapabilities, actorCapabilities: ['documents.publish'] }), false);
  assert.equal(canProposeAiScope('smsDraft', { policyCapabilities, actorCapabilities: ['approvals.write'] }), true);
  assert.equal(canProposeAiScope('callNote', { policyCapabilities, actorCapabilities: ['approvals.write'] }), true);
  assert.equal(canProposeAiScope('documentGeneration', { policyCapabilities, actorCapabilities: ['approvals.write', 'documents.write'] }), true);
  assert.equal(canProposeAiScope('documentGeneration', { policyCapabilities, actorCapabilities: ['approvals.write'] }), false);
  assert.equal(canProposeAiScope('signaturePacket', { policyCapabilities, actorCapabilities: ['approvals.write'] }), true);
  assert.equal(canProposeAiScope('workflowChange', { policyCapabilities, actorCapabilities: ['approvals.write', 'workflows.manage'] }), true);
  assert.equal(canProposeAiScope('workflowChange', { policyCapabilities, actorCapabilities: ['approvals.write'] }), false);
  assert.equal(canProposeAiScope('financialChange', { policyCapabilities, actorCapabilities: ['approvals.write', 'claims.write'] }), false);
  assert.equal(canProposeAiScope('unknown', { policyCapabilities, actorCapabilities: ['approvals.write'] }), false);
  assert.equal(canProposeAiScope('search', { policyCapabilities, actorCapabilities: null }), false);
});

