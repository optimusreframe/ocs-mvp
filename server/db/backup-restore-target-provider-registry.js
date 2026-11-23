import { assertVerifiedTenantWorkerMatches } from '../tenant-deployment-manifest.js';
import { assertProductionBackupRestoreTargetProvider } from './backup-restore-target-provider.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const registries = new WeakMap();
const providers = new WeakSet();
const bindings = new WeakMap();

function invalid() {
  throw new Error('Backup restore target provider registry is invalid or unavailable.');
}

function validScope(scope) {
  return scope && typeof scope === 'object' && !Array.isArray(scope)
    && Object.keys(scope).sort().join(',') === 'agencyId,databaseResourceId,deploymentId'
    && UUID.test(scope.agencyId ?? '') && UUID.test(scope.deploymentId ?? '')
    && typeof scope.databaseResourceId === 'string'
    && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(scope.databaseResourceId);
}

/** Static, per-agency provider factories. An empty registry has no fallback. */
export function createBackupRestoreTargetProviderRegistry(agencyFactories = {}) {
  if (!agencyFactories || typeof agencyFactories !== 'object' || Array.isArray(agencyFactories)
    || (Object.getPrototypeOf(agencyFactories) !== Object.prototype && Object.getPrototypeOf(agencyFactories) !== null)) invalid();
  const entries = Object.entries(agencyFactories);
  if (entries.some(([agencyId, factory]) => !UUID.test(agencyId) || typeof factory !== 'function')) invalid();
  const normalizedAgencyIds = entries.map(([agencyId]) => agencyId.toLowerCase());
  if (new Set(normalizedAgencyIds).size !== normalizedAgencyIds.length) invalid();
  const registry = Object.freeze({ kind: 'ocs-backup-restore-target-provider-registry' });
  registries.set(registry, new Map(entries.map(([agencyId, factory], index) => [normalizedAgencyIds[index], factory])));
  return registry;
}

/** Resolve only from a branded active worker deployment and bind open() to its exact signed DB scope. */
export async function resolveBackupRestoreTargetProvider({ context, registry } = {}) {
  const factories = registry && registries.get(registry);
  if (!factories || !context || context.runtime !== 'production'
    || context.workerKind !== 'backup-restore-session-reconciliation') invalid();
  let tenantDeployment;
  try {
    tenantDeployment = assertVerifiedTenantWorkerMatches({
      verified: context.tenantDeployment,
      agencyId: context.agencyId,
      publicOrigin: context.tenantDeployment?.manifest?.publicOrigin,
      workerKind: context.workerKind,
      workerRuntimeId: context.workerRuntimeId,
      releaseId: context.releaseId,
    });
  } catch { invalid(); }
  const scope = Object.freeze({
    agencyId: tenantDeployment.manifest.agencyId,
    deploymentId: tenantDeployment.manifest.deploymentId,
    databaseResourceId: tenantDeployment.manifest.resourceBindings.database,
  });
  const factory = factories.get(scope.agencyId);
  if (!factory) invalid();
  let provider;
  try { provider = assertProductionBackupRestoreTargetProvider(await factory(scope), scope.agencyId); } catch { invalid(); }
  const boundProvider = Object.freeze({
    kind: 'ocs-backup-restore-target-provider',
    async open({ scope: requestedScope } = {}) {
      if (!validScope(requestedScope)
        || requestedScope.agencyId.toLowerCase() !== scope.agencyId
        || requestedScope.deploymentId.toLowerCase() !== scope.deploymentId
        || requestedScope.databaseResourceId !== scope.databaseResourceId) invalid();
      return provider.open({ scope });
    },
  });
  providers.add(boundProvider);
  bindings.set(boundProvider, scope);
  return boundProvider;
}

export function assertBackupRestoreTargetProviderRegistry(value) {
  if (!registries.has(value)) invalid();
  return value;
}

export function countBackupRestoreTargetProviderRegistrations(value) {
  const factories = registries.get(value);
  if (!factories) invalid();
  return factories.size;
}

/** Compare a trusted active-agency inventory with the static provider registry without returning tenant IDs. */
export function evaluateBackupRestoreTargetProviderCoverage({ activeAgencyIds, registry } = {}) {
  const factories = registries.get(registry);
  if (!factories) invalid();
  const registeredProviderCount = factories.size;
  if (!Array.isArray(activeAgencyIds)) {
    return Object.freeze({
      status: 'blocked', code: 'active_agency_inventory_unavailable',
      activeAgencyCount: null, registeredProviderCount,
      coveredAgencyCount: null, missingProviderCount: null, unexpectedProviderCount: null,
    });
  }
  if (activeAgencyIds.some((agencyId) => typeof agencyId !== 'string' || !UUID.test(agencyId))) {
    return Object.freeze({
      status: 'blocked', code: 'active_agency_inventory_invalid',
      activeAgencyCount: null, registeredProviderCount,
      coveredAgencyCount: null, missingProviderCount: null, unexpectedProviderCount: null,
    });
  }
  const activeIds = activeAgencyIds.map((agencyId) => agencyId.toLowerCase());
  if (new Set(activeIds).size !== activeIds.length) {
    return Object.freeze({
      status: 'blocked', code: 'active_agency_inventory_invalid',
      activeAgencyCount: null, registeredProviderCount,
      coveredAgencyCount: null, missingProviderCount: null, unexpectedProviderCount: null,
    });
  }
  const active = new Set(activeIds);
  let coveredAgencyCount = 0;
  let missingProviderCount = 0;
  for (const agencyId of active) {
    if (factories.has(agencyId)) coveredAgencyCount += 1;
    else missingProviderCount += 1;
  }
  let unexpectedProviderCount = 0;
  for (const agencyId of factories.keys()) if (!active.has(agencyId)) unexpectedProviderCount += 1;
  const ready = active.size > 0 && missingProviderCount === 0 && unexpectedProviderCount === 0;
  return Object.freeze({
    status: ready ? 'passed' : 'blocked',
    code: ready ? 'dedicated_provider_coverage_complete' : 'dedicated_provider_coverage_incomplete',
    activeAgencyCount: active.size, registeredProviderCount, coveredAgencyCount,
    missingProviderCount, unexpectedProviderCount,
  });
}

export function assertResolvedBackupRestoreTargetProvider(value, expectedScope) {
  const scope = bindings.get(value);
  if (!scope || !validScope(expectedScope)
    || expectedScope.agencyId.toLowerCase() !== scope.agencyId
    || expectedScope.deploymentId.toLowerCase() !== scope.deploymentId
    || expectedScope.databaseResourceId !== scope.databaseResourceId) invalid();
  return value;
}
