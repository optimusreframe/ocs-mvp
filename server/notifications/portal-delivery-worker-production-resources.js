import { assertProductionAgencyBinding } from '../db/production-agency-binding.js';
import { assertVerifiedTenantWorkerMatches } from '../tenant-deployment-manifest.js';
import { createPortalDeliveryWorkerRepository } from './portal-delivery-worker-repository.js';

const resourcesSet = new WeakSet();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function invalid() {
  throw new Error('Production Portal delivery worker resources are invalid or unavailable.');
}

/** Bind a dedicated worker pool to its signed tenant DB and active worker identity. */
export async function createProductionPortalDeliveryWorkerResources({
  context, database, databaseResourceId, close,
} = {}) {
  if (typeof close !== 'function') invalid();
  let closePromise;
  let closed = false;
  let closeStarted = false;
  const inFlight = new Set();
  const closeResources = async () => {
    if (closed) return;
    if (closePromise) return closePromise;
    closeStarted = true;
    closePromise = Promise.resolve().then(async () => {
      // Stop admitting work first, then let checked-out transactions settle
      // before ending the pool. The production lease supervisor bounds this
      // wait and will retain the lease if shutdown cannot complete in time.
      while (inFlight.size) await Promise.allSettled([...inFlight]);
      await close();
      closed = true;
    }).catch((error) => {
      closePromise = undefined;
      throw error;
    });
    return closePromise;
  };

  try {
    if (!context || context.runtime !== 'production' || context.workerKind !== 'portal-delivery'
      || !UUID.test(context.agencyId ?? '') || !UUID.test(context.workerRuntimeId ?? '')
      || !database || typeof database.connect !== 'function' || typeof database.end !== 'function') invalid();
    const tenantDeployment = context.tenantDeployment;
    assertVerifiedTenantWorkerMatches({
      verified: tenantDeployment, agencyId: context.agencyId,
      publicOrigin: tenantDeployment?.manifest?.publicOrigin,
      workerKind: context.workerKind, workerRuntimeId: context.workerRuntimeId, releaseId: context.releaseId,
    });
    const expectedDatabaseResourceId = tenantDeployment.manifest.resourceBindings.database;
    if (databaseResourceId !== expectedDatabaseResourceId) invalid();
    await assertProductionAgencyBinding({
      database, agencyId: context.agencyId, databaseResourceId: expectedDatabaseResourceId,
      databaseRole: 'ocs_portal_delivery_worker',
    });
    const repository = createPortalDeliveryWorkerRepository({ pool: database });
    if (await repository.verifyIdentity({ agencyId: context.agencyId }) !== true) invalid();

    let resources;
    const assertOpen = () => {
      if (!resourcesSet.has(resources) || closeStarted
        || resources.agencyId !== context.agencyId
        || resources.workerRuntimeId !== context.workerRuntimeId
        || resources.deploymentId !== tenantDeployment.manifest.deploymentId
        || resources.databaseResourceId !== expectedDatabaseResourceId) invalid();
    };
    const track = (operation) => (...args) => {
      assertOpen();
      const pending = Promise.resolve().then(() => operation(...args));
      inFlight.add(pending);
      pending.then(() => inFlight.delete(pending), () => inFlight.delete(pending));
      return pending;
    };
    resources = Object.freeze({
      kind: 'ocs-production-portal-delivery-worker-resources',
      agencyId: context.agencyId,
      workerRuntimeId: context.workerRuntimeId,
      deploymentId: tenantDeployment.manifest.deploymentId,
      databaseResourceId: expectedDatabaseResourceId,
      repository: Object.freeze(Object.fromEntries(Object.entries(repository).map(([name, operation]) => [name, track(operation)]))),
      assertOpen,
      close: closeResources,
    });
    resourcesSet.add(resources);
    return resources;
  } catch {
    try { await closeResources(); } catch {}
    invalid();
  }
}

export function assertProductionPortalDeliveryWorkerResources(resources, context) {
  if (!resourcesSet.has(resources) || resources.kind !== 'ocs-production-portal-delivery-worker-resources'
    || !context || context.runtime !== 'production' || context.workerKind !== 'portal-delivery'
    || resources.agencyId !== context.agencyId || resources.workerRuntimeId !== context.workerRuntimeId
    || resources.deploymentId !== context.tenantDeployment?.manifest?.deploymentId
    || resources.databaseResourceId !== context.tenantDeployment?.manifest?.resourceBindings?.database) invalid();
  try {
    assertVerifiedTenantWorkerMatches({
      verified: context.tenantDeployment, agencyId: context.agencyId,
      publicOrigin: context.tenantDeployment.manifest.publicOrigin,
      workerKind: context.workerKind, workerRuntimeId: context.workerRuntimeId, releaseId: context.releaseId,
    });
  } catch { invalid(); }
  resources.assertOpen();
  return resources;
}
