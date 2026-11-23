import { createGmailOAuthAccessTokenProvider } from './gmail-oauth-access-token-provider.js';
import { createGmailPortalDeliveryProvider } from './gmail-portal-delivery-provider.js';
import { createVonageJwtAuthorizationProvider } from './vonage-jwt-authorization-provider.js';
import { createVonagePortalDeliveryProvider } from './vonage-portal-delivery-provider.js';
import { createBoundedProviderSignal } from './portal-delivery-provider-error.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VERSION = /^[A-Za-z0-9._:-]{1,128}$/;

function unavailable() {
  throw new Error('Tenant Portal delivery provider bundle is unavailable.');
}

function clearCredential(credential) {
  try { credential?.clear?.(); } catch {}
}

function validSignal(signal) {
  return signal === undefined || (signal && typeof signal.aborted === 'boolean'
    && typeof signal.addEventListener === 'function' && typeof signal.removeEventListener === 'function');
}

async function loadCredential(credentialLoader, { agencyId, provider, signal, timeoutMs }) {
  const bounded = createBoundedProviderSignal(signal, timeoutMs);
  let removeAbort;
  try {
    const aborted = new Promise((_, reject) => {
      const abort = () => reject(new Error('credential load interrupted'));
      if (bounded.signal.aborted) abort();
      else {
        bounded.signal.addEventListener('abort', abort, { once: true });
        removeAbort = () => bounded.signal.removeEventListener('abort', abort);
      }
    });
    const loading = Promise.resolve().then(() => credentialLoader.load({ agencyId, provider, signal: bounded.signal }))
      .then((credential) => {
        if (bounded.signal.aborted) {
          clearCredential(credential);
          throw new Error('credential load interrupted');
        }
        return credential;
      });
    return await Promise.race([loading, aborted]);
  } catch {
    unavailable();
  } finally {
    removeAbort?.();
    bounded.dispose();
  }
}

/**
 * Loads exactly one active Gmail and Vonage credential for one tenant and
 * creates inert adapters with an explicitly injected transport. The returned
 * guard rechecks tenant/provider/version metadata before each send; no method
 * in this module performs network I/O until an adapter send is invoked.
 */
export async function createTenantPortalDeliveryProviderBundle({
  agencyId, referenceRepository, credentialLoader, fetchImpl, timeoutMs = 10_000, signal,
  gmailRefreshTokenRotationStore,
} = {}) {
  if (!UUID.test(agencyId ?? '')
    || typeof referenceRepository?.resolveActivePortalProviderCredential !== 'function'
    || typeof credentialLoader?.load !== 'function'
    || typeof fetchImpl !== 'function' || !validSignal(signal) || signal?.aborted
    || (gmailRefreshTokenRotationStore !== undefined
      && typeof gmailRefreshTokenRotationStore?.persistRefreshToken !== 'function')
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30_000) unavailable();

  let gmailCredential;
  let vonageCredential;
  let gmailTokens;
  let vonageAuthorization;
  try {
    gmailCredential = await loadCredential(credentialLoader, { agencyId, provider: 'gmail', signal, timeoutMs });
    if (gmailCredential?.agencyId !== agencyId || gmailCredential?.provider !== 'gmail'
      || !VERSION.test(gmailCredential.credentialVersion ?? '')
      || !Buffer.isBuffer(gmailCredential.secrets?.clientSecret)
      || !Buffer.isBuffer(gmailCredential.secrets?.refreshToken)) unavailable();
    vonageCredential = await loadCredential(credentialLoader, { agencyId, provider: 'vonage', signal, timeoutMs });
    if (vonageCredential?.agencyId !== agencyId || vonageCredential?.provider !== 'vonage'
      || !VERSION.test(vonageCredential.credentialVersion ?? '')
      || !Buffer.isBuffer(vonageCredential.secrets?.privateKey)) unavailable();

    gmailTokens = createGmailOAuthAccessTokenProvider({
      clientId: gmailCredential.publicConfig?.clientId,
      clientSecret: gmailCredential.secrets.clientSecret.toString('utf8'),
      refreshToken: gmailCredential.secrets.refreshToken.toString('utf8'),
      agencyId,
      credentialVersion: gmailCredential.credentialVersion,
      refreshTokenSecretVersionId: gmailCredential.secretVersions.refreshToken,
      ...(gmailRefreshTokenRotationStore ? { rotationStore: gmailRefreshTokenRotationStore } : {}),
      fetchImpl,
      timeoutMs,
    });
    // The OAuth provider owns its isolated copies from here onward.
    clearCredential(gmailCredential);
    vonageAuthorization = createVonageJwtAuthorizationProvider({
      applicationId: vonageCredential.publicConfig?.applicationId,
      privateKeyPem: vonageCredential.secrets.privateKey.toString('utf8'),
    });
    clearCredential(vonageCredential);

    let closed = false;
    let emailClosed = false;
    let smsClosed = false;
    const closeEmail = () => {
      closed = true;
      if (emailClosed) return;
      emailClosed = true;
      gmailTokens.clear();
      clearCredential(gmailCredential);
    };
    const closeSms = () => {
      closed = true;
      if (smsClosed) return;
      smsClosed = true;
      vonageAuthorization.clear();
      clearCredential(vonageCredential);
    };
    const emailAdapter = createGmailPortalDeliveryProvider({
      accessTokenProvider: gmailTokens,
      fromAddress: gmailCredential.publicConfig.fromAddress,
      fetchImpl,
      timeoutMs,
    });
    const smsAdapter = createVonagePortalDeliveryProvider({
      authorizationProvider: vonageAuthorization,
      senderId: vonageCredential.publicConfig.senderId,
      fetchImpl,
      timeoutMs,
    });
    const providers = Object.freeze({
      email: Object.freeze({ ...emailAdapter, close: closeEmail }),
      sms: Object.freeze({ ...smsAdapter, close: closeSms }),
    });
    const credentialVersions = Object.freeze({
      gmail: gmailCredential.credentialVersion,
      vonage: vonageCredential.credentialVersion,
    });
    const credentialGuard = Object.freeze({
      async assertActive(input = {}) {
        const { agencyId: requestedAgencyId, provider, credentialVersion, signal } = input;
        if (closed || signal?.aborted || requestedAgencyId !== agencyId
          || !['gmail', 'vonage'].includes(provider) || credentialVersion !== credentialVersions[provider]) {
          return Object.freeze({ active: false, agencyId: requestedAgencyId, provider, credentialVersion });
        }
        let metadata;
        try { metadata = await referenceRepository.resolveActivePortalProviderCredential({ agencyId, provider }); }
        catch { unavailable(); }
        const active = !closed && !signal?.aborted && metadata?.agencyId === agencyId
          && metadata?.provider === provider && metadata?.status === 'active'
          && metadata?.credentialVersion === credentialVersion;
        return Object.freeze({ active, agencyId: requestedAgencyId, provider, credentialVersion });
      },
    });
    return Object.freeze({
      agencyId,
      providers,
      credentialVersions,
      credentialGuard,
      close() {
        closeEmail();
        closeSms();
      },
    });
  } catch {
    try { gmailTokens?.clear(); } catch {}
    try { vonageAuthorization?.clear(); } catch {}
    clearCredential(gmailCredential);
    clearCredential(vonageCredential);
    unavailable();
  }
}
