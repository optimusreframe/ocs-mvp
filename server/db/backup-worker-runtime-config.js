import { assertBackupWorkerComposition, assertBackupWorkerCompositionScope } from './backup-worker-composition.js';
import { assertVerifiedTenantWorkerMatches, getTenantWorkerLeasePolicy, verifyTenantDeploymentManifestEnvelope } from '../tenant-deployment-manifest.js';
import { parseProductionRuntimeLeasePolicy } from '../runtime-lease-policy.js';
import { PRODUCTION_WORKER_SHUTDOWN_TIMEOUT_MS, settlesWithin } from '../runtime-lease-supervisor.js';

const COMPOSITION_ID = /^[a-z][a-z0-9-]{1,62}[a-z0-9]$/;
export const BACKUP_WORKER_ENVIRONMENT_SELECTORS = Object.freeze([
  'OCS_AGENCY_ID', 'OCS_BACKUP_WORKER_RUNTIME_ID', 'OCS_RELEASE_ID', 'OCS_TENANT_PUBLIC_ORIGIN',
  'OCS_BACKUP_WORKER_ENABLED', 'OCS_BACKUP_WORKER_COMPOSITION_ID',
]);
const configs = new WeakSet();
const registries = new WeakMap();
const runtimeLeases = new WeakMap();

function invalid() {
  throw new Error('Backup worker runtime configuration is invalid or unavailable.');
}

/** Parse only safe registry selectors. This does not read URLs, secret values, or provider defaults. */
export function parseBackupWorkerRuntimeConfig(env = process.env) {
  if (!env || typeof env !== 'object' || Array.isArray(env)
    || env.OCS_RUNTIME !== 'production' || env.OCS_BACKUP_WORKER_ENABLED !== '1'
    || !COMPOSITION_ID.test(env.OCS_BACKUP_WORKER_COMPOSITION_ID ?? '')
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(env.OCS_AGENCY_ID ?? '')
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(env.OCS_BACKUP_WORKER_RUNTIME_ID ?? '')
    || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(env.OCS_RELEASE_ID ?? '')) invalid();
  let publicOrigin;
  try { publicOrigin = new URL(env.OCS_TENANT_PUBLIC_ORIGIN); } catch { invalid(); }
  if (publicOrigin.protocol !== 'https:' || publicOrigin.origin !== env.OCS_TENANT_PUBLIC_ORIGIN
    || publicOrigin.username || publicOrigin.password || publicOrigin.pathname !== '/' || publicOrigin.search || publicOrigin.hash) invalid();
  let runtimeLeasePolicy;
  try { runtimeLeasePolicy = parseProductionRuntimeLeasePolicy({ env, workerKind: 'backup' }); } catch { invalid(); }
  const config = Object.freeze({
    runtime: 'production',
    compositionId: env.OCS_BACKUP_WORKER_COMPOSITION_ID,
    agencyId: env.OCS_AGENCY_ID.toLowerCase(),
    workerRuntimeId: env.OCS_BACKUP_WORKER_RUNTIME_ID.toLowerCase(),
    releaseId: env.OCS_RELEASE_ID,
    publicOrigin: publicOrigin.origin,
    runtimeLeasePolicy,
  });
  configs.add(config);
  return config;
}

/** Register only statically imported factories. Environment variables can select an ID, never a module path. */
export function createBackupWorkerCompositionRegistry(factories = {}) {
  if (!factories || typeof factories !== 'object' || Array.isArray(factories)
    || (Object.getPrototypeOf(factories) !== Object.prototype && Object.getPrototypeOf(factories) !== null)) invalid();
  const entries = Object.entries(factories);
  if (entries.some(([id, factory]) => !COMPOSITION_ID.test(id) || typeof factory !== 'function')) invalid();
  const registry = Object.freeze({ kind: 'ocs-backup-static-composition-registry' });
  registries.set(registry, new Map(entries));
  return registry;
}

export function assertBackupWorkerCompositionRegistered({ config, registry } = {}) {
  const factories = registry && registries.get(registry);
  if (!configs.has(config) || !factories || !factories.has(config.compositionId)) invalid();
  return config;
}

export async function resolveRegisteredBackupWorkerComposition({ config, registry, signal, tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys,
  shutdownTimeoutMs = PRODUCTION_WORKER_SHUTDOWN_TIMEOUT_MS, timers = globalThis, onCleanupTimeout = () => {} } = {}) {
  assertBackupWorkerCompositionRegistered({ config, registry });
  if (tenantDeploymentProvider?.kind !== 'tenant-deployment-manifest-provider'
    || typeof tenantDeploymentProvider.readDeployment !== 'function'
    || runtimeLeaseProvider?.kind !== 'ocs-runtime-lease-provider'
    || typeof runtimeLeaseProvider.acquire !== 'function' || typeof runtimeLeaseProvider.renew !== 'function'
    || typeof runtimeLeaseProvider.release !== 'function'
    || !Number.isSafeInteger(shutdownTimeoutMs) || shutdownTimeoutMs < 1 || shutdownTimeoutMs > 300_000
    || typeof timers?.setTimeout !== 'function' || typeof timers?.clearTimeout !== 'function'
    || typeof onCleanupTimeout !== 'function'
    || !(trustedTenantManifestPublicKeys instanceof Map)) invalid();
  let tenantDeployment;
  let lease;
  try {
    const envelope = await tenantDeploymentProvider.readDeployment({
      agencyId: config.agencyId, workerKind: 'backup', workerRuntimeId: config.workerRuntimeId,
    });
    const verified = verifyTenantDeploymentManifestEnvelope({
      payload: envelope?.payload, signature: envelope?.signature, keyId: envelope?.keyId,
      trustedPublicKeys: trustedTenantManifestPublicKeys,
    });
    tenantDeployment = assertVerifiedTenantWorkerMatches({
      verified, agencyId: config.agencyId, publicOrigin: config.publicOrigin,
      workerKind: 'backup', workerRuntimeId: config.workerRuntimeId, releaseId: config.releaseId,
    });
    const signedLeasePolicy = getTenantWorkerLeasePolicy({ manifest: tenantDeployment, workerKind: 'backup' });
    if (signedLeasePolicy.ttlMs !== config.runtimeLeasePolicy.ttlMs
      || signedLeasePolicy.heartbeatMs !== config.runtimeLeasePolicy.heartbeatMs) invalid();
    lease = await runtimeLeaseProvider.acquire({
      agencyId: config.agencyId, deploymentId: tenantDeployment.manifest.deploymentId,
      workerKind: 'backup', workerRuntimeId: config.workerRuntimeId,
      deploymentGeneration: tenantDeployment.manifest.generation,
      leaseDurationMs: config.runtimeLeasePolicy.ttlMs,
    });
    if (!lease || lease.agencyId !== config.agencyId || lease.deploymentId !== tenantDeployment.manifest.deploymentId
      || lease.workerKind !== 'backup' || lease.workerRuntimeId !== config.workerRuntimeId
      || lease.deploymentGeneration !== tenantDeployment.manifest.generation
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(lease.leaseId ?? '')
      || !Number.isSafeInteger(lease.generation) || lease.generation < 1
      || lease.leaseDurationMs !== config.runtimeLeasePolicy.ttlMs) invalid();
  } catch {
    if (lease) {
      const result = await settlesWithin(Promise.resolve().then(() => runtimeLeaseProvider.release(lease)), shutdownTimeoutMs, timers);
      if (!result.settled) { try { onCleanupTimeout('release'); } catch {} }
    }
    invalid();
  }
  let prepared;
  let released = false;
  const releaseLease = async () => {
    if (!lease || released) return;
    const result = await settlesWithin(Promise.resolve().then(() => runtimeLeaseProvider.release(lease)), shutdownTimeoutMs, timers);
    if (!result.settled) { try { onCleanupTimeout('release'); } catch {} return; }
    if (result.error) throw result.error;
    released = true;
  };
  const factories = registries.get(registry);
  const factory = factories.get(config.compositionId);
  try { prepared = await factory(Object.freeze({
    runtime: config.runtime, compositionId: config.compositionId, agencyId: config.agencyId,
    workerRuntimeId: config.workerRuntimeId, releaseId: config.releaseId, tenantDeployment,
    restoreScope: Object.freeze({
      agencyId: tenantDeployment.manifest.agencyId,
      deploymentId: tenantDeployment.manifest.deploymentId,
      databaseResourceId: tenantDeployment.manifest.resourceBindings.database,
    }),
    runtimeLeasePolicy: config.runtimeLeasePolicy,
    ...(signal ? { signal } : {}),
  })); }
  catch {
    try { await releaseLease(); } catch {}
    invalid();
  }
  try {
    assertBackupWorkerComposition(prepared);
    assertBackupWorkerCompositionScope(prepared, {
      agencyId: tenantDeployment.manifest.agencyId,
      deploymentId: tenantDeployment.manifest.deploymentId,
      databaseResourceId: tenantDeployment.manifest.resourceBindings.database,
    });
    const renewalStartedAt = performance.now();
    let renewed;
    const renewalResult = await settlesWithin(
      Promise.resolve().then(() => runtimeLeaseProvider.renew(lease)).then((value) => { renewed = value; }),
      Math.min(shutdownTimeoutMs, lease.leaseDurationMs), timers,
    );
    if (!renewalResult.settled || renewalResult.error) invalid();
    const renewalRoundTripMs = Math.ceil(performance.now() - renewalStartedAt);
    if (!renewed || renewed.leaseId !== lease.leaseId || renewed.agencyId !== lease.agencyId
      || renewed.deploymentId !== lease.deploymentId || renewed.workerKind !== lease.workerKind
      || renewed.workerRuntimeId !== lease.workerRuntimeId || renewed.deploymentGeneration !== lease.deploymentGeneration
      || renewed.generation !== lease.generation + 1 || renewed.leaseDurationMs !== config.runtimeLeasePolicy.ttlMs
      || renewalRoundTripMs >= renewed.leaseDurationMs) invalid();
    lease = renewed;
    registerBackupWorkerRuntimeLease(prepared, { lease, provider: runtimeLeaseProvider,
      heartbeatIntervalMs: config.runtimeLeasePolicy.heartbeatMs,
      initialRemainingLeaseMs: config.runtimeLeasePolicy.ttlMs - renewalRoundTripMs,
    });
  } catch {
    let closed = !prepared;
    if (typeof prepared?.close === 'function') {
      const result = await settlesWithin(Promise.resolve().then(() => prepared.close()), shutdownTimeoutMs, timers);
      if (!result.settled) { try { onCleanupTimeout('close'); } catch {} }
      else closed = !result.error;
    }
    if (closed) try { await releaseLease(); } catch {}
    invalid();
  }
  return prepared;
}

export function getBackupWorkerRuntimeLease(composition) {
  return composition && typeof composition === 'object' ? runtimeLeases.get(composition) : undefined;
}

/** Internal lifecycle binding; the weak association is never serialized into the worker composition. */
export function registerBackupWorkerRuntimeLease(composition, runtimeLease) {
  if (!composition || typeof composition !== 'object' || !runtimeLease || typeof runtimeLease !== 'object'
    || !runtimeLease.lease || !runtimeLease.provider || typeof runtimeLease.provider.renew !== 'function'
    || typeof runtimeLease.provider.release !== 'function'
    || !Number.isSafeInteger(runtimeLease.heartbeatIntervalMs) || runtimeLease.heartbeatIntervalMs < 100
    || !Number.isSafeInteger(runtimeLease.initialRemainingLeaseMs) || runtimeLease.initialRemainingLeaseMs < 1) invalid();
  runtimeLeases.set(composition, Object.freeze({ ...runtimeLease }));
}

export async function resolveBackupWorkerRuntime({ env = process.env, registry, signal, tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys } = {}) {
  const config = parseBackupWorkerRuntimeConfig(env);
  return resolveRegisteredBackupWorkerComposition({ config, registry, signal, tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys });
}
