import { randomUUID } from 'node:crypto';
import {
  createBoundedProviderSignal,
  PortalDeliveryProviderError,
  PortalDeliveryWorkerRestartRequiredError,
  readBoundedProviderJson,
} from './portal-delivery-provider-error.js';

export const GOOGLE_OAUTH_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VERSION = /^[A-Za-z0-9._:-]{1,128}$/;

function invalid() {
  throw new TypeError('Gmail OAuth credential provider configuration is invalid.');
}

function validate({ clientId, clientSecret, refreshToken, fetchImpl, timeoutMs, now, agencyId, credentialVersion, refreshTokenSecretVersionId, rotationStore }) {
  if (typeof clientId !== 'string' || clientId.length < 8 || clientId.length > 512 || /[\u0000-\u0020\u007f]/.test(clientId)
    || typeof clientSecret !== 'string' || clientSecret.length < 8 || clientSecret.length > 2048 || /[\u0000-\u0020\u007f]/.test(clientSecret)
    || typeof refreshToken !== 'string' || refreshToken.length < 16 || refreshToken.length > 8192 || /[\u0000-\u0020\u007f]/.test(refreshToken)
    || typeof fetchImpl !== 'function' || !Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30_000
    || typeof now !== 'function'
    || (rotationStore !== undefined && (typeof rotationStore?.persistRefreshToken !== 'function'
      || !UUID.test(agencyId ?? '') || !VERSION.test(credentialVersion ?? '')
      || !VERSION.test(refreshTokenSecretVersionId ?? '')))) invalid();
}

function exactRotationReceipt(receipt, { agencyId, rotationId, expectedCredentialVersion, nextCredentialVersion }) {
  return Boolean(receipt && typeof receipt === 'object' && !Array.isArray(receipt)
    && Object.keys(receipt).sort().join(',') === 'agencyId,credentialVersion,expectedCredentialVersion,persisted,rotationId,secretVersionId'
    && receipt.persisted === true && receipt.agencyId === agencyId && receipt.rotationId === rotationId
    && receipt.expectedCredentialVersion === expectedCredentialVersion
    && receipt.credentialVersion === nextCredentialVersion && VERSION.test(receipt.secretVersionId ?? ''));
}

async function persistRefreshTokenRotation({ rotationStore, agencyId, credentialVersion, refreshTokenSecretVersionId, refreshToken, signal }) {
  if (!rotationStore || !UUID.test(agencyId ?? '') || !VERSION.test(credentialVersion ?? '')
    || typeof refreshToken !== 'string' || refreshToken.length < 16 || refreshToken.length > 8192
    || /[\u0000-\u0020\u007f]/.test(refreshToken) || signal?.aborted) {
    throw new PortalDeliveryWorkerRestartRequiredError();
  }
  const rotationId = randomUUID();
  const nextCredentialVersion = `gmail-${randomUUID()}`;
  const refreshTokenBytes = Buffer.from(refreshToken, 'utf8');
  let removeAbort;
  try {
    const aborted = new Promise((_, reject) => {
      const onAbort = () => reject(new PortalDeliveryWorkerRestartRequiredError());
      if (signal?.aborted) onAbort();
      else {
        signal?.addEventListener('abort', onAbort, { once: true });
        removeAbort = () => signal?.removeEventListener('abort', onAbort);
      }
    });
    const receipt = await Promise.race([
      Promise.resolve().then(() => rotationStore.persistRefreshToken(Object.freeze({
        agencyId,
        provider: 'gmail',
        rotationId,
        expectedCredentialVersion: credentialVersion,
        nextCredentialVersion,
        priorSecretVersionId: refreshTokenSecretVersionId,
        refreshToken: refreshTokenBytes,
        signal,
      }))),
      aborted,
    ]);
    if (!exactRotationReceipt(receipt, { agencyId, rotationId, expectedCredentialVersion: credentialVersion, nextCredentialVersion })
      || signal?.aborted) throw new PortalDeliveryWorkerRestartRequiredError();
    return Object.freeze({ refreshToken, credentialVersion: nextCredentialVersion, secretVersionId: receipt.secretVersionId });
  } catch {
    throw new PortalDeliveryWorkerRestartRequiredError();
  } finally {
    removeAbort?.();
    refreshTokenBytes.fill(0);
  }
}

/**
 * Gmail OAuth token refresher with no default transport. A rotated refresh
 * token is not used until an injected tenant/version-fenced persistence
 * capability returns an exact durable receipt.
 */
export function createGmailOAuthAccessTokenProvider({
  clientId, clientSecret, refreshToken, fetchImpl, timeoutMs = 10_000, now = () => Date.now(),
  agencyId, credentialVersion, refreshTokenSecretVersionId, rotationStore,
} = {}) {
  validate({ clientId, clientSecret, refreshToken, fetchImpl, timeoutMs, now, agencyId, credentialVersion, refreshTokenSecretVersionId, rotationStore });
  let clientSecretValue = clientSecret;
  let refreshTokenValue = refreshToken;
  let credentialVersionValue = credentialVersion;
  let refreshTokenSecretVersionIdValue = refreshTokenSecretVersionId;
  let cached;
  let inFlight;
  let activeController;
  let disabled = false;

  async function refresh() {
    if (disabled) throw new PortalDeliveryProviderError('provider_rejected');
    const controller = new AbortController();
    activeController = controller;
    const bounded = createBoundedProviderSignal(controller.signal, timeoutMs);
    try {
      let response;
      try {
        response = await fetchImpl(GOOGLE_OAUTH_TOKEN_ENDPOINT, {
          method: 'POST', redirect: 'error', signal: bounded.signal,
          headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
          body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecretValue,
            refresh_token: refreshTokenValue,
            grant_type: 'refresh_token',
          }).toString(),
        });
      } catch {
        throw new PortalDeliveryProviderError('provider_retryable');
      }
      if (!response?.ok) {
        const code = response?.status === 400 || response?.status === 401 || response?.status === 403
          ? 'provider_rejected' : 'provider_retryable';
        throw new PortalDeliveryProviderError(code);
      }

      let result;
      try { result = await readBoundedProviderJson(response, { maxBytes: 16 * 1024 }); }
      catch { throw new PortalDeliveryProviderError('provider_retryable'); }
      if (Object.hasOwn(result, 'refresh_token')) {
        try {
          const persisted = await persistRefreshTokenRotation({
            rotationStore, agencyId, credentialVersion: credentialVersionValue,
            refreshTokenSecretVersionId: refreshTokenSecretVersionIdValue,
            refreshToken: result.refresh_token, signal: bounded.signal,
          });
          if (disabled || bounded.signal.aborted) throw new PortalDeliveryWorkerRestartRequiredError();
          refreshTokenValue = persisted.refreshToken;
          credentialVersionValue = persisted.credentialVersion;
          refreshTokenSecretVersionIdValue = persisted.secretVersionId;
        } catch {
          disabled = true;
          cached = undefined;
          refreshTokenValue = undefined;
          throw new PortalDeliveryWorkerRestartRequiredError();
        }
      }
      if (disabled) throw new PortalDeliveryProviderError('provider_rejected');
      const issuedAt = now();
      if (typeof result.access_token !== 'string' || result.access_token.length < 16 || result.access_token.length > 8192
        || /[\u0000-\u0020\u007f]/.test(result.access_token) || result.token_type !== 'Bearer'
        || !Number.isSafeInteger(result.expires_in) || result.expires_in < 60 || result.expires_in > 86_400
        || !Number.isSafeInteger(issuedAt) || issuedAt < 0) {
        throw new PortalDeliveryProviderError('provider_rejected');
      }
      cached = Object.freeze({ accessToken: result.access_token, expiresAt: issuedAt + (result.expires_in * 1000) });
      return cached;
    } finally {
      bounded.dispose();
      if (activeController === controller) activeController = undefined;
    }
  }

  return Object.freeze({
    kind: 'gmail-oauth-refresh-token',
    async getAccessToken({ signal } = {}) {
      if (disabled) throw new PortalDeliveryProviderError('provider_rejected');
      if (signal?.aborted) throw new PortalDeliveryProviderError('provider_ambiguous');
      const currentTime = now();
      if (!Number.isSafeInteger(currentTime) || currentTime < 0) throw new PortalDeliveryProviderError('provider_rejected');
      if (cached && cached.expiresAt - currentTime > 60_000) return cached.accessToken;
      if (!inFlight) {
        inFlight = refresh().finally(() => { inFlight = undefined; });
      }
      const token = await inFlight;
      if (disabled) throw new PortalDeliveryProviderError('provider_rejected');
      if (signal?.aborted) throw new PortalDeliveryProviderError('provider_ambiguous');
      return token.accessToken;
    },
    clear() {
      cached = undefined;
      disabled = true;
      clientSecretValue = undefined;
      refreshTokenValue = undefined;
      activeController?.abort();
    },
  });
}
