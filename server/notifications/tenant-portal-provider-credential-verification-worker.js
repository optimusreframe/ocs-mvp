const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VERSION = /^[A-Za-z0-9._:-]{1,128}$/;
const PROVIDERS = new Set(['gmail', 'vonage']);
const MAX_PENDING_EVIDENCE = 32;

export class TenantPortalProviderCredentialVerificationWorkerError extends Error {
  constructor(code, verificationId, stage) {
    super('Portal provider credential verification did not complete.');
    this.name = 'TenantPortalProviderCredentialVerificationWorkerError';
    this.code = code;
    this.verificationId = verificationId;
    this.stage = stage;
  }
}

function invalid() {
  throw new TypeError('Portal provider verification worker input is invalid.');
}

function abortError(verificationId, stage) {
  return new TenantPortalProviderCredentialVerificationWorkerError('PORTAL_PROVIDER_VERIFICATION_ABORTED', verificationId, stage);
}

function raceAbort(promise, signal, verificationId, stage) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError(verificationId, stage));
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (complete, value) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      complete(value);
    };
    const onAbort = () => finish(reject, abortError(verificationId, stage));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then((value) => finish(resolve, value), (error) => finish(reject, error));
  });
}

function safeFailure(error, verificationId, stage, signal, timedOut) {
  if (timedOut) return new TenantPortalProviderCredentialVerificationWorkerError('PORTAL_PROVIDER_VERIFICATION_TIMED_OUT', verificationId, stage);
  if (signal?.aborted) return abortError(verificationId, stage);
  if (error instanceof TenantPortalProviderCredentialVerificationWorkerError) return error;
  if (error?.code === 'PORTAL_PROVIDER_VERIFICATION_CONFLICT'
    || error?.code === 'PORTAL_PROVIDER_VERIFICATION_REPLAY_CONFLICT'
    || error?.code === 'PORTAL_PROVIDER_CREDENTIAL_LOOKUP_NOT_AUTHORIZED') {
    return new TenantPortalProviderCredentialVerificationWorkerError(error.code, verificationId, stage);
  }
  return new TenantPortalProviderCredentialVerificationWorkerError(
    stage === 'preflight' ? 'PORTAL_PROVIDER_VERIFICATION_UNAVAILABLE' : 'PORTAL_PROVIDER_VERIFICATION_PERSISTENCE_UNAVAILABLE',
    verificationId,
    stage,
  );
}

/**
 * One-shot orchestration for a tenant-approved credential. All provider, secret,
 * preflight and database dependencies remain explicit; no composition is registered.
 */
export function createTenantPortalProviderCredentialVerificationWorker({
  preflight,
  verificationRepository,
  timeoutMs = 20_000,
  now = () => Date.now(),
} = {}) {
  if (!preflight || typeof preflight.verify !== 'function'
    || !verificationRepository || typeof verificationRepository.recordForJob !== 'function'
    || typeof now !== 'function'
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) {
    throw new TypeError('Portal provider verification worker dependencies are invalid.');
  }

  const evidenceById = new Map();
  const inflightById = new Map();

  function pruneEvidence() {
    const current = now();
    for (const [id, item] of evidenceById) if (current - item.cachedAt > 5 * 60_000) evidenceById.delete(id);
    while (evidenceById.size >= MAX_PENDING_EVIDENCE) evidenceById.delete(evidenceById.keys().next().value);
  }

  async function execute({ agencyId, provider, jobId, leaseToken, verificationId, signal }) {
    const startedAt = now();
    const controller = new AbortController();
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    const onCallerAbort = () => controller.abort();
    signal?.addEventListener('abort', onCallerAbort, { once: true });
    let stage = 'preflight';
    try {
      if (signal?.aborted) throw abortError(verificationId, stage);
      let cached = evidenceById.get(verificationId);
      if (!cached) {
        const evidence = await raceAbort(
          Promise.resolve().then(() => preflight.verify({ agencyId, provider, signal: controller.signal })),
          controller.signal, verificationId, stage,
        );
        if (!evidence || evidence.agencyId !== agencyId || evidence.provider !== provider
          || !VERSION.test(evidence.credentialVersion ?? '')
          || !Number.isSafeInteger(evidence.credentialRowVersion) || evidence.credentialRowVersion < 1
          || !['verified', 'failed'].includes(evidence.status) || evidence.activationPermitted !== false
          || !Number.isSafeInteger(evidence.secretVersionCount) || evidence.secretVersionCount < 0
          || typeof evidence.checkedAt !== 'string' || !Number.isFinite(Date.parse(evidence.checkedAt))) {
          throw new Error('invalid verification evidence');
        }
        cached = Object.freeze({ agencyId, provider, evidence: Object.freeze({ ...evidence }), cachedAt: now() });
        pruneEvidence();
        evidenceById.set(verificationId, cached);
      }
      if (cached.agencyId !== agencyId || cached.provider !== provider) {
        throw new TenantPortalProviderCredentialVerificationWorkerError('PORTAL_PROVIDER_VERIFICATION_REPLAY_CONFLICT', verificationId, stage);
      }
      if (controller.signal.aborted) throw abortError(verificationId, 'persistence');
      stage = 'persistence';
      const result = await raceAbort(
        Promise.resolve().then(() => verificationRepository.recordForJob({
          agencyId, jobId, leaseToken, verificationId, verification: cached.evidence,
        })),
        controller.signal, verificationId, stage,
      );
      if (!result || result.verificationId !== verificationId || result.provider !== provider
        || result.credentialVersion !== cached.evidence.credentialVersion || result.result !== cached.evidence.status
        || !['active', 'awaiting_verification'].includes(result.credentialStatus)
        || (result.result === 'verified' && result.credentialStatus !== 'active')
        || (result.result === 'failed' && result.credentialStatus !== 'awaiting_verification')
        || !Number.isSafeInteger(result.credentialRowVersion) || result.credentialRowVersion < 1
        || typeof result.recordedAt !== 'string' || !Number.isFinite(Date.parse(result.recordedAt))) {
        evidenceById.delete(verificationId);
        throw new Error('invalid verification result');
      }
      evidenceById.delete(verificationId);
      return Object.freeze({
        verificationId,
        provider,
        credentialVersion: result.credentialVersion,
        result: result.result,
        credentialStatus: result.credentialStatus,
        credentialRowVersion: result.credentialRowVersion,
        recordedAt: result.recordedAt,
        activationPermitted: false,
      });
    } catch (error) {
      throw safeFailure(error, verificationId, stage, controller.signal, timedOut);
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onCallerAbort);
      controller.abort();
      // Do not expose a slow DB result after the caller timed out; retain only
      // minimized evidence so an explicit retry can use the same idempotency key.
      if (now() - startedAt > timeoutMs) {
        const cached = evidenceById.get(verificationId);
        if (cached) evidenceById.set(verificationId, Object.freeze({ ...cached, cachedAt: now() }));
      }
    }
  }

  return Object.freeze({
    run({ agencyId, provider, jobId, leaseToken, verificationId, signal } = {}) {
      if (!UUID.test(agencyId ?? '') || !PROVIDERS.has(provider)
        || !UUID.test(jobId ?? '') || !UUID.test(leaseToken ?? '') || !UUID.test(verificationId ?? '')
        || (signal !== undefined && (!signal || typeof signal.aborted !== 'boolean'
          || typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function'))) invalid();
      const id = verificationId;
      const existing = inflightById.get(id);
      if (existing) {
        if (existing.agencyId !== agencyId || existing.provider !== provider
          || existing.jobId !== jobId || existing.leaseToken !== leaseToken) {
          throw new TenantPortalProviderCredentialVerificationWorkerError('PORTAL_PROVIDER_VERIFICATION_REPLAY_CONFLICT', id, 'preflight');
        }
        return existing.promise;
      }
      const operation = execute({ agencyId, provider, jobId, leaseToken, verificationId: id, signal });
      const entry = { agencyId, provider, jobId, leaseToken, promise: operation };
      inflightById.set(id, entry);
      operation.finally(() => { if (inflightById.get(id) === entry) inflightById.delete(id); }).catch(() => {});
      return operation;
    },
  });
}
