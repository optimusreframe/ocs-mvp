const SAFE_PROVIDER_CODES = new Set(['provider_ambiguous', 'provider_rejected', 'provider_retryable']);

export class PortalDeliveryWorkerRestartRequiredError extends Error {
  constructor() {
    super('Portal delivery worker must restart to refresh tenant credentials.');
    this.name = 'PortalDeliveryWorkerRestartRequiredError';
    this.code = 'PORTAL_DELIVERY_RESTART_REQUIRED';
  }
}

export class PortalDeliveryWorkerInterruptedError extends Error {
  constructor() {
    super('Portal delivery worker operation was interrupted before provider transport.');
    this.name = 'PortalDeliveryWorkerInterruptedError';
    this.code = 'PORTAL_DELIVERY_INTERRUPTED';
  }
}

export class PortalDeliveryProviderError extends Error {
  constructor(code) {
    super('Portal delivery provider request failed.');
    this.name = 'PortalDeliveryProviderError';
    this.code = SAFE_PROVIDER_CODES.has(code) ? code : 'provider_ambiguous';
  }
}

export function createBoundedProviderSignal(signal, timeoutMs) {
  if (signal !== undefined && (!signal || typeof signal.addEventListener !== 'function' || typeof signal.aborted !== 'boolean')) {
    throw new TypeError('Portal delivery cancellation signal is invalid.');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) {
    throw new TypeError('Portal delivery timeout is outside the accepted range.');
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  timer.unref?.();
  return Object.freeze({
    signal: controller.signal,
    dispose() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    },
  });
}

export async function readBoundedProviderJson(response, { maxBytes = 16 * 1024 } = {}) {
  if (!response || !Number.isSafeInteger(maxBytes) || maxBytes < 1
    || typeof response.body?.getReader !== 'function') throw new PortalDeliveryProviderError('provider_ambiguous');
  const declaredLength = response.headers?.get?.('content-length');
  if (typeof declaredLength === 'string' && /^\d+$/.test(declaredLength) && Number(declaredLength) > maxBytes) {
    await response.body.cancel().catch(() => {});
    throw new PortalDeliveryProviderError('provider_ambiguous');
  }
  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  let text;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array) || value.byteLength > maxBytes - totalBytes) {
        await reader.cancel().catch(() => {});
        throw new PortalDeliveryProviderError('provider_ambiguous');
      }
      totalBytes += value.byteLength;
      chunks.push(Buffer.from(value));
    }
    text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, totalBytes));
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error instanceof PortalDeliveryProviderError) throw error;
    throw new PortalDeliveryProviderError('provider_ambiguous');
  } finally {
    reader.releaseLock();
  }
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid provider response');
    return value;
  } catch {
    throw new PortalDeliveryProviderError('provider_ambiguous');
  }
}

export function providerFailureForStatus(status) {
  if (status === 429) return 'provider_retryable';
  if (Number.isInteger(status) && status >= 400 && status < 500 && status !== 408) return 'provider_rejected';
  return 'provider_ambiguous';
}
