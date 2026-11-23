import { normalizePortalContact } from './portal-contact-fingerprint.js';
import { createBoundedProviderSignal, PortalDeliveryProviderError, PortalDeliveryWorkerInterruptedError,
  PortalDeliveryWorkerRestartRequiredError, providerFailureForStatus, readBoundedProviderJson } from './portal-delivery-provider-error.js';

export const GMAIL_SEND_ENDPOINT = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SUBJECTS = Object.freeze({
  portal_step_up: 'Your OCS portal verification code',
  customer_welcome: 'Welcome to your OCS claim portal',
});

function validateConfiguration({ accessToken, accessTokenProvider, fromAddress, fetchImpl, timeoutMs }) {
  const staticTokenValid = typeof accessToken === 'string' && accessToken.length >= 16 && accessToken.length <= 8192
    && !/[\u0000-\u0020\u007f]/.test(accessToken);
  const renewableTokenValid = accessTokenProvider && accessTokenProvider.kind === 'gmail-oauth-refresh-token'
    && typeof accessTokenProvider.getAccessToken === 'function';
  if (staticTokenValid === Boolean(renewableTokenValid)
    || (!staticTokenValid && !renewableTokenValid)
    || typeof fetchImpl !== 'function' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) {
    throw new TypeError('Gmail portal delivery configuration is invalid.');
  }
  let canonicalFrom;
  try { canonicalFrom = normalizePortalContact('email', fromAddress); }
  catch { throw new TypeError('Gmail portal delivery sender address is invalid.'); }
  if (canonicalFrom !== fromAddress) throw new TypeError('Gmail portal delivery sender address must be canonical.');
}

function encodeBody(body) {
  const base64 = Buffer.from(body, 'utf8').toString('base64');
  return base64.match(/.{1,76}/g)?.join('\r\n') ?? '';
}

function createRawMessage({ fromAddress, destination, body, subject, intentId }) {
  const messageId = `<ocs-${intentId}@${fromAddress.slice(fromAddress.indexOf('@') + 1)}>`;
  const mime = [
    `From: OCS Client Portal <${fromAddress}>`,
    `To: ${destination}`,
    `Subject: ${subject}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    encodeBody(body),
  ].join('\r\n');
  return Buffer.from(mime, 'utf8').toString('base64url');
}

/** Gmail adapter. It is inert until explicitly invoked by an approved delivery worker. */
export function createGmailPortalDeliveryProvider({ accessToken, accessTokenProvider, fromAddress, fetchImpl = globalThis.fetch, timeoutMs = 10_000 } = {}) {
  validateConfiguration({ accessToken, accessTokenProvider, fromAddress, fetchImpl, timeoutMs });
  return Object.freeze({
    kind: 'gmail-portal-delivery',
    timeoutMs,
    async send({ intentId, kind, channel = 'email', destination, body, signal } = {}) {
      if (!UUID.test(intentId ?? '') || !Object.hasOwn(SUBJECTS, kind) || channel !== 'email'
        || typeof body !== 'string' || body.length < 1 || Buffer.byteLength(body, 'utf8') > 4000
        || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body)) {
        throw new TypeError('Gmail portal delivery message is invalid.');
      }
      let to;
      try { to = normalizePortalContact('email', destination); }
      catch { throw new TypeError('Gmail portal delivery destination is invalid.'); }
      const bounded = createBoundedProviderSignal(signal, timeoutMs);
      try {
        if (bounded.signal.aborted) throw new PortalDeliveryProviderError('provider_ambiguous');
        let bearerToken = accessToken;
        if (accessTokenProvider) {
          try { bearerToken = await accessTokenProvider.getAccessToken({ signal: bounded.signal }); }
          catch (error) {
            if (error instanceof PortalDeliveryProviderError || error instanceof PortalDeliveryWorkerRestartRequiredError
              || error instanceof PortalDeliveryWorkerInterruptedError) throw error;
            throw new PortalDeliveryProviderError('provider_rejected');
          }
          if (typeof bearerToken !== 'string' || bearerToken.length < 16 || bearerToken.length > 8192
            || /[\u0000-\u0020\u007f]/.test(bearerToken)) {
            throw new PortalDeliveryProviderError('provider_rejected');
          }
          if (bounded.signal.aborted) throw new PortalDeliveryProviderError('provider_ambiguous');
        }
        let response;
        try {
          response = await fetchImpl(GMAIL_SEND_ENDPOINT, {
            method: 'POST',
            redirect: 'error',
            signal: bounded.signal,
            headers: { authorization: `Bearer ${bearerToken}`, 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ raw: createRawMessage({ fromAddress, destination: to, body, subject: SUBJECTS[kind], intentId }) }),
          });
        } catch {
          throw new PortalDeliveryProviderError('provider_ambiguous');
        }
        if (!response?.ok) throw new PortalDeliveryProviderError(providerFailureForStatus(response?.status));
        const result = await readBoundedProviderJson(response);
        // The durable outbox receipt column allows at most 200 characters,
        // including the six-character `gmail:` provider prefix.
        if (typeof result.id !== 'string' || !/^[A-Za-z0-9_-]{1,194}$/.test(result.id)) {
          throw new PortalDeliveryProviderError('provider_ambiguous');
        }
        return Object.freeze({ status: 'accepted', providerReceipt: `gmail:${result.id}` });
      } finally {
        bounded.dispose();
      }
    },
  });
}
