import { setTimeout as delay } from 'node:timers/promises';
import { assertVerifiedTenantWorkerMatches } from '../tenant-deployment-manifest.js';
import { safeOperationalErrorCode } from '../safe-operational-error.js';
import { purgeExpiredIdempotencyRecords } from '../db/purge-expired-idempotency.js';
import { createRateLimitRetentionWorker } from '../db/rate-limit-retention-worker.js';
import { createPolicyExtractionRetentionWorker } from '../db/policy-extraction-job-retention-worker.js';
import { createOidcLoginTransactionRetentionWorker } from '../db/oidc-login-transaction-retention-worker.js';
import { createClaimExportRetentionWorker } from '../exports/claim-export-retention-worker.js';
import { createContactChallengeExpiryWorker } from '../db/expire-contact-challenges.js';
import { createBackupRestoreSessionRepository } from '../control-plane/backup-restore-session-repository.js';
import { assertBackupRestoreSessionPoolLease, assertBackupRestoreSessionPoolProvider } from '../control-plane/backup-restore-session-pool-provider.js';
import { assertAgencyScopedBackupRestoreTarget } from '../db/backup-restore-worker.js';
import { assertBackupRestoreTargetLease } from '../db/backup-restore-target-provider.js';
import { assertResolvedBackupRestoreTargetProvider, resolveBackupRestoreTargetProvider } from '../db/backup-restore-target-provider-registry.js';
import { productionBackupRestoreTargetProviderRegistry } from '../db/backup-restore-target-production-registry.js';
import { runBackupRestoreSessionReconcilerWorker } from '../db/backup-restore-session-reconciler-worker.js';
import { createProductionWorkerComposition, createProductionWorkerRegistry } from '../production-worker-runtime.js';
import { PRODUCTION_MAINTENANCE_WORKER_KINDS } from '../production-process-catalog.js';

const scopedResources = new WeakSet();
const COMPOSITION_ID = 'ocs-maintenance-v1';
const settingKeys = Object.freeze({
  'idempotency-retention': ['batchSize', 'intervalMs'],
  'rate-limit-retention': ['batchSize', 'intervalMs'],
  'policy-job-retention': ['retentionMs', 'intervalMs'],
  'oidc-login-transaction-retention': ['retentionMs', 'intervalMs'],
  'claim-export-retention': ['batchSize', 'intervalMs'],
  'contact-challenge-expiry': ['batchSize', 'intervalMs'],
  'backup-restore-session-reconciliation': ['batchSize', 'intervalMs'],
});

function invalid() {
  throw new Error('Production maintenance worker composition is invalid or unavailable.');
}

/**
 * Create a scoped resource capability only from the signed worker context emitted by
 * resolveProductionWorkerComposition. The provider that opens the DB/storage remains
 * an explicit, statically selected dependency.
 */
export async function createProductionTenantMaintenanceResources({ context, database, databaseResourceId, privateStorageAdapter, privateStorageResourceId, expireContactChallenges, close } = {}) {
  if (typeof close !== 'function') invalid();
  try {
    if (!context || context.runtime !== 'production' || !PRODUCTION_MAINTENANCE_WORKER_KINDS.includes(context.workerKind)
      || context.workerKind === 'backup-restore-session-reconciliation'
      || !database || typeof database.query !== 'function' || typeof database.connect !== 'function') invalid();
    const tenantDeployment = context.tenantDeployment;
    assertVerifiedTenantWorkerMatches({
      verified: tenantDeployment, agencyId: context.agencyId,
      publicOrigin: tenantDeployment.manifest.publicOrigin,
      workerKind: context.workerKind, workerRuntimeId: context.workerRuntimeId, releaseId: context.releaseId,
    });
    if (typeof databaseResourceId !== 'string'
      || databaseResourceId !== tenantDeployment.manifest.resourceBindings.database) invalid();
    if (context.workerKind === 'claim-export-retention'
      && (!privateStorageAdapter || typeof privateStorageAdapter.remove !== 'function'
        || typeof privateStorageResourceId !== 'string'
        || privateStorageResourceId !== tenantDeployment.manifest.resourceBindings.objectStorage)) invalid();
    if (context.workerKind === 'contact-challenge-expiry' && typeof expireContactChallenges !== 'function') invalid();
    const resources = Object.freeze({
      kind: 'ocs-production-tenant-maintenance-resources',
      agencyId: context.agencyId, workerKind: context.workerKind,
      workerRuntimeId: context.workerRuntimeId, deploymentId: tenantDeployment.manifest.deploymentId,
      databaseResourceId, database,
      ...(privateStorageAdapter ? { privateStorageResourceId, privateStorageAdapter } : {}),
      ...(expireContactChallenges ? { expireContactChallenges } : {}), close,
    });
    scopedResources.add(resources);
    return resources;
  } catch {
    try { await close(); } catch {}
    invalid();
  }
}

/** Bind restore cleanup to a signed agency deployment and its dedicated database resource. */
export async function createProductionBackupRestoreReconciliationResources({
  context, controlPlanePoolProvider, restoreTargetProviderRegistry = productionBackupRestoreTargetProviderRegistry,
} = {}) {
  let controlPlaneLease;
  let targetLease;
  let closeFinished = false;
  const closeResources = async () => {
    if (closeFinished) return;
    let failed = false;
    try { await targetLease?.close(); } catch { failed = true; }
    try { await controlPlaneLease?.close(); } catch { failed = true; }
    if (failed) invalid();
    closeFinished = true;
  };
  try {
    if (!context || context.runtime !== 'production' || context.workerKind !== 'backup-restore-session-reconciliation'
      || !controlPlanePoolProvider) invalid();
    const tenantDeployment = context.tenantDeployment;
    assertVerifiedTenantWorkerMatches({
      verified: tenantDeployment, agencyId: context.agencyId,
      publicOrigin: tenantDeployment.manifest.publicOrigin,
      workerKind: context.workerKind, workerRuntimeId: context.workerRuntimeId, releaseId: context.releaseId,
    });
    const scope = Object.freeze({
      agencyId: context.agencyId,
      deploymentId: tenantDeployment.manifest.deploymentId,
      databaseResourceId: tenantDeployment.manifest.resourceBindings.database,
    });
    try { assertBackupRestoreSessionPoolProvider(controlPlanePoolProvider); } catch { invalid(); }
    controlPlaneLease = await controlPlanePoolProvider.open({ scope: Object.freeze({ agencyId: scope.agencyId, deploymentId: scope.deploymentId }) });
    try { assertBackupRestoreSessionPoolLease(controlPlaneLease, { agencyId: scope.agencyId, deploymentId: scope.deploymentId }); } catch { invalid(); }
    const restoreTargetProvider = await resolveBackupRestoreTargetProvider({ context, registry: restoreTargetProviderRegistry });
    try { assertResolvedBackupRestoreTargetProvider(restoreTargetProvider, scope); } catch { invalid(); }
    targetLease = await restoreTargetProvider.open({ scope });
    try { assertBackupRestoreTargetLease(targetLease, scope); } catch { invalid(); }
    const target = targetLease.target;
    assertAgencyScopedBackupRestoreTarget(target, scope);
    const sessionLedger = createBackupRestoreSessionRepository({ pool: controlPlaneLease.pool });
    const resources = Object.freeze({
      kind: 'ocs-production-restore-reconciliation-resources',
      agencyId: context.agencyId, workerKind: context.workerKind, workerRuntimeId: context.workerRuntimeId,
      deploymentId: scope.deploymentId, databaseResourceId: scope.databaseResourceId,
      scope, target, targetLease, sessionLedger, close: closeResources,
    });
    scopedResources.add(resources);
    return resources;
  } catch {
    try { await closeResources(); } catch {}
    invalid();
  }
}

function assertResourceScope(resources, context) {
  if (!scopedResources.has(resources) || resources.agencyId !== context.agencyId
    || resources.workerKind !== context.workerKind || resources.workerRuntimeId !== context.workerRuntimeId
    || resources.deploymentId !== context.tenantDeployment.manifest.deploymentId
    || resources.databaseResourceId !== context.tenantDeployment.manifest.resourceBindings.database
    || (resources.workerKind === 'claim-export-retention'
      && resources.privateStorageResourceId !== context.tenantDeployment.manifest.resourceBindings.objectStorage)) invalid();
  if (resources.workerKind === 'backup-restore-session-reconciliation') {
    const expectedScope = {
      agencyId: context.agencyId,
      deploymentId: context.tenantDeployment.manifest.deploymentId,
      databaseResourceId: context.tenantDeployment.manifest.resourceBindings.database,
    };
    if (resources.kind !== 'ocs-production-restore-reconciliation-resources'
      || JSON.stringify(resources.scope) !== JSON.stringify(expectedScope)) invalid();
    try { assertAgencyScopedBackupRestoreTarget(resources.target, expectedScope); } catch { invalid(); }
    try { assertBackupRestoreTargetLease(resources.targetLease, expectedScope); } catch { invalid(); }
    return;
  }
  if (resources.kind !== 'ocs-production-tenant-maintenance-resources') invalid();
}

async function runIdempotencyRetention({ database, batchSize, intervalMs, signal, onResult, onError, purge }) {
  if (!signal || typeof signal.aborted !== 'boolean') invalid();
  while (!signal.aborted) {
    try {
      const removed = await purge({ client: database, batchSize, signal });
      if (!Number.isSafeInteger(removed) || removed < 0) invalid();
      onResult(Object.freeze({ status: signal.aborted ? 'stopped' : 'completed', removed }));
    } catch (error) {
      onError(Object.freeze({ status: signal.aborted ? 'stopped' : 'failed', code: safeOperationalErrorCode(error) }));
    }
    if (signal.aborted) break;
    try { await delay(intervalMs, undefined, { signal }); }
    catch (error) { if (error?.name !== 'AbortError') throw error; }
  }
  return Object.freeze({ status: 'stopped' });
}

function buildWorker({ workerKind, resources, settings, operations }) {
  const database = resources.database;
  const purge = operations[workerKind];
  switch (workerKind) {
    case 'idempotency-retention':
      return {
        run: ({ signal, onResult, onError }) => runIdempotencyRetention({
          database, batchSize: settings.batchSize ?? 500, intervalMs: settings.intervalMs ?? 60 * 60 * 1000,
          signal, onResult, onError, purge: purge ?? purgeExpiredIdempotencyRecords,
        }),
      };
    case 'rate-limit-retention':
      return createRateLimitRetentionWorker({ database, purge, batchSize: settings.batchSize, intervalMs: settings.intervalMs });
    case 'policy-job-retention':
      return createPolicyExtractionRetentionWorker({ database, purge, retentionMs: settings.retentionMs, intervalMs: settings.intervalMs });
    case 'oidc-login-transaction-retention':
      return createOidcLoginTransactionRetentionWorker({ database, purge, retentionMs: settings.retentionMs, intervalMs: settings.intervalMs });
    case 'claim-export-retention':
      return createClaimExportRetentionWorker({
        database, privateStorageAdapter: resources.privateStorageAdapter, purge,
        batchSize: settings.batchSize, intervalMs: settings.intervalMs,
      });
    case 'contact-challenge-expiry':
      return createContactChallengeExpiryWorker({
        database, expire: resources.expireContactChallenges,
        batchSize: settings.batchSize, intervalMs: settings.intervalMs,
      });
    case 'backup-restore-session-reconciliation':
      return {
        run: (options) => runBackupRestoreSessionReconcilerWorker({
          ledger: resources.sessionLedger, target: resources.target, targetLease: resources.targetLease, scope: resources.scope,
          batchSize: settings.batchSize ?? 100, intervalMs: settings.intervalMs ?? 60_000,
          ...options,
        }),
      };
    default: invalid();
  }
}

/** Build factories suitable for a statically declared registry; no environment value selects code. */
export function createProductionMaintenanceWorkerRegistry({ workerKind, compositionId = COMPOSITION_ID, openTenantResources, settings = {}, operations = {} } = {}) {
  if (!PRODUCTION_MAINTENANCE_WORKER_KINDS.includes(workerKind) || typeof openTenantResources !== 'function'
    || !/^[a-z][a-z0-9-]{1,62}[a-z0-9]$/.test(compositionId)
    || !settings || typeof settings !== 'object' || Array.isArray(settings)
    || (Object.getPrototypeOf(settings) !== Object.prototype && Object.getPrototypeOf(settings) !== null)
    || Object.keys(settings).some((key) => !settingKeys[workerKind].includes(key))
    || !operations || typeof operations !== 'object' || Array.isArray(operations)
    || (Object.getPrototypeOf(operations) !== Object.prototype && Object.getPrototypeOf(operations) !== null)
    || Object.keys(operations).some((key) => key !== workerKind || typeof operations[key] !== 'function')) invalid();
  const selectedSettings = Object.freeze({ ...settings });
  const selectedOperations = Object.freeze({ ...operations });
  const intervalMs = selectedSettings.intervalMs ?? 60 * 60 * 1000;
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 60_000 || intervalMs > 86_400_000) invalid();
  if (['idempotency-retention', 'rate-limit-retention'].includes(workerKind)
    && selectedSettings.batchSize !== undefined && (!Number.isInteger(selectedSettings.batchSize) || selectedSettings.batchSize < 1 || selectedSettings.batchSize > 5000)) invalid();
  if (['claim-export-retention', 'contact-challenge-expiry'].includes(workerKind)
    && selectedSettings.batchSize !== undefined && (!Number.isInteger(selectedSettings.batchSize) || selectedSettings.batchSize < 1
      || selectedSettings.batchSize > (workerKind === 'claim-export-retention' ? 500 : 250))) invalid();
  if (workerKind === 'backup-restore-session-reconciliation'
    && selectedSettings.batchSize !== undefined
    && (!Number.isInteger(selectedSettings.batchSize) || selectedSettings.batchSize < 1 || selectedSettings.batchSize > 500)) invalid();
  if (workerKind === 'policy-job-retention'
    && (!Number.isSafeInteger(selectedSettings.retentionMs) || selectedSettings.retentionMs < 24 * 60 * 60 * 1000)) invalid();
  if (workerKind === 'oidc-login-transaction-retention'
    && (!Number.isSafeInteger(selectedSettings.retentionMs) || selectedSettings.retentionMs < 10 * 60 * 1000)) invalid();
  const factory = async (context) => {
    let resources;
    try {
      resources = await openTenantResources(context);
      assertResourceScope(resources, context);
      const worker = buildWorker({ workerKind, resources, settings: selectedSettings, operations: selectedOperations });
      if (typeof worker.run !== 'function') invalid();
      return createProductionWorkerComposition({
        workerKind,
        run: ({ signal, onResult = () => {}, onError = () => {} }) => worker.run({ signal, onResult, onError }),
        close: resources.close,
      });
    } catch (error) {
      if (scopedResources.has(resources)) {
        try { await resources.close(); } catch {}
      }
      throw error;
    }
  };
  return createProductionWorkerRegistry({ workerKind, factories: { [compositionId]: factory } });
}

export const PRODUCTION_MAINTENANCE_COMPOSITION_ID = COMPOSITION_ID;
