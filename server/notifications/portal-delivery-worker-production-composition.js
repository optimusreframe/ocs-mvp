import { assertProductionPortalDeliveryWorkerResources } from './portal-delivery-worker-production-resources.js';
import { createPortalDeliveryWorker } from './portal-delivery-worker.js';
import {
  createBoundedProviderSignal,
  PortalDeliveryProviderError,
  PortalDeliveryWorkerInterruptedError,
  PortalDeliveryWorkerRestartRequiredError,
} from './portal-delivery-provider-error.js';

function unavailable() {
  throw new Error('Production Portal delivery worker composition is invalid or unavailable.');
}

function wipeKeyring(keyring) {
  for (const value of keyring.values()) {
    if (Buffer.isBuffer(value)) value.fill(0);
  }
  keyring.clear();
}

function credentialEvidenceMatches(evidence, { agencyId, provider, credentialVersion }) {
  return Boolean(evidence && typeof evidence === 'object' && !Array.isArray(evidence)
    && Object.keys(evidence).sort().join(',') === 'active,agencyId,credentialVersion,provider'
    && evidence.active === true && evidence.agencyId === agencyId && evidence.provider === provider
    && evidence.credentialVersion === credentialVersion);
}

/**
 * Bind a signed, tenant-scoped DB capability to an injected worker and adapters.
 * This helper does not load credentials, create adapters, or activate transport.
 */
export function createProductionPortalDeliveryWorkerComposition({
  context, resources, keyring, providers, credentialGuard, credentialVersions, leaseSeconds = 120,
} = {}) {
  assertProductionPortalDeliveryWorkerResources(resources, context);
  if (!(keyring instanceof Map) || !providers || typeof providers !== 'object'
    || typeof credentialGuard?.assertActive !== 'function'
    || !credentialVersions || !['gmail', 'vonage'].every((name) => typeof credentialVersions[name] === 'string'
      && /^[A-Za-z0-9._-]{1,80}$/.test(credentialVersions[name]))) unavailable();

  const guardedProviders = Object.freeze(Object.fromEntries(['email', 'sms'].map((channel) => {
    const providerName = channel === 'email' ? 'gmail' : 'vonage';
    const provider = providers[channel];
    return [channel, Object.freeze({
      kind: provider?.kind,
      timeoutMs: provider?.timeoutMs,
      async send(request) {
        assertProductionPortalDeliveryWorkerResources(resources, context);
        const bounded = createBoundedProviderSignal(request.signal, Math.min(provider.timeoutMs ?? 10_000, 10_000));
        let removeAbort;
        try {
          const aborted = new Promise((_, reject) => {
            const rejectAborted = () => reject(request.signal?.aborted
              ? new PortalDeliveryWorkerInterruptedError()
              : new PortalDeliveryWorkerRestartRequiredError());
            if (bounded.signal.aborted) rejectAborted();
            else {
              bounded.signal.addEventListener('abort', rejectAborted, { once: true });
              removeAbort = () => bounded.signal.removeEventListener('abort', rejectAborted);
            }
          });
          const evidence = await Promise.race([
            Promise.resolve().then(() => credentialGuard.assertActive({
              agencyId: context.agencyId,
              provider: providerName,
              credentialVersion: credentialVersions[providerName],
              signal: bounded.signal,
            })),
            aborted,
          ]);
          if (!credentialEvidenceMatches(evidence, {
            agencyId: context.agencyId, provider: providerName, credentialVersion: credentialVersions[providerName],
          })) {
            throw new PortalDeliveryWorkerRestartRequiredError();
          }
          if (bounded.signal.aborted) {
            if (request.signal?.aborted) throw new PortalDeliveryWorkerInterruptedError();
            throw new PortalDeliveryWorkerRestartRequiredError();
          }
          return await provider.send(request);
        } catch (error) {
          if (error instanceof PortalDeliveryWorkerRestartRequiredError
            || error instanceof PortalDeliveryWorkerInterruptedError) throw error;
          if (error instanceof PortalDeliveryProviderError) throw error;
          throw new PortalDeliveryWorkerRestartRequiredError();
        } finally {
          removeAbort?.();
          bounded.dispose();
        }
      },
    })];
  })));

  const worker = createPortalDeliveryWorker({
    agencyId: context.agencyId,
    repository: resources.repository,
    keyring,
    providers: guardedProviders,
    leaseSeconds,
  });
  // The caller transfers ownership of these key buffers to this composition.
  const runController = new AbortController();
  let closed = false;
  let runPromise;
  let closePromise;

  return Object.freeze({
    run(options = {}) {
      if (closed || runPromise) unavailable();
      const parentSignal = options?.signal;
      if (parentSignal !== undefined && (!parentSignal || typeof parentSignal.addEventListener !== 'function'
        || typeof parentSignal.removeEventListener !== 'function' || typeof parentSignal.aborted !== 'boolean')) unavailable();
      assertProductionPortalDeliveryWorkerResources(resources, context);
      const abortFromParent = () => runController.abort();
      if (parentSignal?.aborted) runController.abort();
      else parentSignal?.addEventListener('abort', abortFromParent, { once: true });
      runPromise = Promise.resolve().then(() => worker.run({ ...options, signal: runController.signal }))
        .finally(() => parentSignal?.removeEventListener('abort', abortFromParent));
      return runPromise;
    },
    close() {
      if (closePromise) return closePromise;
      closed = true;
      runController.abort();
      closePromise = (async () => {
        const failures = [];
        if (runPromise) {
          try { await runPromise; } catch {}
        }
        wipeKeyring(keyring);
        for (const provider of [providers.email, providers.sms]) {
          if (typeof provider?.close === 'function') {
            try { await provider.close(); } catch { failures.push('provider'); }
          }
        }
        try { await resources.close(); } catch { failures.push('database'); }
        if (failures.length) throw new Error('Production Portal delivery worker cleanup did not complete.');
      })();
      return closePromise;
    },
  });
}
