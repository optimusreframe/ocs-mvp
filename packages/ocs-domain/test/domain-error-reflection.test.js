import assert from 'node:assert/strict';
import test from 'node:test';
import { AI_POLICY_DEFAULTS, DomainError, createClaim, createSupportGrantRequest,
  validateAiPolicySettings, validateClaimDocumentCandidates, validateCustomFieldDefinition } from '../src/index.js';

const canary = '<img src=x onerror=synthetic-canary>';
const expectSafeDomainError = (run) => assert.throws(run, (error) =>
  error instanceof DomainError && !error.message.includes(canary));

test('domain validation errors do not reflect caller-controlled field names or values', () => {
  const context = { agencyId: 'agency-a', actor: { id: 'actor-a', agencyId: 'agency-a' }, permissions: ['claims.create'] };
  const validId = '11111111-1111-4111-8111-111111111111';

  expectSafeDomainError(() => validateAiPolicySettings({ capabilities: { [canary]: true } }));
  expectSafeDomainError(() => validateAiPolicySettings({ [canary]: 'unexpected' }));
  expectSafeDomainError(() => validateClaimDocumentCandidates('policy_declaration', { [canary]: { [canary]: { value: canary } } }));
  expectSafeDomainError(() => validateCustomFieldDefinition({ entityType: 'client', fieldKey: 'demo_field',
    label: 'Synthetic field', fieldType: 'text', readRoles: [canary] }));
  expectSafeDomainError(() => createSupportGrantRequest({ id: validId, agencyId: validId, claimId: validId,
    requesterId: validId, requestedAt: canary }));
  expectSafeDomainError(() => createClaim({ clientId: canary, propertyId: 'property-a', lossType: 'water', lossDate: '2026-10-01' }, context));
  assert.equal(validateAiPolicySettings({}).provider, AI_POLICY_DEFAULTS.provider);
});
