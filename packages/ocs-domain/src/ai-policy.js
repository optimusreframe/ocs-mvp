import { fail } from './errors.js';
import { validateAiModelApprovalRecord } from './ai-model-approval.js';

export const AI_POLICY_DEFAULTS = Object.freeze({
  provider: 'none',
  model: 'demo-balanced',
  monthlyBudget: 100,
  alert75: 75,
  alert90: 90,
  capabilities: Object.freeze({ search: true, internalTask: true, emailDraft: true, smsDraft: false, callNote: false, documentGeneration: false, portalPublish: false, signaturePacket: false, workflowChange: false, financialChange: false }),
  knowledge: Object.freeze({ approvedTemplates: true, syntheticClaims: true, internalNotes: false }),
  modelApproval: null,
});

const providers = new Set(['none', 'openai', 'anthropic']);
const models = new Set(['demo-fast', 'demo-balanced', 'demo-advanced']);
const capabilityKeys = Object.keys(AI_POLICY_DEFAULTS.capabilities);
const knowledgeKeys = Object.keys(AI_POLICY_DEFAULTS.knowledge);
const aiScopeRoleRequirements = Object.freeze({
  search: Object.freeze([['clients.read', 'claims.read', 'tasks.read']]),
  internalTask: Object.freeze([['tasks.write'], ['approvals.write']]),
  emailDraft: Object.freeze([['approvals.write']]),
  smsDraft: Object.freeze([['approvals.write']]),
  callNote: Object.freeze([['approvals.write']]),
  documentGeneration: Object.freeze([['approvals.write'], ['documents.write', 'documents.templates.manage']]),
  portalPublish: Object.freeze([['approvals.write'], ['documents.publish']]),
  signaturePacket: Object.freeze([['approvals.write']]),
  workflowChange: Object.freeze([['approvals.write'], ['workflows.manage']]),
  financialChange: Object.freeze([]),
});

/** Shared fail-closed scope check for API and client affordances. */
export function canProposeAiScope(scope, { policyCapabilities, actorCapabilities } = {}) {
  const requirements = aiScopeRoleRequirements[scope];
  if (!requirements || scope === 'financialChange' || policyCapabilities?.[scope] !== true || !Array.isArray(actorCapabilities)) return false;
  const granted = new Set(actorCapabilities);
  return requirements.every((alternatives) => alternatives.some((capability) => granted.has(capability)));
}

function booleanSettings(value, allowedKeys, label, defaults) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('INVALID_INPUT', `${label} must be an object.`);
  if (Object.keys(value).some((key) => !allowedKeys.includes(key))) fail('INVALID_INPUT', `${label} contains an unsupported option.`);
  return Object.fromEntries(allowedKeys.map((key) => {
    const setting = value[key] ?? defaults[key];
    if (typeof setting !== 'boolean') fail('INVALID_INPUT', `${label}.${key} must be a boolean.`);
    return [key, setting];
  }));
}

export function validateAiPolicySettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('INVALID_INPUT', 'AI policy settings must be an object.');
  if (Object.keys(input).some((key) => !['provider', 'model', 'monthlyBudget', 'alert75', 'alert90', 'capabilities', 'knowledge', 'modelApproval'].includes(key))) {
    fail('INVALID_INPUT', 'AI policy contains an unsupported setting.');
  }

  const provider = input.provider ?? AI_POLICY_DEFAULTS.provider;
  const model = input.model ?? AI_POLICY_DEFAULTS.model;
  if (!providers.has(provider)) fail('INVALID_INPUT', 'Select a supported provider proposal.');
  if (!models.has(model)) fail('INVALID_INPUT', 'Select a supported demo model alias.');

  const monthlyBudget = input.monthlyBudget ?? AI_POLICY_DEFAULTS.monthlyBudget;
  const alert75 = input.alert75 ?? AI_POLICY_DEFAULTS.alert75;
  const alert90 = input.alert90 ?? AI_POLICY_DEFAULTS.alert90;
  for (const [key, value, maximum] of [['monthlyBudget', monthlyBudget, 5000], ['alert75', alert75, 100], ['alert90', alert90, 100]]) {
    if (!Number.isInteger(value) || value < 0 || value > maximum) fail('INVALID_INPUT', `${key} must be a whole number between 0 and ${maximum}.`);
  }
  if (alert75 >= alert90) fail('INVALID_INPUT', 'The critical alert must be greater than the first alert.');

  const modelApproval = validateAiModelApprovalRecord(input.modelApproval ?? null, { monthlyBudget });
  return {
    provider,
    model,
    monthlyBudget,
    alert75,
    alert90,
    capabilities: booleanSettings(input.capabilities ?? AI_POLICY_DEFAULTS.capabilities, capabilityKeys, 'capabilities', AI_POLICY_DEFAULTS.capabilities),
    knowledge: booleanSettings(input.knowledge ?? AI_POLICY_DEFAULTS.knowledge, knowledgeKeys, 'knowledge', AI_POLICY_DEFAULTS.knowledge),
    modelApproval,
  };
}
