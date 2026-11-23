import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import Fastify from 'fastify';
import pg from 'pg';
import { createTenantRuntimeLeaseProvider } from './runtime-lease-provider.js';
import { createTenantDeploymentControlPlaneRepository } from './tenant-deployment-repository.js';
import { listenWithProductionShutdownHandlers } from '../production-shutdown.js';

const config = JSON.parse(process.env.OCS_SYNTHETIC_API_PROCESS_CONFIG ?? 'null');
if (!config || typeof process.send !== 'function') throw new Error('Synthetic API process requires a local test configuration.');

const { Pool } = pg;
const pool = new Pool({ connectionString: config.connectionString, max: 2, connectionTimeoutMillis: 500 });
const privateKey = createPrivateKey({ key: Buffer.from(config.signingPrivateKey, 'base64url'), format: 'der', type: 'pkcs8' });
const trustedPublicKeys = new Map(config.signingPublicKeys.map(([id, key]) => [
  id, createPublicKey({ key: Buffer.from(key, 'base64url'), format: 'der', type: 'spki' }),
]));
const trustedResourceAttestationKeys = new Map([[config.agencyId, new Map(config.attestationPublicKeys.map(([id, key]) => [
  id, createPublicKey({ key: Buffer.from(key, 'base64url'), format: 'der', type: 'spki' }),
]))]]);
const trustedResourceAttestationRecoveryKeys = new Map([[config.agencyId, new Map(config.recoveryPublicKeys.map(([id, key]) => [
  id, createPublicKey({ key: Buffer.from(key, 'base64url'), format: 'der', type: 'spki' }),
]))]]);
const repository = createTenantDeploymentControlPlaneRepository({
  pool,
  trustedPublicKeys,
  trustedResourceAttestationKeys,
  trustedResourceAttestationRecoveryKeys,
  resourceAttestationPolicy: { maxAgeMs: 60_000, now: () => Date.parse(config.occurredAt) },
  runtimeLeasePolicy: { maxLeaseDurationMs: 5_000 },
  activeSigningKeyId: config.activeSigningKeyId,
  signManifestBytes: async (payload) => ({ signature: sign(null, payload, privateKey), keyId: config.activeSigningKeyId }),
});
const runtimeLeaseProvider = createTenantRuntimeLeaseProvider({ repository, maxLeaseDurationMs: 5_000 });
const observedSigningKey = await pool.query('SELECT active_key_id FROM ocs_control.signing_key_state WHERE singleton=true');
if (observedSigningKey.rows[0]?.active_key_id !== config.activeSigningKeyId) {
  throw new Error('Synthetic API process active signing-key selection does not match disposable PostgreSQL.');
}
let currentLease;
let closing = false;
let closePromise;

const lease = await runtimeLeaseProvider.acquire({
  agencyId: config.agencyId,
  deploymentId: config.deploymentId,
  workerKind: 'agency-api',
  workerRuntimeId: config.runtimeId,
  deploymentGeneration: config.deploymentGeneration,
  leaseDurationMs: 5_000,
});
currentLease = lease;

const app = Fastify({ logger: false });
app.get('/synthetic-runtime', async () => ({ available: true, pid: process.pid }));
const close = () => {
  if (closing) return closePromise;
  closing = true;
  closePromise = (async () => {
    try { await app.close(); }
    finally {
      try { await runtimeLeaseProvider.release(currentLease); } catch {}
      await pool.end().catch(() => {});
      process.send?.({ type: 'closed', lease: currentLease }, () => process.disconnect());
    }
  })();
  return closePromise;
};

await listenWithProductionShutdownHandlers({
  app,
  host: '127.0.0.1',
  port: 0,
  close,
  runtimeLease: lease,
  runtimeLeaseProvider,
  heartbeatIntervalMs: 100,
  initialRemainingLeaseMs: lease.leaseDurationMs,
  onLeaseRenewed(nextLease) {
    currentLease = nextLease;
    process.send?.({ type: 'lease-renewed', lease: nextLease });
  },
  onLeaseLost() { process.send?.({ type: 'lease-lost' }); },
  onListening() {
    const address = app.server.address();
    process.send({ type: 'ready', pid: process.pid, host: address.address, port: address.port, lease });
  },
});
