const MAX_ATTEMPTS = 5;
const MAX_RETRY_SECONDS = 3600;

/** Map one provider response to a durable decision. Ambiguous outcomes never auto-retry. */
export function decidePortalDeliveryOutcome({ result, error, attempt, maxAttempts = MAX_ATTEMPTS, now = new Date() } = {}) {
  if (!Number.isSafeInteger(attempt) || attempt < 1 || attempt > MAX_ATTEMPTS
    || !Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > MAX_ATTEMPTS
    || !(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new TypeError('Portal delivery attempt context is invalid.');
  }
  if (result !== undefined) {
    if (!result || result.status !== 'accepted' || typeof result.providerReceipt !== 'string'
      || !/^[A-Za-z0-9._:-]{1,200}$/.test(result.providerReceipt)) {
      return Object.freeze({ status: 'review_required', failureCode: 'provider_ambiguous' });
    }
    return Object.freeze({ status: 'delivered', providerReceipt: result.providerReceipt });
  }
  if (error?.code === 'provider_rejected') return Object.freeze({ status: 'failed', failureCode: 'provider_rejected' });
  if (error?.code === 'provider_retryable') {
    if (attempt >= maxAttempts) return Object.freeze({ status: 'failed', failureCode: 'attempts_exhausted' });
    const retryAfterSeconds = Math.min(MAX_RETRY_SECONDS, 30 * (2 ** Math.min(attempt - 1, 7)));
    return Object.freeze({
      status: 'retry', failureCode: 'provider_retryable', retryAfterSeconds,
      availableAt: new Date(now.getTime() + retryAfterSeconds * 1000).toISOString(),
    });
  }
  return Object.freeze({ status: 'review_required', failureCode: 'provider_ambiguous' });
}
