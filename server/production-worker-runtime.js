import { randomUUID } from 'node:crypto';
import { assertVerifiedTenantWorkerMatches, getTenantWorkerLeasePolicy, verifyTenantDeploymentManifestEnvelope } from './tenant-deployment-manifest.js';
import { PRODUCTION_WORKER_SHUTDOWN_TIMEOUT_MS, runWithProductionRuntimeLease, settlesWithin } from './runtime-lease-supervisor.js';
import { parseProductionRuntimeLeasePolicy } from './runtime-lease-policy.js';
import { PRODUCTION_MAINTENANCE_WORKER_KINDS } from './production-process-catalog.js';

const COMPOSITION_ID = /^[a-z][a-z0-9-]{1,62}[a-z0-9]$/;
export const PRODUCTION_WORKER_ENVIRONMENT_SELECTORS = Object.freeze({
  'document-scanner': Object.freeze(['OCS_AGENCY_ID', 'OCS_WORKER_RUNTIME_ID', 'OCS_RELEASE_ID', 'OCS_TENANT_PUBLIC_ORIGIN', 'OCS_SCANNER_WORKER_ENABLED', 'OCS_SCANNER_WORKER_COMPOSITION_ID']),
  'policy-extraction': Object.freeze(['OCS_AGENCY_ID', 'OCS_WORKER_RUNTIME_ID', 'OCS_RELEASE_ID', 'OCS_TENANT_PUBLIC_ORIGIN', 'OCS_POLICY_EXTRACTION_WORKER_ENABLED', 'OCS_POLICY_EXTRACTION_WORKER_COMPOSITION_ID']),
  'claim-export': Object.freeze(['OCS_AGENCY_ID', 'OCS_WORKER_RUNTIME_ID', 'OCS_RELEASE_ID', 'OCS_TENANT_PUBLIC_ORIGIN', 'OCS_CLAIM_EXPORT_WORKER_ENABLED', 'OCS_CLAIM_EXPORT_WORKER_COMPOSITION_ID']),
  'portal-delivery': Object.freeze(['OCS_AGENCY_ID', 'OCS_WORKER_RUNTIME_ID', 'OCS_RELEASE_ID', 'OCS_TENANT_PUBLIC_ORIGIN', 'OCS_PORTAL_DELIVERY_WORKER_ENABLED', 'OCS_PORTAL_DELIVERY_WORKER_COMPOSITION_ID']),
  'automation-schedule': Object.freeze(['OCS_AGENCY_ID', 'OCS_WORKER_RUNTIME_ID', 'OCS_RELEASE_ID', 'OCS_TENANT_PUBLIC_ORIGIN', 'OCS_AUTOMATION_SCHEDULE_WORKER_ENABLED', 'OCS_AUTOMATION_SCHEDULE_WORKER_COMPOSITION_ID']),
  'provider-sync': Object.freeze(['OCS_AGENCY_ID', 'OCS_WORKER_RUNTIME_ID', 'OCS_RELEASE_ID', 'OCS_TENANT_PUBLIC_ORIGIN', 'OCS_PROVIDER_SYNC_WORKER_ENABLED', 'OCS_PROVIDER_SYNC_WORKER_COMPOSITION_ID']),
});
export const PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS = Object.freeze(Object.fromEntries(PRODUCTION_MAINTENANCE_WORKER_KINDS.map((kind) => {
  const prefix = kind.toUpperCase().replaceAll('-', '_');
  return [kind, Object.freeze([
    'OCS_AGENCY_ID', 'OCS_WORKER_RUNTIME_ID', 'OCS_RELEASE_ID', 'OCS_TENANT_PUBLIC_ORIGIN',
    `OCS_${prefix}_WORKER_ENABLED`, `OCS_${prefix}_WORKER_COMPOSITION_ID`,
  ])];
})));
const workerSelectors = Object.freeze({ ...PRODUCTION_WORKER_ENVIRONMENT_SELECTORS, ...PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS });
const configurations = new WeakMap();
const registries = new WeakMap();
const compositions = new WeakMap();
const runtimeLeases = new WeakMap();

function invalid() {
  throw new Error('Production worker configuration or composition is invalid or unavailable.');
}

async function releaseAfterStartupFailure({ lease, runtimeLeaseProvider, timeoutMs, timers, onCleanupTimeout }) {
  if (!lease) return;
  const result = await settlesWithin(runtimeLeaseProvider.release(lease), timeoutMs, timers);
  if (!result.settled) { try { onCleanupTimeout('release'); } catch {} }
}

function assertWorkerKind(workerKind) {
  if (!Object.hasOwn(workerSelectors, workerKind)) invalid();
  return workerKind;
}

export function parseProductionWorkerConfig({ env = process.env, workerKind } = {}) {
  assertWorkerKind(workerKind);
  const [enabledKey, compositionKey] = workerSelectors[workerKind].slice(-2);
  if (!env || typeof env !== 'object' || Array.isArray(env)
    || env.OCS_RUNTIME !== 'production' || env[enabledKey] !== '1'
    || !COMPOSITION_ID.test(env[compositionKey] ?? '')
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(env.OCS_AGENCY_ID ?? '')
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(env.OCS_WORKER_RUNTIME_ID ?? '')
    || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(env.OCS_RELEASE_ID ?? '')) invalid();
  let publicOrigin;
  try { publicOrigin = new URL(env.OCS_TENANT_PUBLIC_ORIGIN); } catch { invalid(); }
  if (publicOrigin.protocol !== 'https:' || publicOrigin.origin !== env.OCS_TENANT_PUBLIC_ORIGIN
    || publicOrigin.username || publicOrigin.password || publicOrigin.pathname !== '/' || publicOrigin.search || publicOrigin.hash) invalid();
  const config = Object.freeze({
    runtime: 'production', workerKind, compositionId: env[compositionKey],
    agencyId: env.OCS_AGENCY_ID.toLowerCase(), workerRuntimeId: env.OCS_WORKER_RUNTIME_ID.toLowerCase(),
    releaseId: env.OCS_RELEASE_ID, publicOrigin: publicOrigin.origin,
  });
  configurations.set(config, workerKind);
  return config;
}

/** Factories are supplied only by static imports; selectors can never be paths. */
export function createProductionWorkerRegistry({ workerKind, factories = {} } = {}) {
  assertWorkerKind(workerKind);
  if (!factories || typeof factories !== 'object' || Array.isArray(factories)
    || (Object.getPrototypeOf(factories) !== Object.prototype && Object.getPrototypeOf(factories) !== null)) invalid();
  const entries = Object.entries(factories);
  if (entries.some(([id, factory]) => !COMPOSITION_ID.test(id) || typeof factory !== 'function')) invalid();
  const registry = Object.freeze({ kind: 'ocs-static-production-worker-registry', workerKind });
  registries.set(registry, { workerKind, factories: new Map(entries) });
  return registry;
}

export function assertProductionWorkerRegistered({ config, registry } = {}) {
  const entry = registry && registries.get(registry);
  if (!configurations.has(config) || !entry || configurations.get(config) !== entry.workerKind
    || config.workerKind !== entry.workerKind || !entry.factories.has(config.compositionId)) invalid();
  return config;
}

/** Read-only check used when another runtime must bind to an exact static worker factory. */
export function isProductionWorkerCompositionRegistered({ workerKind, compositionId, registry } = {}) {
  const entry = registry && registries.get(registry);
  return Boolean(entry && entry.workerKind === workerKind
    && workerKind === registry.workerKind && COMPOSITION_ID.test(compositionId ?? '')
    && entry.factories.has(compositionId));
}

export function createProductionWorkerComposition({ workerKind, run, close } = {}) {
  assertWorkerKind(workerKind);
  if (typeof run !== 'function' || typeof close !== 'function') invalid();
  const composition = Object.freeze({ kind: 'ocs-production-worker-composition', workerKind, runtime: 'production', run, close });
  compositions.set(composition, workerKind);
  return composition;
}

export async function resolveProductionWorkerComposition({ config, registry, signal, env = process.env, tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys,
  shutdownTimeoutMs = PRODUCTION_WORKER_SHUTDOWN_TIMEOUT_MS, onCleanupTimeout = () => {}, timers = globalThis } = {}) {
  assertProductionWorkerRegistered({ config, registry });
  if (!Number.isSafeInteger(shutdownTimeoutMs) || shutdownTimeoutMs < 1 || shutdownTimeoutMs > 300_000
    || typeof onCleanupTimeout !== 'function' || typeof timers.setTimeout !== 'function' || typeof timers.clearTimeout !== 'function') invalid();
  if (tenantDeploymentProvider?.kind !== 'tenant-deployment-manifest-provider'
    || typeof tenantDeploymentProvider.readDeployment !== 'function'
    || runtimeLeaseProvider?.kind !== 'ocs-runtime-lease-provider'
    || typeof runtimeLeaseProvider.acquire !== 'function' || typeof runtimeLeaseProvider.renew !== 'function'
    || typeof runtimeLeaseProvider.release !== 'function'
    || !(trustedTenantManifestPublicKeys instanceof Map)) invalid();
  let tenantDeployment;
  let lease;
  let leasePolicy;
  let startupTimeoutPhase;
  try {
    leasePolicy = parseProductionRuntimeLeasePolicy({ env, workerKind: config.workerKind });
    let envelope;
    const deploymentRead = await settlesWithin(
      Promise.resolve().then(() => tenantDeploymentProvider.readDeployment({
        agencyId: config.agencyId, workerKind: config.workerKind, workerRuntimeId: config.workerRuntimeId,
      })).then((value) => { envelope = value; }),
      shutdownTimeoutMs, timers,
    );
    if (!deploymentRead.settled) { startupTimeoutPhase = 'tenant-deployment-read'; invalid(); }
    if (deploymentRead.error) invalid();
    const verified = verifyTenantDeploymentManifestEnvelope({
      payload: envelope?.payload, signature: envelope?.signature, keyId: envelope?.keyId,
      trustedPublicKeys: trustedTenantManifestPublicKeys,
    });
    tenantDeployment = assertVerifiedTenantWorkerMatches({
      verified, agencyId: config.agencyId, publicOrigin: config.publicOrigin,
      workerKind: config.workerKind, workerRuntimeId: config.workerRuntimeId, releaseId: config.releaseId,
    });
    const signedLeasePolicy = getTenantWorkerLeasePolicy({ manifest: tenantDeployment, workerKind: config.workerKind });
    if (signedLeasePolicy.ttlMs !== leasePolicy.ttlMs || signedLeasePolicy.heartbeatMs !== leasePolicy.heartbeatMs) invalid();
    const acquireRequest = {
      agencyId: config.agencyId, deploymentId: tenantDeployment.manifest.deploymentId,
      workerKind: config.workerKind, workerRuntimeId: config.workerRuntimeId,
      deploymentGeneration: tenantDeployment.manifest.generation, leaseDurationMs: leasePolicy.ttlMs,
    };
    let acquiredLease;
    const acquisition = Promise.resolve().then(() => runtimeLeaseProvider.acquire(acquireRequest))
      .then((value) => { acquiredLease = value; });
    const acquireResult = await settlesWithin(acquisition, shutdownTimeoutMs, timers);
    if (!acquireResult.settled) {
      startupTimeoutPhase = 'runtime-lease-acquisition';
      acquisition.then(() => runtimeLeaseProvider.release(acquiredLease)).catch(() => {});
      invalid();
    }
    if (acquireResult.error) invalid();
    lease = acquiredLease;
    if (!lease || lease.agencyId !== config.agencyId || lease.deploymentId !== tenantDeployment.manifest.deploymentId
      || lease.workerKind !== config.workerKind || lease.workerRuntimeId !== config.workerRuntimeId
      || lease.deploymentGeneration !== tenantDeployment.manifest.generation
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(lease.leaseId ?? '')
      || !Number.isSafeInteger(lease.generation) || lease.generation < 1
      || lease.leaseDurationMs !== leasePolicy.ttlMs) invalid();
  } catch {
    try { await releaseAfterStartupFailure({ lease, runtimeLeaseProvider, timeoutMs: shutdownTimeoutMs, timers, onCleanupTimeout }); } catch {}
    if (startupTimeoutPhase) { try { onCleanupTimeout(startupTimeoutPhase); } catch {} }
    invalid();
  }
  const entry = registries.get(registry);
  let prepared;
  let preparationTimedOut = false;
  let preparationStillPending = false;
  let startupRenewalTimedOut = false;
  try {
    let preparedCandidate;
    const preparation = Promise.resolve().then(() => entry.factories.get(config.compositionId)(Object.freeze({
      runtime: config.runtime, workerKind: config.workerKind, compositionId: config.compositionId,
      agencyId: config.agencyId, workerRuntimeId: config.workerRuntimeId, releaseId: config.releaseId,
      tenantDeployment,
      ...(signal ? { signal } : {}),
    }))).then((value) => { preparedCandidate = value; });
    const preparationResult = await settlesWithin(preparation, Math.min(shutdownTimeoutMs, lease.leaseDurationMs), timers);
    if (!preparationResult.settled) {
      preparationTimedOut = true;
      startupTimeoutPhase = 'worker-composition-preparation';
      const graceResult = await settlesWithin(preparation, shutdownTimeoutMs, timers);
      if (graceResult.settled) prepared = graceResult.error ? undefined : preparedCandidate;
      else {
        preparationStillPending = true;
        preparation.then(async () => {
          preparationStillPending = false;
          if (compositions.get(preparedCandidate) !== config.workerKind || typeof preparedCandidate?.close !== 'function') return;
          const closeResult = await settlesWithin(Promise.resolve().then(() => preparedCandidate.close()), shutdownTimeoutMs, timers);
          if (closeResult.settled && !closeResult.error) {
            await releaseAfterStartupFailure({ lease, runtimeLeaseProvider, timeoutMs: shutdownTimeoutMs, timers, onCleanupTimeout });
          }
        }).catch(() => { preparationStillPending = false; });
      }
      invalid();
    }
    if (preparationResult.error) invalid();
    prepared = preparedCandidate;
    if (compositions.get(prepared) !== config.workerKind || prepared.kind !== 'ocs-production-worker-composition'
      || prepared.runtime !== 'production') invalid();
    const renewalStartedAt = performance.now();
    let startupRenewal;
    const renewalResult = await settlesWithin(
      Promise.resolve().then(() => runtimeLeaseProvider.renew(lease)).then((value) => { startupRenewal = value; }),
      Math.min(shutdownTimeoutMs, lease.leaseDurationMs), timers,
    );
    if (!renewalResult.settled) {
      startupRenewalTimedOut = true;
      invalid();
    }
    if (renewalResult.error) invalid();
    const renewalRoundTripMs = Math.ceil(performance.now() - renewalStartedAt);
    if (!startupRenewal || startupRenewal.leaseId !== lease.leaseId
      || startupRenewal.agencyId !== lease.agencyId || startupRenewal.deploymentId !== lease.deploymentId
      || startupRenewal.workerKind !== lease.workerKind || startupRenewal.workerRuntimeId !== lease.workerRuntimeId
      || startupRenewal.generation !== lease.generation + 1 || startupRenewal.leaseDurationMs !== leasePolicy.ttlMs
      || renewalRoundTripMs >= startupRenewal.leaseDurationMs) invalid();
    lease = startupRenewal;
    runtimeLeases.set(prepared, Object.freeze({ lease, provider: runtimeLeaseProvider,
      heartbeatIntervalMs: leasePolicy.heartbeatMs, initialRemainingLeaseMs: leasePolicy.ttlMs - renewalRoundTripMs }));
    return prepared;
  } catch {
    let closed = !prepared;
    if (prepared && typeof prepared.close === 'function') {
      const closeResult = await settlesWithin(Promise.resolve().then(() => prepared.close()), shutdownTimeoutMs, timers);
      if (!closeResult.settled) { try { onCleanupTimeout('close'); } catch {} }
      else closed = !closeResult.error;
    }
    if (closed && !preparationStillPending) try { await releaseAfterStartupFailure({ lease, runtimeLeaseProvider, timeoutMs: shutdownTimeoutMs, timers, onCleanupTimeout }); } catch {}
    if (preparationTimedOut) { try { onCleanupTimeout(startupTimeoutPhase); } catch {} }
    if (startupRenewalTimedOut) { try { onCleanupTimeout('startup-renewal'); } catch {} }
    invalid();
  }
}

export async function runRegisteredProductionWorker({ workerKind, env, registry, signal, onResult = () => {}, onError = () => {}, onShutdownTimeout = () => {
  process.stderr.write('Production worker shutdown exceeded its safety deadline; terminating the process.\n');
  process.exit(1);
}, shutdownTimeoutMs, tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys } = {}) {
  if (typeof onResult !== 'function' || typeof onError !== 'function' || typeof onShutdownTimeout !== 'function') invalid();
  const config = parseProductionWorkerConfig({ env, workerKind });
  if (signal?.aborted) return Object.freeze({ status: 'stopped', processed: 0 });
  const controller = new AbortController();
  const abortFromParent = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', abortFromParent, { once: true });
  try {
    const composition = await resolveProductionWorkerComposition({
      config, registry, signal: controller.signal, tenantDeploymentProvider,
      runtimeLeaseProvider, trustedTenantManifestPublicKeys, env,
      shutdownTimeoutMs, onCleanupTimeout: onShutdownTimeout,
    });
    const lease = runtimeLeases.get(composition);
    if (!lease) invalid();
    return await runWithProductionRuntimeLease({
      composition, lease: lease.lease, leaseProvider: lease.provider,
      heartbeatIntervalMs: lease.heartbeatIntervalMs, initialRemainingLeaseMs: lease.initialRemainingLeaseMs, signal,
      controller, onResult, onError, onShutdownTimeout,
      ...(shutdownTimeoutMs === undefined ? {} : { shutdownTimeoutMs }),
    });
  } finally {
    signal?.removeEventListener('abort', abortFromParent);
  }
}

export function installProductionWorkerShutdownHandlers({ controller = new AbortController(), processObject = process } = {}) {
  if (!(controller instanceof AbortController) || !processObject
    || typeof processObject.once !== 'function' || typeof processObject.removeListener !== 'function') invalid();
  const shutdown = () => controller.abort();
  processObject.once('SIGINT', shutdown);
  processObject.once('SIGTERM', shutdown);
  return Object.freeze({
    controller,
    remove: () => {
      processObject.removeListener('SIGINT', shutdown);
      processObject.removeListener('SIGTERM', shutdown);
    },
  });
}
