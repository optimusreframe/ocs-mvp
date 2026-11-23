import { randomUUID } from 'node:crypto';
import { assertTenantDeploymentControlPlaneRepository } from './tenant-deployment-repository.js';

const actions = Object.freeze({
  createDraft: 'tenant-deployment.create-draft',
  transition: 'tenant-deployment.transition',
  promote: 'tenant-deployment.promote',
  rollbackPromotion: 'tenant-deployment.rollback-promotion',
  readInventory: 'tenant-deployment.read-active-inventory',
  readWorkerLeaseCoverage: 'tenant-deployment.read-worker-lease-coverage',
  readManifests: 'tenant-deployment.read-manifests',
  readSigningKeyUsage: 'tenant-deployment.read-signing-key-usage',
  readResourceAttestationKeyUsage: 'tenant-deployment.read-resource-attestation-key-usage',
});
const actorIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:@+-]{0,127}$/;
const operationIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function unavailable() {
  throw new Error('Tenant deployment operation is unauthorized or unavailable.');
}

function forbidden() {
  const error = new Error('Platform authorization is required for this control-plane operation.');
  error.code = 'CONTROL_PLANE_FORBIDDEN';
  throw error;
}

function commandMetadata({ actorId, operationId, now, makeId }) {
  if (typeof actorId !== 'string' || !actorIdPattern.test(actorId)) unavailable();
  const id = operationId ?? makeId();
  const occurredAt = now();
  if (!operationIdPattern.test(id) || typeof occurredAt !== 'string'
    || !Number.isFinite(Date.parse(occurredAt)) || new Date(occurredAt).toISOString() !== occurredAt) unavailable();
  return { actorId, operationId: id.toLowerCase(), occurredAt };
}

/**
 * Internal application boundary for the separate tenant-deployment control plane.
 * `authorize` must resolve a current platform operator from trusted server context,
 * enforce the action policy (including any recent-auth requirement), and return its
 * authoritative actor ID. No actor ID, timestamp, or capability is accepted from a
 * request body. This factory deliberately does not register HTTP routes or choose an
 * identity provider.
 */
export function createTenantDeploymentOperations({ repository, authorize, now = () => new Date().toISOString(), makeId = randomUUID } = {}) {
  repository = assertTenantDeploymentControlPlaneRepository(repository);
  if (typeof authorize !== 'function' || typeof now !== 'function' || typeof makeId !== 'function') unavailable();

  async function authorized(action, context, invoke, operationId, mutation = true) {
    let operationStarted = false;
    let operationResult;
    const execute = async (decision) => {
      if (!decision || decision.status !== 'active' || typeof decision.actorId !== 'string'
        || !actorIdPattern.test(decision.actorId)) forbidden();
      const metadata = mutation ? commandMetadata({ actorId: decision.actorId, operationId, now, makeId }) : undefined;
      operationStarted = true;
      operationResult = await invoke(metadata);
      return operationResult;
    };
    try {
      await authorize({ action, context, execute });
    } catch (error) {
      if (operationStarted) throw error;
      forbidden();
    }
    if (!operationStarted) forbidden();
    return operationResult;
  }

  return Object.freeze({
    createDraft({ context, manifest, operationId } = {}) {
      return authorized(actions.createDraft, context, (metadata) => repository.createDraft({ manifest, ...metadata }), operationId);
    },
    transition({ context, deploymentId, nextStatus, expectedGeneration, resourceAttestation, operationId } = {}) {
      return authorized(actions.transition, context,
        (metadata) => repository.transition({ deploymentId, nextStatus, expectedGeneration, resourceAttestation, ...metadata }), operationId);
    },
    promote({ context, agencyId, deploymentId, expectedGeneration, priorDeploymentId, priorExpectedGeneration, resourceAttestation, operationId } = {}) {
      return authorized(actions.promote, context, (metadata) => repository.promote({
        agencyId, deploymentId, expectedGeneration, priorDeploymentId, priorExpectedGeneration,
        resourceAttestation, ...metadata,
      }), operationId);
    },
    rollbackPromotion({ context, agencyId, deploymentId, expectedGeneration, priorDeploymentId, priorExpectedGeneration, resourceAttestation, operationId } = {}) {
      return authorized(actions.rollbackPromotion, context, (metadata) => repository.rollbackPromotion({
        agencyId, deploymentId, expectedGeneration, priorDeploymentId, priorExpectedGeneration,
        resourceAttestation, ...metadata,
      }), operationId);
    },
    readActiveDeploymentInventory({ context, ...options } = {}) {
      return authorized(actions.readInventory, context, () => repository.readActiveDeploymentInventory(options), undefined, false);
    },
    readWorkerLeaseCoverage({ context } = {}) {
      return authorized(actions.readWorkerLeaseCoverage, context, async () => {
        const coverage = (await repository.readActiveDeploymentInventory({ includeWorkerLeaseCoverage: true }))?.workerLeaseCoverage;
        if (!coverage || !['passed', 'blocked'].includes(coverage.status)
          || !['all_expected_workers_have_current_leases', 'worker_lease_inventory_incomplete_or_divergent'].includes(coverage.code)
          || !['expectedWorkerCount', 'matchedWorkerCount', 'missingWorkerCount', 'mismatchedWorkerCount',
            'inactiveLeaseCount', 'expiredLeaseCount', 'deploymentMismatchCount', 'leaseDurationMismatchCount', 'unexpectedActiveLeaseCount']
            .every((key) => Number.isSafeInteger(coverage[key]) && coverage[key] >= 0)
          || coverage.matchedWorkerCount + coverage.missingWorkerCount + coverage.mismatchedWorkerCount !== coverage.expectedWorkerCount
          || coverage.mismatchedWorkerCount !== coverage.inactiveLeaseCount + coverage.expiredLeaseCount
            + coverage.deploymentMismatchCount + coverage.leaseDurationMismatchCount
          || (coverage.status === 'passed' && (coverage.code !== 'all_expected_workers_have_current_leases'
            || coverage.matchedWorkerCount !== coverage.expectedWorkerCount || coverage.missingWorkerCount !== 0
            || coverage.mismatchedWorkerCount !== 0 || coverage.unexpectedActiveLeaseCount !== 0))
          || (coverage.status === 'blocked' && coverage.code !== 'worker_lease_inventory_incomplete_or_divergent')) {
          throw new Error('Worker lease coverage is unavailable or invalid.');
        }
        return Object.freeze({
          status: coverage.status,
          code: coverage.code,
          expectedWorkerCount: coverage.expectedWorkerCount,
          matchedWorkerCount: coverage.matchedWorkerCount,
          missingWorkerCount: coverage.missingWorkerCount,
          mismatchedWorkerCount: coverage.mismatchedWorkerCount,
          inactiveLeaseCount: coverage.inactiveLeaseCount,
          expiredLeaseCount: coverage.expiredLeaseCount,
          deploymentMismatchCount: coverage.deploymentMismatchCount,
          leaseDurationMismatchCount: coverage.leaseDurationMismatchCount,
          unexpectedActiveLeaseCount: coverage.unexpectedActiveLeaseCount,
        });
      }, undefined, false);
    },
    readTenantDeploymentInventory({ context } = {}) {
      return authorized(actions.readManifests, context, () => repository.readTenantDeploymentInventory(), undefined, false);
    },
    readSigningKeyUsage({ context } = {}) {
      return authorized(actions.readSigningKeyUsage, context, () => repository.readSigningKeyUsage(), undefined, false);
    },
    readResourceAttestationKeyUsage({ context } = {}) {
      return authorized(actions.readResourceAttestationKeyUsage, context, () => repository.readResourceAttestationKeyUsage(), undefined, false);
    },
  });
}

export const tenantDeploymentOperationActions = actions;
