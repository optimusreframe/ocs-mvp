import { fail } from './errors.js';

const TOKEN_CATEGORIES = Object.freeze(['input', 'cachedInput', 'cacheWrite', 'output']);
const USAGE_FIELDS = Object.freeze(['inputTokens', 'cachedInputTokens', 'cacheWriteTokens', 'outputTokens']);
const MAX_TOKENS_PER_CATEGORY = 1_000_000_000;
const MICROS_PER_USD = 1_000_000;
const TOKENS_PER_MILLION = 1_000_000;

function requireRecord(value, label, allowedKeys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => !allowedKeys.includes(key))) {
    fail('VALIDATION_ERROR', `${label} contains unsupported fields.`);
  }
}

function requireNonNegativeSafeInteger(value, label, maximum = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum) {
    fail('VALIDATION_ERROR', `${label} must be a bounded non-negative integer.`);
  }
}

function normalizePricing(pricing) {
  requireRecord(pricing, 'AI pricing', ['provider', 'model', 'rateCardVersion', 'currency', 'ratesPerMillionMicros']);
  if (!['openai', 'anthropic'].includes(pricing.provider)
    || typeof pricing.model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(pricing.model)
    || typeof pricing.rateCardVersion !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/.test(pricing.rateCardVersion)
    || pricing.currency !== 'USD') {
    fail('VALIDATION_ERROR', 'AI pricing identity or currency is unsupported.');
  }
  const rates = pricing.ratesPerMillionMicros;
  requireRecord(rates, 'AI token rates', TOKEN_CATEGORIES);
  if (TOKEN_CATEGORIES.some((category) => !Object.hasOwn(rates, category))) {
    fail('VALIDATION_ERROR', 'AI token rates must define every billable token category.');
  }
  for (const category of TOKEN_CATEGORIES) requireNonNegativeSafeInteger(rates[category], `AI ${category} rate`);
  return pricing;
}

/** Calculate conservatively in USD microdollars using a versioned rate snapshot supplied by trusted configuration. */
export function calculateAiUsageCostMicros({ usage, pricing } = {}) {
  requireRecord(usage, 'AI usage', USAGE_FIELDS);
  const counts = Object.fromEntries(USAGE_FIELDS.map((field) => {
    const value = usage[field] ?? 0;
    requireNonNegativeSafeInteger(value, field, MAX_TOKENS_PER_CATEGORY);
    return [field, value];
  }));
  if (USAGE_FIELDS.every((field) => counts[field] === 0)) fail('VALIDATION_ERROR', 'AI usage must include at least one token.');

  const rateCard = normalizePricing(pricing);
  const mapping = {
    inputTokens: 'input',
    cachedInputTokens: 'cachedInput',
    cacheWriteTokens: 'cacheWrite',
    outputTokens: 'output',
  };
  let numerator = 0n;
  for (const [field, category] of Object.entries(mapping)) {
    numerator += BigInt(counts[field]) * BigInt(rateCard.ratesPerMillionMicros[category]);
  }
  const cost = (numerator + BigInt(TOKENS_PER_MILLION - 1)) / BigInt(TOKENS_PER_MILLION);
  if (cost > BigInt(Number.MAX_SAFE_INTEGER)) fail('VALIDATION_ERROR', 'Calculated AI usage cost exceeds the supported range.');
  return Number(cost);
}

/** Decide whether a proposed reservation fits after settled spend and all still-open reservations. */
export function authorizeAiUsageReservation({ monthlyBudgetMicros, settledSpendMicros, activeReservationsMicros, proposedReservationMicros } = {}) {
  for (const [field, value] of Object.entries({ monthlyBudgetMicros, settledSpendMicros, activeReservationsMicros, proposedReservationMicros })) {
    requireNonNegativeSafeInteger(value, field);
  }
  const budget = BigInt(monthlyBudgetMicros);
  const committed = BigInt(settledSpendMicros) + BigInt(activeReservationsMicros);
  const proposed = BigInt(proposedReservationMicros);
  if (committed > BigInt(Number.MAX_SAFE_INTEGER)) fail('VALIDATION_ERROR', 'Committed AI usage exceeds the supported range.');
  if (budget === 0n) return Object.freeze({ allowed: false, reason: 'budget_disabled', committedMicros: Number(committed), remainingMicros: 0 });
  if (proposed === 0n) fail('VALIDATION_ERROR', 'AI usage reservation must be greater than zero.');
  const total = committed + proposed;
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) fail('VALIDATION_ERROR', 'Proposed AI usage exceeds the supported range.');
  if (total > budget) {
    const remaining = budget > committed ? budget - committed : 0n;
    return Object.freeze({ allowed: false, reason: 'budget_exceeded', committedMicros: Number(committed), remainingMicros: Number(remaining) });
  }
  return Object.freeze({ allowed: true, reason: null, committedMicros: Number(total), remainingMicros: Number(budget - total) });
}

/** Track whether actual provider settlement exceeded its pre-call reservation. */
export function settleAiUsageReservation({ reservedMicros, actualMicros } = {}) {
  requireNonNegativeSafeInteger(reservedMicros, 'reservedMicros');
  requireNonNegativeSafeInteger(actualMicros, 'actualMicros');
  if (reservedMicros === 0) fail('VALIDATION_ERROR', 'AI usage reservation must be greater than zero.');
  return Object.freeze({ reservedMicros, actualMicros, reservationExceeded: actualMicros > reservedMicros,
    overrunMicros: Math.max(0, actualMicros - reservedMicros) });
}

export function aiUsageAlertLevel({ budgetMicros, spendMicros, alert75, alert90 } = {}) {
  for (const [field, value] of Object.entries({ budgetMicros, spendMicros })) requireNonNegativeSafeInteger(value, field);
  for (const [field, value] of Object.entries({ alert75, alert90 })) {
    if (!Number.isInteger(value) || value < 0 || value > 100) fail('VALIDATION_ERROR', `${field} must be a percentage from 0 to 100.`);
  }
  if (alert75 >= alert90) fail('VALIDATION_ERROR', 'AI usage alert thresholds must increase.');
  if (budgetMicros === 0 || spendMicros === 0) return 'none';
  const ratioNumerator = BigInt(spendMicros) * 100n;
  const budget = BigInt(budgetMicros);
  if (ratioNumerator >= BigInt(alert90) * budget) return 'critical';
  if (ratioNumerator >= BigInt(alert75) * budget) return 'warning';
  return 'none';
}
