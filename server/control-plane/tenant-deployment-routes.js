import Fastify from 'fastify';
import { parseTenantDeploymentManifest } from '../tenant-deployment-manifest.js';

const uuid = { type: 'string', format: 'uuid' };
const operationId = { type: 'string', format: 'uuid' };
const object = (properties, required = []) => ({
  type: 'object', additionalProperties: false, properties, required,
});
const attestationSchema = object({
  payload: { type: 'string', minLength: 4, maxLength: 21_848, pattern: '^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$' },
  signature: { type: 'string', minLength: 88, maxLength: 88, pattern: '^[A-Za-z0-9+/]{86}==$' },
  keyId: { type: 'string', minLength: 1, maxLength: 64, pattern: '^[A-Za-z0-9][A-Za-z0-9._-]*$' },
}, ['payload', 'signature', 'keyId']);
const operationProperty = { operationId };
const transitionBody = object({
  nextStatus: { type: 'string', enum: ['draft', 'provisioning', 'provisioned', 'failed', 'active', 'draining', 'suspended', 'decommissioned'] },
  expectedGeneration: { type: 'integer', minimum: 1 },
  operationId,
  resourceAttestation: attestationSchema,
}, ['nextStatus', 'expectedGeneration']);
const workerLeaseCoverageSchema = object({
  status: { type: 'string', enum: ['passed', 'blocked'] },
  code: { type: 'string', enum: ['all_expected_workers_have_current_leases', 'worker_lease_inventory_incomplete_or_divergent'] },
  expectedWorkerCount: { type: 'integer', minimum: 0 },
  matchedWorkerCount: { type: 'integer', minimum: 0 },
  missingWorkerCount: { type: 'integer', minimum: 0 },
  mismatchedWorkerCount: { type: 'integer', minimum: 0 },
  inactiveLeaseCount: { type: 'integer', minimum: 0 },
  expiredLeaseCount: { type: 'integer', minimum: 0 },
  deploymentMismatchCount: { type: 'integer', minimum: 0 },
  leaseDurationMismatchCount: { type: 'integer', minimum: 0 },
  unexpectedActiveLeaseCount: { type: 'integer', minimum: 0 },
}, ['status', 'code', 'expectedWorkerCount', 'matchedWorkerCount', 'missingWorkerCount', 'mismatchedWorkerCount',
  'inactiveLeaseCount', 'expiredLeaseCount', 'deploymentMismatchCount', 'leaseDurationMismatchCount', 'unexpectedActiveLeaseCount']);
const promotionBody = object({
  expectedGeneration: { type: 'integer', minimum: 1 },
  priorDeploymentId: uuid,
  priorExpectedGeneration: { type: 'integer', minimum: 1 },
  resourceAttestation: attestationSchema,
  operationId,
}, ['expectedGeneration', 'priorDeploymentId', 'priorExpectedGeneration', 'resourceAttestation']);
const idParams = object({ deploymentId: uuid }, ['deploymentId']);
const promotionParams = object({ agencyId: uuid, deploymentId: uuid }, ['agencyId', 'deploymentId']);

function problem(reply, request, status, title) {
  return reply.type('application/problem+json').code(status).send({
    type: 'about:blank', title, status, instance: request.url,
  });
}

function safeFailure(request, reply, error) {
  if (error?.code === 'CONTROL_PLANE_FORBIDDEN') return problem(reply, request, 403, 'Forbidden');
  if (error?.code === 'CONTROL_PLANE_STALE_GENERATION') return problem(reply, request, 412, 'Deployment changed; refresh and retry');
  if (error?.code === 'CONTROL_PLANE_CONFLICT') return problem(reply, request, 409, 'Deployment transition conflicts with current state');
  return problem(reply, request, 503, 'Control plane unavailable');
}

function binaryAttestation(value) {
  if (!value) return undefined;
  const payload = Buffer.from(value.payload, 'base64');
  const signature = Buffer.from(value.signature, 'base64');
  if (payload.length < 2 || payload.length > 16_384 || payload.toString('base64') !== value.payload
    || signature.length !== 64 || signature.toString('base64') !== value.signature) {
    const error = new Error('Invalid resource attestation encoding.');
    error.code = 'INVALID_CONTROL_PLANE_INPUT';
    throw error;
  }
  return { payload, signature, keyId: value.keyId };
}

async function contextFor(request, resolveContext) {
  return resolveContext(request);
}

async function registerTenantDeploymentRoutes(app, { operations, resolveContext }) {

  app.route({
    method: 'GET', url: '/v1/platform/tenant-deployments',
    handler: async (request, reply) => {
      try { return await operations.readTenantDeploymentInventory({ context: await contextFor(request, resolveContext) }); }
      catch (error) { return safeFailure(request, reply, error); }
    },
  });
  app.route({
    method: 'GET', url: '/v1/platform/tenant-deployments/worker-lease-coverage',
    schema: { response: { 200: workerLeaseCoverageSchema } },
    handler: async (request, reply) => {
      try {
        const coverage = await operations.readWorkerLeaseCoverage({ context: await contextFor(request, resolveContext) });
        reply.header('cache-control', 'private, no-store');
        return reply.send(coverage);
      } catch (error) { return safeFailure(request, reply, error); }
    },
  });
  app.route({
    method: 'GET', url: '/v1/platform/tenant-deployments/active',
    handler: async (request, reply) => {
      try { return await operations.readActiveDeploymentInventory({ context: await contextFor(request, resolveContext) }); }
      catch (error) { return safeFailure(request, reply, error); }
    },
  });
  app.route({
    method: 'GET', url: '/v1/platform/tenant-deployments/signing-key-usage',
    handler: async (request, reply) => {
      try { return await operations.readSigningKeyUsage({ context: await contextFor(request, resolveContext) }); }
      catch (error) { return safeFailure(request, reply, error); }
    },
  });
  app.route({
    method: 'GET', url: '/v1/platform/tenant-deployments/resource-attestation-key-usage',
    handler: async (request, reply) => {
      try { return await operations.readResourceAttestationKeyUsage({ context: await contextFor(request, resolveContext) }); }
      catch (error) { return safeFailure(request, reply, error); }
    },
  });
  app.route({
    method: 'POST', url: '/v1/platform/tenant-deployments', bodyLimit: 65_536,
    schema: { body: object({ manifest: { type: 'object' }, ...operationProperty }, ['manifest']) },
    handler: async (request, reply) => {
      let manifest;
      try {
        manifest = parseTenantDeploymentManifest(request.body.manifest);
        if (manifest.status !== 'draft' || manifest.generation !== 1) throw new Error('Invalid draft manifest.');
      } catch { return problem(reply, request, 400, 'Invalid deployment draft'); }
      try {
        const result = await operations.createDraft({
          context: await contextFor(request, resolveContext), manifest, operationId: request.body.operationId,
        });
        return reply.code(result.replayed ? 200 : 201).send(result);
      } catch (error) { return safeFailure(request, reply, error); }
    },
  });
  app.route({
    method: 'POST', url: '/v1/platform/tenant-deployments/:deploymentId/transition', bodyLimit: 32_768,
    schema: { params: idParams, body: transitionBody },
    handler: async (request, reply) => {
      const { nextStatus } = request.body;
      if ((nextStatus === 'provisioned' && !request.body.resourceAttestation)
        || (!['provisioned', 'active'].includes(nextStatus) && request.body.resourceAttestation)) {
        return problem(reply, request, 400, 'Resource attestation does not match the requested transition');
      }
      let resourceAttestation;
      try { resourceAttestation = binaryAttestation(request.body.resourceAttestation); }
      catch { return problem(reply, request, 400, 'Invalid resource attestation'); }
      try {
        const result = await operations.transition({
          context: await contextFor(request, resolveContext), deploymentId: request.params.deploymentId,
          nextStatus: request.body.nextStatus, expectedGeneration: request.body.expectedGeneration,
          resourceAttestation, operationId: request.body.operationId,
        });
        return reply.send(result);
      } catch (error) { return safeFailure(request, reply, error); }
    },
  });
  for (const action of ['promote', 'rollbackPromotion']) {
    const suffix = action === 'promote' ? 'promote' : 'rollback';
    app.route({
      method: 'POST', url: `/v1/platform/agencies/:agencyId/tenant-deployments/:deploymentId/${suffix}`, bodyLimit: 32_768,
      schema: { params: promotionParams, body: promotionBody },
      handler: async (request, reply) => {
        let resourceAttestation;
        try { resourceAttestation = binaryAttestation(request.body.resourceAttestation); }
        catch { return problem(reply, request, 400, 'Invalid resource attestation'); }
        try {
          const result = await operations[action]({
            context: await contextFor(request, resolveContext), agencyId: request.params.agencyId,
            deploymentId: request.params.deploymentId, expectedGeneration: request.body.expectedGeneration,
            priorDeploymentId: request.body.priorDeploymentId,
            priorExpectedGeneration: request.body.priorExpectedGeneration,
            resourceAttestation, operationId: request.body.operationId,
          });
          return reply.send(result);
        } catch (error) { return safeFailure(request, reply, error); }
      },
    });
  }
}

/** Construct a standalone control-plane Fastify app. It is not mounted or started by the agency server. */
export async function createTenantDeploymentControlPlaneApp({ operations, resolveContext, logger = false } = {}) {
  if (!operations || typeof resolveContext !== 'function') {
    throw new TypeError('Dedicated control-plane routes require operations and a trusted context resolver.');
  }
  const app = Fastify({ logger, bodyLimit: 65_536 });
  try {
    await registerTenantDeploymentRoutes(app, { operations, resolveContext });
    await app.ready();
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}
