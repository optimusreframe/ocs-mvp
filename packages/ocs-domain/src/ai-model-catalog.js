import { fail } from './errors.js';

const microsPerMillion = 1_000_000n;
const tokenLimit = 1_000_000_000;
const sourceCheckedAt = '2026-11-04';

/** Public-price snapshots for review only. No entry is approved or executable. */
export const AI_MODEL_PROPOSALS = Object.freeze([
  Object.freeze({
    provider: 'anthropic', model: 'claude-haiku-5-5', label: 'Claude Haiku 5.5',
    status: 'proposed', enabled: false, approvedAt: null,
    sourceUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
    modelSourceUrl: 'https://platform.claude.com/docs/en/models/overview',
    sourceCheckedAt, rateCardVersion: 'anthropic-claude-haiku-5-5-2026-11-04', currency: 'USD',
    // The policy extraction cap remains at/below the published 100k pricing tier.
    maxInputTokens: 100_000, maxOutputTokens: 4_096,
    ratesPerMillionMicros: Object.freeze({ input: 100_000, cachedInput: 10_000, cacheWrite: 200_000, output: 500_000 }),
  }),
  Object.freeze({
    provider: 'anthropic', model: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5',
    status: 'proposed', enabled: false, approvedAt: null,
    sourceUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
    modelSourceUrl: 'https://platform.claude.com/docs/en/models/overview',
    sourceCheckedAt, rateCardVersion: 'anthropic-claude-sonnet-5-5-2026-11-04', currency: 'USD',
    maxInputTokens: 100_000, maxOutputTokens: 4_096,
    // The one-hour cache-write tier is used as the conservative input rate.
    ratesPerMillionMicros: Object.freeze({ input: 2_000_000, cachedInput: 100_000, cacheWrite: 4_000_000, output: 10_000_000 }),
  }),
]);

export function getAiModelProposal(provider, model) {
  return AI_MODEL_PROPOSALS.find((entry) => entry.provider === provider && entry.model === model) ?? null;
}

/** Require a recent source-controlled proposal before accepting a new agency decision. */
export function assertAiModelProposalCurrent(provider, model, { now = new Date(), maxPricingAgeDays = 30 } = {}) {
  const entry = getAiModelProposal(provider, model);
  if (!entry || entry.status !== 'proposed' || entry.enabled !== false || !(now instanceof Date)
    || !Number.isFinite(now.getTime()) || !Number.isInteger(maxPricingAgeDays)
    || maxPricingAgeDays < 1 || maxPricingAgeDays > 365) {
    fail('PRECONDITION_FAILED', 'AI model proposal is unknown or unavailable.', 409);
  }
  const checkedAt = Date.parse(`${entry.sourceCheckedAt}T00:00:00.000Z`);
  const age = now.getTime() - checkedAt;
  if (!Number.isFinite(checkedAt) || age < 0 || age > maxPricingAgeDays * 86_400_000) {
    fail('PRECONDITION_FAILED', 'AI model pricing snapshot is stale or invalid.', 409);
  }
  return entry;
}

/** Resolve only source-controlled catalog records; caller-supplied approval objects are never trusted. */
export function assertAiModelExecutionApproved(provider, model, { now = new Date(), maxPricingAgeDays = 30 } = {}) {
  const entry = getAiModelProposal(provider, model);
  if (!entry || entry.status !== 'approved' || entry.enabled !== true || typeof entry.approvedAt !== 'string'
    || !Number.isFinite(Date.parse(entry.approvedAt)) || !(now instanceof Date) || !Number.isFinite(now.getTime())
    || !Number.isInteger(maxPricingAgeDays) || maxPricingAgeDays < 1 || maxPricingAgeDays > 365) {
    fail('PRECONDITION_FAILED', 'AI model is not approved for execution.', 409);
  }
  const checkedAt = Date.parse(`${entry.sourceCheckedAt}T00:00:00.000Z`);
  const age = now.getTime() - checkedAt;
  if (!Number.isFinite(checkedAt) || age < 0 || age > maxPricingAgeDays * 86_400_000) {
    fail('PRECONDITION_FAILED', 'AI model pricing snapshot is stale or invalid.', 409);
  }
  return entry;
}

/**
 * Computes the ceiling reservation for a hard cap on total input and output tokens.
 * It assumes every input token uses the most expensive configured input category.
 */
export function calculateAiWorstCaseReservationMicros({ pricing, maxInputTokens, maxOutputTokens } = {}) {
  const rates = pricing?.ratesPerMillionMicros;
  const validRates = rates && ['input', 'cachedInput', 'cacheWrite', 'output'].every((key) =>
    Number.isSafeInteger(rates[key]) && rates[key] >= 0 && rates[key] <= 999_999_999);
  const pricingCaps = [pricing?.maxInputTokens, pricing?.maxOutputTokens];
  const hasPricingCaps = pricingCaps.some((value) => value !== undefined);
  const validPricingCaps = !hasPricingCaps || pricingCaps.every((value) =>
    Number.isSafeInteger(value) && value >= 1 && value <= tokenLimit);
  if (!validRates || typeof pricing.provider !== 'string' || typeof pricing.model !== 'string'
    || !validPricingCaps
    || !Number.isSafeInteger(maxInputTokens) || maxInputTokens < 1 || maxInputTokens > tokenLimit
    || !Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1 || maxOutputTokens > tokenLimit) {
    fail('INVALID_INPUT', 'AI usage caps and pricing are required to calculate a bounded reservation.');
  }
  if (hasPricingCaps && (maxInputTokens > pricing.maxInputTokens || maxOutputTokens > pricing.maxOutputTokens)) {
    fail('INVALID_INPUT', 'AI usage caps exceed the model pricing snapshot limits.');
  }
  const worstInputRate = BigInt(Math.max(rates.input, rates.cachedInput, rates.cacheWrite));
  const numerator = BigInt(maxInputTokens) * worstInputRate + BigInt(maxOutputTokens) * BigInt(rates.output);
  const cost = (numerator + microsPerMillion - 1n) / microsPerMillion;
  if (cost < 1n || cost > BigInt(Number.MAX_SAFE_INTEGER)) {
    fail('INVALID_INPUT', 'AI worst-case reservation is outside supported bounds.');
  }
  return Number(cost);
}

export function assertAiReservationCoversTokenCaps({ pricing, reservationCostMicros, maxInputTokens, maxOutputTokens } = {}) {
  if (!Number.isSafeInteger(reservationCostMicros) || reservationCostMicros < 1) {
    fail('INVALID_INPUT', 'AI usage reservation must be a positive integer.');
  }
  const requiredMicros = calculateAiWorstCaseReservationMicros({ pricing, maxInputTokens, maxOutputTokens });
  if (reservationCostMicros < requiredMicros) {
    fail('PRECONDITION_FAILED', 'AI usage reservation is below its configured worst-case token cost.', 409);
  }
  return Object.freeze({ requiredMicros, reservationCostMicros, covered: true });
}
