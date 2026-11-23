import { fail } from './errors.js';
import { assertAiModelProposalCurrent, calculateAiWorstCaseReservationMicros, getAiModelProposal } from './ai-model-catalog.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const recordKeys = Object.freeze([
  'status', 'provider', 'model', 'rateCardVersion', 'sourceCheckedAt', 'currency', 'ratesPerMillionMicros',
  'maxInputTokens', 'maxOutputTokens', 'maxRequestCostMicros', 'proposedAt', 'proposedBy',
  'decidedAt', 'decidedBy', 'decisionReason',
]);

function requireActor(actorId) {
  if (typeof actorId !== 'string' || !uuidPattern.test(actorId)) fail('INVALID_INPUT', 'An agency Admin decision is required.');
}

function validateBudget(monthlyBudget) {
  if (!Number.isInteger(monthlyBudget) || monthlyBudget < 0 || monthlyBudget > 5000) {
    fail('INVALID_INPUT', 'The agency AI monthly budget is invalid.');
  }
}

function validateReason(reason, required) {
  if (reason === null || reason === undefined) {
    if (required) fail('INVALID_INPUT', 'A reason is required to reject an AI model proposal.');
    return null;
  }
  if (typeof reason !== 'string' || reason.trim().length < (required ? 8 : 1) || reason.length > 500
    || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(reason)) {
    fail('INVALID_INPUT', 'The AI model decision reason is invalid.');
  }
  return reason.trim();
}

function recordFromProposal(proposal, { actorId, now }) {
  const maxRequestCostMicros = calculateAiWorstCaseReservationMicros({
    pricing: proposal, maxInputTokens: proposal.maxInputTokens, maxOutputTokens: proposal.maxOutputTokens,
  });
  return Object.freeze({
    status: 'proposed', provider: proposal.provider, model: proposal.model, rateCardVersion: proposal.rateCardVersion,
    sourceCheckedAt: proposal.sourceCheckedAt, currency: proposal.currency,
    ratesPerMillionMicros: Object.freeze({ ...proposal.ratesPerMillionMicros }),
    maxInputTokens: proposal.maxInputTokens, maxOutputTokens: proposal.maxOutputTokens, maxRequestCostMicros,
    proposedAt: now.toISOString(), proposedBy: actorId, decidedAt: null, decidedBy: null, decisionReason: null,
  });
}

export function validateAiModelApprovalRecord(record, { monthlyBudget, now = new Date() } = {}) {
  validateBudget(monthlyBudget);
  if (record === null || record === undefined) return null;
  if (!record || typeof record !== 'object' || Array.isArray(record)
    || Object.keys(record).some((key) => !recordKeys.includes(key))
    || !['proposed', 'approved', 'rejected'].includes(record.status)) {
    fail('INVALID_INPUT', 'The agency AI model decision record is invalid.');
  }
  const catalog = getAiModelProposal(record.provider, record.model);
  if (!catalog || record.rateCardVersion !== catalog.rateCardVersion || record.sourceCheckedAt !== catalog.sourceCheckedAt
    || record.currency !== catalog.currency || !record.ratesPerMillionMicros || typeof record.ratesPerMillionMicros !== 'object'
    || Array.isArray(record.ratesPerMillionMicros)
    || Object.keys(record.ratesPerMillionMicros).length !== 4
    || Object.entries(catalog.ratesPerMillionMicros).some(([key, value]) => record.ratesPerMillionMicros[key] !== value)
    || record.maxInputTokens !== catalog.maxInputTokens || record.maxOutputTokens !== catalog.maxOutputTokens
    || record.maxRequestCostMicros !== calculateAiWorstCaseReservationMicros({
      pricing: catalog, maxInputTokens: catalog.maxInputTokens, maxOutputTokens: catalog.maxOutputTokens,
    }) || !uuidPattern.test(record.proposedBy ?? '') || !Number.isFinite(Date.parse(record.proposedAt))
    || !(now instanceof Date) || !Number.isFinite(now.getTime())) {
    fail('INVALID_INPUT', 'The agency AI model decision does not match a reviewed pricing snapshot.');
  }
  const undecided = record.status === 'proposed';
  if (undecided) {
    if (record.decidedAt !== null || record.decidedBy !== null || record.decisionReason !== null) {
      fail('INVALID_INPUT', 'A proposed AI model cannot include a decision.');
    }
  } else {
    if (!uuidPattern.test(record.decidedBy ?? '') || !Number.isFinite(Date.parse(record.decidedAt ?? ''))
      || record.status === 'rejected' && (typeof record.decisionReason !== 'string' || record.decisionReason.length < 8)
      || record.status === 'approved' && record.decisionReason !== null && typeof record.decisionReason !== 'string') {
      fail('INVALID_INPUT', 'The agency AI model decision metadata is incomplete.');
    }
    if (record.status === 'approved' && (monthlyBudget === 0 || BigInt(monthlyBudget) * 1_000_000n < BigInt(record.maxRequestCostMicros))) {
      fail('PRECONDITION_FAILED', 'The agency monthly budget must cover one maximum-cost model request before approval.', 409);
    }
  }
  validateReason(record.decisionReason, record.status === 'rejected');
  return Object.freeze({ ...record, ratesPerMillionMicros: Object.freeze({ ...record.ratesPerMillionMicros }) });
}

/** Bind an agency-approved decision to the exact current catalog pricing and token caps. */
export function resolveApprovedAiModelUsageBinding(record, {
  monthlyBudget, now = new Date(), maxPricingAgeDays = 30,
} = {}) {
  const validated = validateAiModelApprovalRecord(record, { monthlyBudget, now });
  if (!validated || validated.status !== 'approved') {
    fail('PRECONDITION_FAILED', 'An approved agency model decision is required for usage pricing.', 409);
  }
  const proposal = assertAiModelProposalCurrent(validated.provider, validated.model, { now, maxPricingAgeDays });
  if (validated.rateCardVersion !== proposal.rateCardVersion
    || validated.sourceCheckedAt !== proposal.sourceCheckedAt
    || validated.maxInputTokens !== proposal.maxInputTokens
    || validated.maxOutputTokens !== proposal.maxOutputTokens
    || validated.maxRequestCostMicros !== calculateAiWorstCaseReservationMicros({
      pricing: proposal, maxInputTokens: proposal.maxInputTokens, maxOutputTokens: proposal.maxOutputTokens,
    })) {
    fail('PRECONDITION_FAILED', 'The agency model approval no longer matches current pricing and caps.', 409);
  }
  return Object.freeze({
    provider: proposal.provider,
    model: proposal.model,
    rateCardVersion: proposal.rateCardVersion,
    sourceCheckedAt: proposal.sourceCheckedAt,
    currency: proposal.currency,
    ratesPerMillionMicros: Object.freeze({ ...proposal.ratesPerMillionMicros }),
    maxInputTokens: proposal.maxInputTokens,
    maxOutputTokens: proposal.maxOutputTokens,
    maxRequestCostMicros: validated.maxRequestCostMicros,
  });
}

export function transitionAiModelApproval(current, { action, provider, model, decisionReason } = {}, {
  actorId, monthlyBudget, now = new Date(), maxPricingAgeDays = 30,
} = {}) {
  validateBudget(monthlyBudget);
  requireActor(actorId);
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) fail('INVALID_INPUT', 'A valid decision time is required.');
  if (action === 'propose') {
    const proposal = assertAiModelProposalCurrent(provider, model, { now, maxPricingAgeDays });
    return validateAiModelApprovalRecord(recordFromProposal(proposal, { actorId, now }), { monthlyBudget, now });
  }
  const record = validateAiModelApprovalRecord(current, { monthlyBudget, now });
  if (!record || record.status !== 'proposed' || !['approve', 'reject'].includes(action)) {
    fail('PRECONDITION_FAILED', 'Only a pending agency AI model proposal can be decided.', 409);
  }
  if (action === 'approve' && (monthlyBudget === 0
    || BigInt(monthlyBudget) * 1_000_000n < BigInt(record.maxRequestCostMicros))) {
    fail('PRECONDITION_FAILED', 'The agency monthly budget must cover one maximum-cost model request before approval.', 409);
  }
  if (action === 'approve') assertAiModelProposalCurrent(record.provider, record.model, { now, maxPricingAgeDays });
  const reason = action === 'reject' ? validateReason(decisionReason, true) : validateReason(decisionReason, false);
  return validateAiModelApprovalRecord({
    ...record, status: action === 'approve' ? 'approved' : 'rejected', decidedAt: now.toISOString(),
    decidedBy: actorId, decisionReason: reason,
  }, { monthlyBudget, now });
}
