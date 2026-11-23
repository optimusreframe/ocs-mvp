import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import pg from 'pg';
import { buildApp } from '../../app.js';
import { assertProductionAgencyBinding } from '../../db/production-agency-binding.js';
import { createTenantRuntimeLeaseProvider } from '../../control-plane/runtime-lease-provider.js';
import { createTenantDeploymentControlPlaneRepository } from '../../control-plane/tenant-deployment-repository.js';
import { verifyTenantDeploymentManifestEnvelope } from '../../tenant-deployment-manifest.js';
import { listenWithProductionShutdownHandlers } from '../../production-shutdown.js';

process.env.OCS_RUNTIME = 'local-development';
const config = JSON.parse(process.env.OCS_TENANT_LEASE_API_CONFIG ?? 'null');
if (!config || typeof process.send !== 'function') throw new Error('Leased tenant API smoke process requires local synthetic configuration.');

const { Pool } = pg;
const decodeKey = (encoded, type) => createPublicKey({ key: Buffer.from(encoded, 'base64url'), format: 'der', type });
const controlPlanePool = new Pool({ connectionString: config.controlPlaneUrl, max: 2, connectionTimeoutMillis: 500, application_name: `ocs-control-plane-api-${config.label}` });
const tenantPool = new Pool({ connectionString: config.databaseUrl, max: 4, connectionTimeoutMillis: 500, application_name: `ocs-dedicated-api-${config.label}` });
const privateKey = createPrivateKey({ key: Buffer.from(config.signingPrivateKey, 'base64url'), format: 'der', type: 'pkcs8' });
const trustedPublicKeys = new Map(config.signingPublicKeys.map(([id, key]) => [id, decodeKey(key, 'spki')]));
const trustedResourceAttestationKeys = new Map([[config.agencyId, new Map(config.attestationPublicKeys.map(([id, key]) => [id, decodeKey(key, 'spki')]))]]);
const trustedResourceAttestationRecoveryKeys = config.recoveryPublicKeys.length
  ? new Map([[config.agencyId, new Map(config.recoveryPublicKeys.map(([id, key]) => [id, decodeKey(key, 'spki')]))]])
  : new Map();
const repository = createTenantDeploymentControlPlaneRepository({
  pool: controlPlanePool,
  trustedPublicKeys,
  trustedResourceAttestationKeys,
  trustedResourceAttestationRecoveryKeys,
  resourceAttestationPolicy: { maxAgeMs: 60_000, now: () => Date.parse(config.occurredAt) },
  runtimeLeasePolicy: { maxLeaseDurationMs: 5_000 },
  activeSigningKeyId: config.activeSigningKeyId,
  signManifestBytes: async (payload) => ({ signature: sign(null, payload, privateKey), keyId: config.activeSigningKeyId }),
});
const runtimeLeaseProvider = createTenantRuntimeLeaseProvider({ repository, maxLeaseDurationMs: 5_000 });
let app;
let currentLease;
let closed = false;
const reportCloseStage = (step) => process.send?.({ type: 'close-stage', label: config.label, step });

const close = async () => {
  if (closed) return;
  closed = true;
  try {
    reportCloseStage('app-close-start');
    await app?.close();
    reportCloseStage('app-close-complete');
  }
  finally {
    try {
      if (currentLease) {
        reportCloseStage('lease-release-start');
        await runtimeLeaseProvider.release(currentLease);
      }
    } catch {}
    reportCloseStage('lease-release-complete');
    reportCloseStage('pool-close-start');
    await Promise.all([tenantPool.end().catch(() => {}), controlPlanePool.end().catch(() => {})]);
    reportCloseStage('pool-close-complete');
    if (process.send) process.send({ type: 'closed', label: config.label }, () => process.disconnect());
  }
};

try {
  const activeKey = await controlPlanePool.query('SELECT active_key_id FROM ocs_control.signing_key_state WHERE singleton=true');
  if (activeKey.rows[0]?.active_key_id !== config.activeSigningKeyId) throw new Error('Synthetic active key is not current.');
  const deploymentEnvelope = await repository.readDeployment({ agencyId: config.agencyId, runtimeId: config.runtimeId });
  const deployment = verifyTenantDeploymentManifestEnvelope({ ...deploymentEnvelope, trustedPublicKeys });
  if (deployment.manifest.deploymentId !== config.deploymentId
    || deployment.manifest.generation !== config.deploymentGeneration
    || deployment.manifest.resourceBindings.database !== config.databaseResourceId) {
    throw new Error('Signed agency deployment does not match the dedicated tenant resource.');
  }
  await assertProductionAgencyBinding({ database: tenantPool, agencyId: config.agencyId, databaseResourceId: config.databaseResourceId });
  currentLease = await runtimeLeaseProvider.acquire({
    agencyId: config.agencyId,
    deploymentId: config.deploymentId,
    workerKind: 'agency-api',
    workerRuntimeId: config.runtimeId,
    deploymentGeneration: config.deploymentGeneration,
    leaseDurationMs: 5_000,
  });
  app = await buildApp({
    pool: tenantPool,
    resolveActor: () => Object.freeze({ id: config.actorId, agencyId: config.agencyId, membershipId: config.membershipId, role: config.role }),
    documentRoot: config.documentRoot,
    globalRateLimitMax: 1000,
  });
  process.on('message', (message) => {
    if (message?.type === 'stop') process.kill(process.pid, 'SIGTERM');
  });
  const started = await listenWithProductionShutdownHandlers({
    app,
    host: '127.0.0.1',
    port: 0,
    close,
    runtimeLease: currentLease,
    runtimeLeaseProvider,
    heartbeatIntervalMs: 100,
    initialRemainingLeaseMs: currentLease.leaseDurationMs,
    onLeaseRenewed(nextLease) {
      currentLease = nextLease;
      process.send?.({ type: 'lease-renewed', label: config.label, lease: nextLease });
    },
    onLeaseLost() { process.send?.({ type: 'lease-lost', label: config.label }); },
    onListening() {
      const address = app.server.address();
      process.send({ type: 'ready', label: config.label, pid: process.pid, address: `http://127.0.0.1:${address.port}`, lease: currentLease });
    },
    onError() { process.send?.({ type: 'error', label: config.label, message: 'shutdown failed' }); },
  });
  if (!started && !closed) await close();
} catch (error) {
  process.send?.({ type: 'error', label: config.label, message: error?.message ?? 'startup failed' });
  await close().catch(() => {});
  process.exitCode = 1;
}
