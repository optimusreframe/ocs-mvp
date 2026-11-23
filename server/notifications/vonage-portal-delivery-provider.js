import { normalizePortalContact } from './portal-contact-fingerprint.js';
import { createBoundedProviderSignal, PortalDeliveryProviderError, providerFailureForStatus, readBoundedProviderJson } from './portal-delivery-provider-error.js';

export const VONAGE_MESSAGES_ENDPOINT = 'https://api.nexmo.com/v1/messages';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validateConfiguration({ apiKey, apiSecret, authorizationProvider, senderId, fetchImpl, timeoutMs }) {
  const basicCredentialsValid = typeof apiKey === 'string' && /^[A-Za-z0-9_-]{4,128}$/.test(apiKey)
    && typeof apiSecret === 'string' && apiSecret.length >= 8 && apiSecret.length <= 512
    && !/[\u0000-\u0020\u007f]/.test(apiSecret);
  const jwtProviderValid = authorizationProvider?.kind === 'vonage-application-jwt'
    && typeof authorizationProvider.getAuthorizationHeader === 'function';
  if (basicCredentialsValid === Boolean(jwtProviderValid)
    || (!basicCredentialsValid && !jwtProviderValid)
    || typeof senderId !== 'string' || !/^[A-Za-z0-9+.-]{3,40}$/.test(senderId)
    || typeof fetchImpl !== 'function' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) {
    throw new TypeError('Vonage portal delivery configuration is invalid.');
  }
}

/** Vonage SMS adapter. It is inert until explicitly invoked by an approved delivery worker. */
export function createVonagePortalDeliveryProvider({ apiKey, apiSecret, authorizationProvider, senderId, fetchImpl = globalThis.fetch, timeoutMs = 10_000 } = {}) {
  validateConfiguration({ apiKey, apiSecret, authorizationProvider, senderId, fetchImpl, timeoutMs });
  const basicAuthorization = typeof apiKey === 'string' && typeof apiSecret === 'string'
    ? `Basic ${Buffer.from(`${apiKey}:${apiSecret}`, 'utf8').toString('base64')}` : undefined;
  return Object.freeze({
    kind: 'vonage-portal-delivery',
    timeoutMs,
    async send({ intentId, kind, channel = 'sms', destination, body, signal } = {}) {
      if (!UUID.test(intentId ?? '') || !['portal_step_up', 'customer_welcome'].includes(kind) || channel !== 'sms'
        || typeof body !== 'string' || body.length < 1 || body.length > 3200
        || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body)) {
        throw new TypeError('Vonage portal delivery message is invalid.');
      }
      let to;
      try { to = normalizePortalContact('sms', destination).slice(1); }
      catch { throw new TypeError('Vonage portal delivery destination is invalid.'); }
      const bounded = createBoundedProviderSignal(signal, timeoutMs);
      try {
        if (bounded.signal.aborted) throw new PortalDeliveryProviderError('provider_ambiguous');
        let authorization = basicAuthorization;
        if (authorizationProvider) {
          try { authorization = authorizationProvider.getAuthorizationHeader(); }
          catch { throw new PortalDeliveryProviderError('provider_rejected'); }
          if (typeof authorization !== 'string' || !/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization)) {
            throw new PortalDeliveryProviderError('provider_rejected');
          }
        }
        if (bounded.signal.aborted) throw new PortalDeliveryProviderError('provider_ambiguous');
        let response;
        try {
          response = await fetchImpl(VONAGE_MESSAGES_ENDPOINT, {
            method: 'POST',
            redirect: 'error',
            signal: bounded.signal,
            headers: { authorization, 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ channel: 'sms', message_type: 'text', to, from: senderId, text: body, client_ref: intentId }),
          });
        } catch {
          throw new PortalDeliveryProviderError('provider_ambiguous');
        }
        if (!response?.ok) throw new PortalDeliveryProviderError(providerFailureForStatus(response?.status));
        const result = await readBoundedProviderJson(response);
        if (typeof result.message_uuid !== 'string' || !UUID.test(result.message_uuid)) {
          throw new PortalDeliveryProviderError('provider_ambiguous');
        }
        return Object.freeze({ status: 'accepted', providerReceipt: `vonage:${result.message_uuid}` });
      } finally {
        bounded.dispose();
      }
    },
  });
}
