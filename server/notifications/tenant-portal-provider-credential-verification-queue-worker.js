import { createTenantPortalProviderCredentialVerificationWorker } from './tenant-portal-provider-credential-verification-worker.js';
import { notifyWorkerObserver } from '../worker-observer.js';

const PROVIDERS = new Set(['gmail', 'vonage']);
const SAFE_STAGES = new Set(['lease', 'preflight', 'completion']);

/** Queue-bound worker. The injected probe is the only provider boundary. */
export function createTenantPortalProviderCredentialVerificationQueueWorker({
  jobRepository,
  verificationRepository,
  preflight,
  timeoutMs = 20_000,
} = {}) {
  if (!jobRepository || typeof jobRepository.lease !== 'function' || typeof jobRepository.complete !== 'function') {
    throw new TypeError('Portal provider verification queue repository is invalid.');
  }
  const verifier = createTenantPortalProviderCredentialVerificationWorker({
    preflight,
    verificationRepository,
    timeoutMs,
  });

  return Object.freeze({
    async run({ agencyId, leaseSeconds = 60, maxAttempts = 5, signal, onResult = () => {} } = {}) {
      if (typeof onResult !== 'function') throw new TypeError('Portal provider verification observation hook is invalid.');
      if (signal !== undefined && (!signal || typeof signal.aborted !== 'boolean'
        || typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
        throw new TypeError('Portal provider verification queue worker signal is invalid.');
      }
      const observe = (status, fields = {}) => {
        notifyWorkerObserver(onResult,Object.freeze({ eventType: 'portal.provider_credential_verification', status, ...fields }));
      };
      if (signal?.aborted) {
        observe('stopped');
        return Object.freeze({ status: 'stopped', agencyId });
      }
      let stage = 'lease';
      let provider;
      try {
        const lease = await jobRepository.lease({ agencyId, leaseSeconds, maxAttempts });
        if (!lease) {
          observe('idle');
          return Object.freeze({ status: 'idle', agencyId });
        }
        provider = PROVIDERS.has(lease.provider) ? lease.provider : undefined;
        stage = 'preflight';
        const evidence = await verifier.run({
          agencyId,
          provider: lease.provider,
          jobId: lease.jobId,
          leaseToken: lease.leaseToken,
          verificationId: lease.verificationId,
          signal,
        });
        stage = 'completion';
        const completed = await jobRepository.complete({
          agencyId,
          jobId: lease.jobId,
          leaseToken: lease.leaseToken,
          verificationId: lease.verificationId,
        });
        if (completed.status !== 'completed' || completed.jobId !== lease.jobId
          || completed.provider !== lease.provider || completed.result !== evidence.result) {
          throw new Error('Portal provider verification job completion is inconsistent.');
        }
        observe('completed', { ...(provider ? { provider } : {}), result: evidence.result });
        return Object.freeze({ status: 'completed', lease, evidence, job: completed });
      } catch (error) {
        const status = signal?.aborted || error?.code === 'PORTAL_PROVIDER_VERIFICATION_ABORTED' ? 'interrupted' : 'failed';
        observe(status, {
          ...(provider ? { provider } : {}),
          ...(SAFE_STAGES.has(stage) ? { stage } : {}),
        });
        throw error;
      }
    },
  });
}
