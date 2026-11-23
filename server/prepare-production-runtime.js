import { buildProductionApp } from './app.js';
import { parseProductionRuntimeConfig } from './production-runtime-config.js';
import { assertProductionSecretProvider, destroyProductionSecretBundle, loadProductionSecretBundle } from './production-secret-bundle.js';
import { createProductionDatabasePool } from './production-database-pool.js';
import { assertPrivateStorageAdapter, assertTenantPrivateStorageAdapter } from './documents/private-storage.js';
import { assertVerifiedTenantDeploymentMatches, getTenantApiRuntimeLeasePolicy, verifyTenantDeploymentManifestEnvelope } from './tenant-deployment-manifest.js';
import { assertProductionPortalStepUpDeliveryContract } from './notifications/portal-stepup-delivery-composition.js';
import { settlesWithin } from './runtime-lease-supervisor.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const PRODUCTION_TENANT_MANIFEST_READ_TIMEOUT_MS = 10_000;
export const PRODUCTION_API_STARTUP_CLEANUP_TIMEOUT_MS = 5_000;

function defaultStartupCleanupTimeout(phase) {
  process.stderr.write(`OCS production API startup cleanup exceeded its safety deadline (${phase}); terminating the process.\n`);
  process.exit(1);
}

function assertAgencyApiLease(lease, { agencyId, deploymentId, runtimeId, deploymentGeneration, ttlMs }, prior = undefined) {
  const keys = ['agencyId', 'deploymentGeneration', 'deploymentId', 'generation', 'leaseDurationMs', 'leaseId', 'workerKind', 'workerRuntimeId'];
  if (!lease || typeof lease !== 'object' || Array.isArray(lease)
    || Object.keys(lease).sort().join(',') !== [...keys].sort().join(',')
    || !uuidPattern.test(lease.leaseId ?? '') || lease.agencyId !== agencyId
    || lease.deploymentId !== deploymentId || lease.workerKind !== 'agency-api'
    || lease.workerRuntimeId !== runtimeId || lease.deploymentGeneration !== deploymentGeneration
    || !Number.isSafeInteger(lease.generation) || lease.generation < 1 || lease.leaseDurationMs !== ttlMs
    || (prior && (lease.leaseId !== prior.leaseId || lease.generation !== prior.generation + 1
      || lease.agencyId !== prior.agencyId || lease.deploymentId !== prior.deploymentId
      || lease.workerKind !== prior.workerKind || lease.workerRuntimeId !== prior.workerRuntimeId
      || lease.deploymentGeneration !== prior.deploymentGeneration))) {
    throw new Error('Production agency API runtime lease is invalid or unavailable.');
  }
  return Object.freeze({ ...lease });
}

async function callWithDeadline(operation, timeoutMs, timeoutMessage = 'Production agency API runtime lease deadline expired.', onTimeout = () => {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new Error('Production agency API runtime lease deadline expired.');
  let timer;
  const timeout = new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        try { onTimeout(); } catch {}
        reject(new Error(timeoutMessage));
      }, timeoutMs);
  });
  try { return await Promise.race([Promise.resolve().then(operation), timeout]); }
  finally { clearTimeout(timer); }
}

/**
 * Authenticate the dedicated agency deployment before secret retrieval, storage
 * adapters, or a database pool are initialized. This phase only reads the
 * injected manifest provider and validates public configuration/references.
 */
export async function preflightProductionTenantDeployment({
  env = process.env,
  tenantDeploymentProvider,
  trustedTenantManifestPublicKeys,
  runtimeLeaseProvider,
  manifestReadTimeoutMs = PRODUCTION_TENANT_MANIFEST_READ_TIMEOUT_MS,
} = {}) {
  const config = parseProductionRuntimeConfig(env);
  if (tenantDeploymentProvider?.kind !== 'tenant-deployment-manifest-provider'
    || typeof tenantDeploymentProvider.readDeployment !== 'function'
    || !(trustedTenantManifestPublicKeys instanceof Map) || trustedTenantManifestPublicKeys.size === 0) {
    throw new TypeError('Production tenant deployment manifest and separately pinned trust keys are required.');
  }
  if (!Number.isSafeInteger(manifestReadTimeoutMs) || manifestReadTimeoutMs < 1 || manifestReadTimeoutMs > 300_000) {
    throw new TypeError('Production tenant deployment manifest read deadline is invalid.');
  }
  let tenantDeployment;
  try {
    const envelope = await callWithDeadline(
      () => tenantDeploymentProvider.readDeployment({ agencyId: config.agencyId, runtimeId: config.runtimeId }),
      manifestReadTimeoutMs,
      'Production tenant deployment manifest read exceeded its startup deadline.',
    );
    const verified = verifyTenantDeploymentManifestEnvelope({
      payload: envelope?.payload,
      signature: envelope?.signature,
      keyId: envelope?.keyId,
      trustedPublicKeys: trustedTenantManifestPublicKeys,
    });
    tenantDeployment = assertVerifiedTenantDeploymentMatches({
      verified,
      agencyId: config.agencyId,
      publicOrigin: config.publicOrigin,
      runtimeId: config.runtimeId,
      deploymentGeneration: config.deploymentGeneration,
      releaseId: config.releaseId,
    });
  } catch {
    throw new Error('Production tenant deployment manifest could not be authenticated and matched.');
  }
  return Object.freeze({ config, tenantDeployment });
}

/** Prepare a production API without binding a listener; the caller owns serving it. */
export async function prepareProductionRuntime({
  env = process.env,
  secretProvider,
  tenantDeploymentProvider,
  trustedTenantManifestPublicKeys,
  runtimeLeaseProvider,
  PoolClass,
  migrationDirectory,
  privateStorageAdapter,
  portalStepUpDeliveryReadiness,
  portalStepUpDeliveryContract = null,
  resolvePortalIdentity,
  resolveMitigationIdentity,
  onDatabasePoolError,
  globalRateLimitMax = 120,
  manifestReadTimeoutMs = PRODUCTION_TENANT_MANIFEST_READ_TIMEOUT_MS,
  runtimeLeaseAcquisitionTimeoutMs,
  startupCleanupTimeoutMs = PRODUCTION_API_STARTUP_CLEANUP_TIMEOUT_MS,
  onStartupCleanupTimeout = defaultStartupCleanupTimeout,
} = {}) {
  if (!env || typeof env !== 'object' || Array.isArray(env) || env.OCS_RUNTIME !== 'production') {
    throw new Error('Production runtime preparation requires OCS_RUNTIME=production.');
  }
  if (portalStepUpDeliveryReadiness !== undefined && portalStepUpDeliveryReadiness !== null) {
    throw new Error('Production Portal delivery requires a reviewed worker and verified credential composition; callback-only readiness is not supported.');
  }
  if (!Number.isSafeInteger(startupCleanupTimeoutMs) || startupCleanupTimeoutMs < 1 || startupCleanupTimeoutMs > 300_000
    || typeof onStartupCleanupTimeout !== 'function') {
    throw new TypeError('Production agency API startup cleanup policy is invalid.');
  }
  if (portalStepUpDeliveryContract !== null) {
    let agencyId;
    try {
      agencyId = env.OCS_AGENCY_ID?.toLowerCase();
      assertProductionPortalStepUpDeliveryContract(portalStepUpDeliveryContract, { agencyId });
    } catch {
      throw new Error('Production Portal delivery contract must be verified for the pinned agency before runtime preflight.');
    }
  }
  const { config, tenantDeployment } = await preflightProductionTenantDeployment({
    env, tenantDeploymentProvider, trustedTenantManifestPublicKeys, manifestReadTimeoutMs,
  });
  if (portalStepUpDeliveryContract !== null
    && portalStepUpDeliveryContract.databaseResourceId !== tenantDeployment.manifest.resourceBindings.database) {
    throw new Error('Production Portal delivery contract is not bound to the signed tenant database.');
  }
  assertPrivateStorageAdapter(privateStorageAdapter, { runtime: 'production' });
  assertTenantPrivateStorageAdapter(privateStorageAdapter, {
    runtime: config.runtime,
    expectedResourceId: tenantDeployment.manifest.resourceBindings.objectStorage,
  });
  if (typeof resolveMitigationIdentity !== 'function') {
    throw new TypeError('Production Mitigation identity adapter is required.');
  }
  if (runtimeLeaseProvider?.kind !== 'ocs-runtime-lease-provider'
    || typeof runtimeLeaseProvider.acquire !== 'function'
    || typeof runtimeLeaseProvider.assertCurrent !== 'function'
    || typeof runtimeLeaseProvider.renew !== 'function'
    || typeof runtimeLeaseProvider.release !== 'function') {
    throw new TypeError('A dedicated agency API runtime lease provider is required.');
  }
  assertProductionSecretProvider(secretProvider);
  let signedLeasePolicy;
  try { signedLeasePolicy = getTenantApiRuntimeLeasePolicy({ manifest: tenantDeployment }); }
  catch { throw new Error('Production agency API runtime lease policy is missing from the signed deployment.'); }
  if (signedLeasePolicy.ttlMs !== config.apiRuntimeLeasePolicy.ttlMs
    || signedLeasePolicy.heartbeatMs !== config.apiRuntimeLeasePolicy.heartbeatMs) {
    throw new Error('Production agency API runtime lease policy does not match the signed deployment.');
  }
  const leaseIdentity = Object.freeze({
    agencyId: config.agencyId,
    deploymentId: tenantDeployment.manifest.deploymentId,
    runtimeId: config.runtimeId,
    deploymentGeneration: config.deploymentGeneration,
    ttlMs: signedLeasePolicy.ttlMs,
  });
  const leaseStartedAt = performance.now();
  const leaseAcquireTimeoutMs = runtimeLeaseAcquisitionTimeoutMs ?? leaseIdentity.ttlMs;
  if (!Number.isSafeInteger(leaseAcquireTimeoutMs) || leaseAcquireTimeoutMs < 1
    || leaseAcquireTimeoutMs > leaseIdentity.ttlMs) {
    throw new TypeError('Production agency API runtime lease acquisition deadline is invalid.');
  }
  let runtimeLease;
  let secretBundle;
  let databasePreflight;
  let app;
  try {
    let acquisitionTimedOut = false;
    const acquisition = Promise.resolve().then(() => runtimeLeaseProvider.acquire({
      agencyId: leaseIdentity.agencyId,
      deploymentId: leaseIdentity.deploymentId,
      workerKind: 'agency-api',
      workerRuntimeId: leaseIdentity.runtimeId,
      deploymentGeneration: leaseIdentity.deploymentGeneration,
      leaseDurationMs: leaseIdentity.ttlMs,
    }));
    acquisition.then((lateLease) => {
      if (acquisitionTimedOut) return Promise.resolve().then(() => runtimeLeaseProvider.release(lateLease));
      return undefined;
    }).catch(() => {});
    const acquiredLease = await callWithDeadline(() => acquisition, leaseAcquireTimeoutMs,
      'Production agency API runtime lease acquisition exceeded its startup deadline.',
      () => { acquisitionTimedOut = true; });
    try { runtimeLease = assertAgencyApiLease(acquiredLease, leaseIdentity); }
    catch (error) {
      try { await runtimeLeaseProvider.release(acquiredLease); } catch {}
      throw error;
    }
    secretBundle = await loadProductionSecretBundle({
      provider: secretProvider,
      secretReferences: config.secretReferences,
      databaseLoginRole: config.databaseLoginRole,
      runtime: config.runtime,
    });
    databasePreflight = await createProductionDatabasePool({
      config,
      tenantDeployment,
      secretBundle,
      ...(PoolClass ? { PoolClass } : {}),
      ...(migrationDirectory ? { migrationDirectory } : {}),
      ...(onDatabasePoolError ? { onPoolError: onDatabasePoolError } : {}),
    });
    // The pool owns its connection configuration after construction; discard
    // the separately held password bytes before building the API.
    secretBundle.databasePassword.fill(0);
    app = await buildProductionApp({
      config,
      secretBundle,
      databasePreflight,
      tenantDeployment,
      privateStorageAdapter,
      portalStepUpDeliveryReadiness,
      portalStepUpDeliveryContract,
      resolvePortalIdentity,
      resolveMitigationIdentity,
      globalRateLimitMax,
    });
    const renewalStartedAt = performance.now();
    const leaseRemainingMs = Math.floor(runtimeLease.leaseDurationMs - (renewalStartedAt - leaseStartedAt));
    const startupRenewal = assertAgencyApiLease(await callWithDeadline(
      () => runtimeLeaseProvider.renew(runtimeLease), leaseRemainingMs,
    ), leaseIdentity, runtimeLease);
    const renewalElapsedMs = Math.ceil(Math.max(0, performance.now() - renewalStartedAt));
    if (renewalElapsedMs >= startupRenewal.leaseDurationMs) {
      throw new Error('Production agency API runtime lease expired during startup.');
    }
    runtimeLease = startupRenewal;
    let closePromise;
    return Object.freeze({
      app,
      config,
      secretVersionIds: secretBundle.versions,
      runtimeLease,
      runtimeLeaseProvider,
      runtimeLeaseHeartbeatIntervalMs: signedLeasePolicy.heartbeatMs,
      runtimeLeaseInitialRemainingMs: startupRenewal.leaseDurationMs - renewalElapsedMs,
      advanceRuntimeLease(nextLease) {
        runtimeLease = assertAgencyApiLease(nextLease, leaseIdentity, runtimeLease);
      },
      close() {
        closePromise ??= (async () => {
          try { await app.close(); }
          finally {
            try { await databasePreflight.database.end(); }
            finally {
              destroyProductionSecretBundle(secretBundle);
              try { await runtimeLeaseProvider.release(runtimeLease); } catch {}
            }
          }
        })();
        return closePromise;
      },
    });
  } catch (error) {
    let resourcesCanCloseInOrder = true;
    if (app) {
      const appClose = await settlesWithin(Promise.resolve().then(() => app.close()), startupCleanupTimeoutMs);
      if (!appClose.settled) {
        resourcesCanCloseInOrder = false;
        try { onStartupCleanupTimeout('app-close'); } catch {}
      }
    }
    if (resourcesCanCloseInOrder && databasePreflight?.database) {
      const databaseClose = await settlesWithin(Promise.resolve().then(() => databasePreflight.database.end()), startupCleanupTimeoutMs);
      if (!databaseClose.settled) {
        resourcesCanCloseInOrder = false;
        try { onStartupCleanupTimeout('database-close'); } catch {}
      }
    }
    if (secretBundle) destroyProductionSecretBundle(secretBundle);
    if (runtimeLease && resourcesCanCloseInOrder) {
      const leaseRelease = await settlesWithin(Promise.resolve().then(() => runtimeLeaseProvider.release(runtimeLease)), startupCleanupTimeoutMs);
      if (!leaseRelease.settled) { try { onStartupCleanupTimeout('runtime-lease-release'); } catch {} }
    }
    throw error;
  }
}
