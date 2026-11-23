import { normalizePortalContact } from './portal-contact-fingerprint.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VERSION = /^[A-Za-z0-9._:-]{1,128}$/;
const PROVIDER_FIELDS = Object.freeze({
  gmail: Object.freeze({
    purposes: Object.freeze({ clientSecret: 'portal-gmail-oauth-client-secret', refreshToken: 'portal-gmail-oauth-refresh-token' }),
    referenceNames: Object.freeze({ clientSecret: 'gmail-client-secret', refreshToken: 'gmail-refresh-token' }),
  }),
  vonage: Object.freeze({
    purposes: Object.freeze({ privateKey: 'portal-vonage-application-private-key' }),
    referenceNames: Object.freeze({ privateKey: 'vonage-application-private-key' }),
  }),
});

function unavailable() {
  throw new Error('Tenant portal provider credentials are unavailable.');
}

function exactKeys(value, expected) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === [...expected].sort().join(',');
}

function validSecretReference(reference, agencyId, provider, referenceName) {
  return typeof reference === 'string'
    && reference === `ocs/tenants/${agencyId}/portal-delivery/${provider}/${referenceName}`;
}

function validateMetadata({ metadata, agencyId, provider, expectedStatus = 'active' }) {
  const fields = PROVIDER_FIELDS[provider];
  if (!fields) unavailable();
  const base = ['agencyId', 'provider', 'status', 'credentialVersion', 'secretReferences'];
  if (expectedStatus === 'awaiting_verification') base.push('credentialRowVersion');
  const extra = provider === 'gmail' ? ['clientId', 'fromAddress'] : ['applicationId', 'senderId'];
  if (!exactKeys(metadata, [...base, ...extra]) || metadata.agencyId !== agencyId || metadata.provider !== provider
    || metadata.status !== expectedStatus || !VERSION.test(metadata.credentialVersion ?? '')
    || !exactKeys(metadata.secretReferences, Object.keys(fields.purposes))) unavailable();
  if (expectedStatus === 'awaiting_verification' && (!Number.isSafeInteger(metadata.credentialRowVersion) || metadata.credentialRowVersion < 1)) unavailable();

  for (const [secretName, referenceName] of Object.entries(fields.referenceNames)) {
    const item = metadata.secretReferences[secretName];
    if (!exactKeys(item, ['reference', 'versionId'])
      || !validSecretReference(item.reference, agencyId, provider, referenceName)
      || !VERSION.test(item.versionId ?? '')) unavailable();
  }
  if (provider === 'gmail') {
    let sender;
    try { sender = normalizePortalContact('email', metadata.fromAddress); } catch { unavailable(); }
    if (sender !== metadata.fromAddress || typeof metadata.clientId !== 'string'
      || metadata.clientId.length < 8 || metadata.clientId.length > 512
      || /[\u0000-\u0020\u007f]/.test(metadata.clientId)) unavailable();
  } else if (!UUID.test(metadata.applicationId ?? '') || typeof metadata.senderId !== 'string'
    || !/^[A-Za-z0-9+.-]{3,40}$/.test(metadata.senderId)) unavailable();
  return fields;
}

function validSecretValue(secretName, value) {
  if (!Buffer.isBuffer(value)) return false;
  if (secretName === 'clientSecret') return value.length >= 8 && value.length <= 2048;
  if (secretName === 'refreshToken') return value.length >= 16 && value.length <= 8192;
  if (secretName === 'privateKey') return value.length >= 128 && value.length <= 16_384;
  return false;
}

function validUtf8Secret(value) {
  const decoded = value.toString('utf8');
  return Buffer.from(decoded, 'utf8').equals(value) && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(decoded);
}

function validAbortSignal(signal) {
  return signal === undefined || (signal && typeof signal.aborted === 'boolean'
    && typeof signal.addEventListener === 'function' && typeof signal.removeEventListener === 'function');
}

async function resolveCredentialMaterial({ metadata, agencyId, provider, secretProvider, timeoutMs, expectedStatus = 'active', signal }) {
  if (!validAbortSignal(signal) || signal?.aborted) unavailable();
  const fields = validateMetadata({ metadata, agencyId, provider, expectedStatus });
  const secrets = Object.create(null);
  const secretVersions = Object.create(null);
  try {
    for (const [secretName, purpose] of Object.entries(fields.purposes)) {
      const expected = metadata.secretReferences[secretName];
      let result;
      try {
        result = await readSecret(secretProvider, {
          reference: expected.reference,
          versionId: expected.versionId,
          purpose,
          agencyId,
          provider,
        }, timeoutMs, signal);
      } catch { unavailable(); }
      if (!exactKeys(result, ['value', 'versionId']) || result.versionId !== expected.versionId
        || !validSecretValue(secretName, result.value) || !validUtf8Secret(result.value)) {
        if (Buffer.isBuffer(result?.value)) result.value.fill(0);
        unavailable();
      }
      secrets[secretName] = Buffer.from(result.value);
      result.value.fill(0);
      secretVersions[secretName] = result.versionId;
    }
  } catch {
    for (const value of Object.values(secrets)) value.fill(0);
    unavailable();
  }
  const publicConfig = provider === 'gmail'
    ? Object.freeze({ clientId: metadata.clientId, fromAddress: metadata.fromAddress })
    : Object.freeze({ applicationId: metadata.applicationId, senderId: metadata.senderId });
  let cleared = false;
  return Object.freeze({
    agencyId,
    provider,
    credentialVersion: metadata.credentialVersion,
    ...(expectedStatus === 'awaiting_verification' ? { credentialRowVersion: metadata.credentialRowVersion } : {}),
    publicConfig,
    secretVersions: Object.freeze(secretVersions),
    secrets: Object.freeze(secrets),
    clear() {
      if (cleared) return;
      cleared = true;
      for (const value of Object.values(secrets)) value.fill(0);
    },
  });
}

async function readSecret(provider, request, timeoutMs, parentSignal) {
  if (parentSignal?.aborted) throw new Error('aborted');
  const controller = new AbortController();
  let timer;
  let cancelled = false;
  let rejectAbort;
  const aborted = new Promise((resolve, reject) => { rejectAbort = reject; });
  const abort = () => {
    cancelled = true;
    controller.abort();
    rejectAbort(new Error('aborted'));
  };
  parentSignal?.addEventListener('abort', abort, { once: true });
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      cancelled = true;
      controller.abort();
      reject(new Error('timeout'));
    }, timeoutMs);
  });
  const read = Promise.resolve().then(() => provider.readSecret(Object.freeze({ ...request, signal: controller.signal })))
    .then((result) => {
      if (cancelled && Buffer.isBuffer(result?.value)) result.value.fill(0);
      return result;
    });
  try { return await Promise.race([read, timeout, aborted]); }
  finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', abort);
  }
}

/**
 * Resolves only references already scoped to one tenant/provider by an injected
 * repository, then checks that every secret-store version matches that record.
 * It never discovers credentials or creates a network client.
 */
export function createTenantPortalProviderCredentialLoader({
  referenceRepository, secretProvider, timeoutMs = 10_000,
} = {}) {
  if (!referenceRepository || typeof referenceRepository.resolveActivePortalProviderCredential !== 'function'
    || !secretProvider || typeof secretProvider.readSecret !== 'function'
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 10 || timeoutMs > 30_000) unavailable();

  return Object.freeze({
    async load({ agencyId, provider, signal } = {}) {
      if (!UUID.test(agencyId ?? '') || !Object.hasOwn(PROVIDER_FIELDS, provider) || !validAbortSignal(signal) || signal?.aborted) unavailable();
      let metadata;
      try { metadata = await referenceRepository.resolveActivePortalProviderCredential({ agencyId, provider }); }
      catch { unavailable(); }
      return resolveCredentialMaterial({ metadata, agencyId, provider, secretProvider, timeoutMs, signal });
    },
  });
}

/**
 * Performs a non-activating verification preflight for a second-Admin-approved
 * credential. The injected probe is the only place a provider check may occur;
 * this module never creates a network client and never persists activation.
 */
export function createTenantPortalProviderCredentialVerificationPreflight({
  referenceRepository, secretProvider, probe, timeoutMs = 10_000, now = () => new Date(),
} = {}) {
  if (!referenceRepository || typeof referenceRepository.resolveAwaitingVerificationPortalProviderCredential !== 'function'
    || !secretProvider || typeof secretProvider.readSecret !== 'function'
    || typeof probe !== 'function' || typeof now !== 'function'
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 10 || timeoutMs > 30_000) unavailable();

  return Object.freeze({
    async verify({ agencyId, provider, signal } = {}) {
      if (!UUID.test(agencyId ?? '') || !Object.hasOwn(PROVIDER_FIELDS, provider) || !validAbortSignal(signal) || signal?.aborted) unavailable();
      let metadata;
      try { metadata = await referenceRepository.resolveAwaitingVerificationPortalProviderCredential({ agencyId, provider }); }
      catch { unavailable(); }
      const credential = await resolveCredentialMaterial({ metadata, agencyId, provider, secretProvider, timeoutMs, expectedStatus: 'awaiting_verification', signal });
      const controller = new AbortController();
      let timer;
      let timedOut = false;
      let rejectParentAbort;
      const timeout = new Promise((resolve, reject) => {
        timer = setTimeout(() => { timedOut = true; controller.abort(); reject(new Error('timeout')); }, timeoutMs);
      });
      const parentAbort = signal ? new Promise((resolve, reject) => { rejectParentAbort = reject; }) : new Promise(() => {});
      const onParentAbort = () => { controller.abort(); rejectParentAbort?.(new Error('aborted')); };
      if (signal) {
        if (signal.aborted) onParentAbort();
        else signal.addEventListener('abort', onParentAbort, { once: true });
      }
      const probeResult = Promise.resolve().then(() => probe(Object.freeze({ ...credential, signal: controller.signal })))
        .then((result) => {
          if (timedOut) return null;
          return result;
        });
      try {
        const result = await Promise.race([probeResult, timeout, parentAbort]);
        if (!exactKeys(result, ['provider', 'credentialVersion', 'verified']) || result.provider !== provider
          || result.credentialVersion !== credential.credentialVersion || typeof result.verified !== 'boolean') unavailable();
        return Object.freeze({
          agencyId,
          provider,
          credentialVersion: credential.credentialVersion,
          credentialRowVersion: credential.credentialRowVersion,
          status: result.verified ? 'verified' : 'failed',
          secretVersionCount: Object.keys(credential.secretVersions).length,
          activationPermitted: false,
          checkedAt: now().toISOString(),
        });
      } catch { unavailable(); }
      finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onParentAbort);
        controller.abort();
        credential.clear();
      }
    },
  });
}
