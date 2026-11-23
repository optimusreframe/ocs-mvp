import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto';
import test from 'node:test';
import {
  createTenantDeploymentControlPlaneRepository,
  createTenantResourceAttestationKeyIncidentChallenge,
  createTenantResourceAttestationKeyRecoveryChallenge,
  createTenantResourceAttestationKeyRotationChallenge,
  createTenantSigningKeyRotationChallenge,
  initializeTenantControlPlaneSigningKeyState,
  initializeTenantResourceAttestationKeyState,
} from './tenant-deployment-repository.js';
import { createTenantResourceReadinessChallenge, verifyTenantDeploymentManifestEnvelope } from '../tenant-deployment-manifest.js';
import { createBackupRestoreTargetLeaseChallenge } from '../db/backup-restore-target-attestation.js';
import { createBackupRestoreTargetProviderRegistry } from '../db/backup-restore-target-provider-registry.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const stamp = '2026-11-04T15:00:00.000Z';
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const trustedPublicKeys = new Map([['test-key', publicKey]]);
const { privateKey: attestationPrivateKey, publicKey: attestationPublicKey } = generateKeyPairSync('ed25519');
const { privateKey: nextAttestationPrivateKey, publicKey: nextAttestationPublicKey } = generateKeyPairSync('ed25519');
const { privateKey: recoveredAttestationPrivateKey, publicKey: recoveredAttestationPublicKey } = generateKeyPairSync('ed25519');
const { privateKey: recoveryPrivateKey, publicKey: recoveryPublicKey } = generateKeyPairSync('ed25519');
const trustedResourceAttestationKeys = new Map([[agencyId, new Map([
  ['synthetic-provisioner', attestationPublicKey], ['synthetic-provisioner-v2', nextAttestationPublicKey],
  ['synthetic-provisioner-v3', recoveredAttestationPublicKey],
])]]);
const trustedResourceAttestationRecoveryKeys = new Map([[agencyId, new Map([['synthetic-recovery', recoveryPublicKey]])]]);
const signer = async (payload) => ({ signature: sign(null, payload, privateKey), keyId: 'test-key' });

function resourceAttestation(manifestInput, checkedAt = stamp, keyId = 'synthetic-provisioner', privateKeyForAttestation = attestationPrivateKey) {
  const payload = createTenantResourceReadinessChallenge({
    manifest: manifestInput, evidenceId: randomUUID(), providerId: 'synthetic-provider', checkedAt,
  });
  return { payload, signature: sign(null, payload, privateKeyForAttestation), keyId };
}

function manifest(overrides = {}) {
  return {
    schemaVersion: 1,
    deploymentId: randomUUID(), agencyId, generation: 1, status: 'draft', runtimeId: randomUUID(),
    publicOrigin: 'https://agency.example.invalid', releaseId: 'ocs-test.1',
    resourceBindings: {
      database: `db:${randomUUID()}`, objectStorage: `objects:${randomUUID()}`,
      encryptionKeys: `keys:${randomUUID()}`, workerQueue: `queue:${randomUUID()}`, backups: `backup:${randomUUID()}`,
    },
    workerRuntimeIds: Object.fromEntries(['documentScanner', 'policyExtraction', 'claimExport', 'portalDelivery', 'automationSchedule', 'backup', 'idempotencyRetention', 'rateLimitRetention', 'policyJobRetention', 'oidcLoginTransactionRetention', 'claimExportRetention', 'contactChallengeExpiry'].map((kind) => [kind, randomUUID()])),
    ...overrides,
  };
}

function seedSignedDeployment(pool, input) {
  const payload = Buffer.from(JSON.stringify(input));
  const deployment = {
    deployment_id: input.deploymentId, agency_id: input.agencyId, generation: input.generation,
    status: input.status, runtime_id: input.runtimeId, public_origin: input.publicOrigin,
    release_id: input.releaseId, manifest_payload: payload,
    manifest_signature: sign(null, payload, privateKey), manifest_key_id: 'test-key',
    manifest_sha256: createHash('sha256').update(payload).digest(),
  };
  pool.store.deployments.push(deployment);
  for (const [kind, resourceId] of Object.entries(input.resourceBindings)) {
    pool.store.resources.push({ deployment_id: input.deploymentId, agency_id: input.agencyId, resource_kind: kind, resource_id: resourceId });
  }
  for (const [kind, runtimeId] of Object.entries(input.workerRuntimeIds)) {
    pool.store.workers.push({ deployment_id: input.deploymentId, worker_kind: kind, runtime_id: runtimeId });
  }
  return deployment;
}

function cloneStore(store) {
  const clone = (value) => {
    if (Buffer.isBuffer(value)) return Buffer.from(value);
    if (value instanceof Map) return new Map([...value].map(([key, item]) => [key, clone(item)]));
    if (Array.isArray(value)) return value.map(clone);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
    return value;
  };
  return clone(store);
}

function signingKeyUsageRows(store) {
  const counts = new Map();
  const add = (keyId, field) => {
    const row = counts.get(keyId) ?? { key_id: keyId, manifests: 0, operations: 0, lifecycle_events: 0 };
    row[field] += 1;
    counts.set(keyId, row);
  };
  for (const item of store.deployments) add(item.manifest_key_id, 'manifests');
  for (const item of store.operations) add(item.result_key_id, 'operations');
  for (const item of store.signingKeyEvents) {
    if (item.prior_key_id) add(item.prior_key_id, 'lifecycle_events');
    add(item.next_key_id, 'lifecycle_events');
  }
  return [...counts.values()].sort((a, b) => a.key_id.localeCompare(b.key_id));
}

function resourceAttestationKeyUsageRows(store) {
  const counts = new Map();
  const add = (agencyId, keyId, field) => {
    const key = `${agencyId}:${keyId}`;
    const row = counts.get(key) ?? { agency_id: agencyId, key_id: keyId, lifecycle_events: 0, readiness_events: 0 };
    row[field] += 1;
    counts.set(key, row);
  };
  for (const event of store.resourceAttestationKeyEvents) {
    if (event.prior_key_id) add(event.agency_id, event.prior_key_id, 'lifecycle_events');
    add(event.agency_id, event.next_key_id, 'lifecycle_events');
  }
  for (const event of store.events) {
    const payload = typeof event.event_payload === 'string' ? JSON.parse(event.event_payload) : event.event_payload;
    if (payload?.resourceAttestation?.keyId) add(event.agency_id, payload.resourceAttestation.keyId, 'readiness_events');
  }
  return [...counts.values()].sort((a, b) => `${a.agency_id}:${a.key_id}`.localeCompare(`${b.agency_id}:${b.key_id}`));
}

class MemoryPool {
  store = {
    deployments: [], owners: new Map(), resources: [], workers: [], events: [], operations: [],
    signingKeyState: { active_key_id: 'test-key', generation: 1 }, signingKeyEvents: [],
    resourceAttestationKeyStates: new Map([[agencyId, { agency_id: agencyId, active_key_id: 'synthetic-provisioner', generation: 1 }]]),
    resourceAttestationKeyEvents: [],
    resourceAttestationKeyIncidents: [],
    runtimeLeaseEvents: [],
  };
  queryLog = [];
  failBeforeCommit = false;

  async connect() {
    const pool = this;
    let snapshot;
    return {
      async query(sql, values = []) {
        const q = sql.replace(/\s+/g, ' ').trim();
        pool.queryLog.push(q);
        if (q === 'BEGIN') { snapshot = cloneStore(pool.store); return { rows: [], rowCount: null }; }
        if (q.startsWith('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')) return { rows: [], rowCount: null };
        if (q === 'COMMIT') {
          if (pool.failBeforeCommit) { pool.failBeforeCommit = false; throw new Error('simulated commit failure'); }
          return { rows: [], rowCount: null };
        }
        if (q === 'ROLLBACK') { pool.store = snapshot; return { rows: [], rowCount: null }; }
        if (q.includes('FROM ocs_control.tenant_runtime_lease_events') && q.includes('agency_id=ANY($1::uuid[])')) {
          const agencyIds = new Set(values[0] ?? []);
          const latest = new Map();
          for (const item of pool.store.runtimeLeaseEvents.filter((lease) => agencyIds.has(lease.agency_id))) {
            const key = `${item.agency_id}:${item.worker_kind}:${item.worker_runtime_id}`;
            const prior = latest.get(key);
            if (!prior || `${item.created_at}:${item.event_id}` > `${prior.created_at}:${prior.event_id}`) latest.set(key, item);
          }
          return { rows: [...latest.values()].map((lease) => ({
            agency_id: lease.agency_id, deployment_id: lease.deployment_id, worker_kind: lease.worker_kind,
            worker_runtime_id: lease.worker_runtime_id, event_type: lease.event_type,
            unexpired: lease.expires_at ? Date.parse(lease.expires_at) > Date.now() : false,
            lease_duration_ms: lease.expires_at && lease.occurred_at
              ? Date.parse(lease.expires_at) - Date.parse(lease.occurred_at) : 0,
          })), rowCount: latest.size };
        }
        if (q.startsWith('SELECT pg_advisory_xact_lock')) return { rows: [], rowCount: 1 };
        if (q.startsWith('SELECT agency_id FROM ocs_control.tenant_deployments WHERE deployment_id=$1')) {
          const row = pool.store.deployments.find((item) => item.deployment_id === values[0]);
          return { rows: row ? [{ agency_id: row.agency_id }] : [], rowCount: row ? 1 : 0 };
        }
        if (q.startsWith('SELECT lease_id,deployment_id,worker_runtime_id,generation,event_type,expires_at')) {
          const rows = pool.store.runtimeLeaseEvents.filter((item) => item.agency_id === values[0]
            && item.worker_kind === values[1] && item.worker_runtime_id === values[2])
            .sort((a, b) => `${b.created_at}:${b.event_id}`.localeCompare(`${a.created_at}:${a.event_id}`));
          return { rows: rows.slice(0, 1), rowCount: Math.min(rows.length, 1) };
        }
        if (q.startsWith('SELECT manifest_payload,manifest_signature,manifest_key_id,manifest_sha256')) {
          const row = pool.store.deployments.find((item) => item.agency_id === values[0]
            && item.deployment_id === values[1] && item.status === 'active');
          return { rows: row ? [envelopeColumns(row)] : [], rowCount: row ? 1 : 0 };
        }
        if (q.startsWith('SELECT lease_id,agency_id,deployment_id,worker_kind,worker_runtime_id,generation')
          && q.includes('WHERE agency_id=$1 AND deployment_id=$2')) {
          const latest = new Map();
          for (const item of pool.store.runtimeLeaseEvents.filter((lease) => lease.agency_id === values[0] && lease.deployment_id === values[1])) {
            const key = `${item.agency_id}:${item.worker_kind}:${item.worker_runtime_id}`;
            const prior = latest.get(key);
            if (!prior || `${item.created_at}:${item.event_id}` > `${prior.created_at}:${prior.event_id}`) latest.set(key, item);
          }
          const rows = [...latest.values()].filter((lease) => ['acquired', 'renewed'].includes(lease.event_type)
            && Date.parse(lease.expires_at) > Date.now()).map(({ lease_id, agency_id, deployment_id, worker_kind, worker_runtime_id, generation }) => ({
            lease_id, agency_id, deployment_id, worker_kind, worker_runtime_id, generation,
          }));
          return { rows, rowCount: rows.length };
        }
        if (q.startsWith('INSERT INTO ocs_control.tenant_runtime_lease_events')) {
          const [event_id, lease_id, agency_id, deployment_id, worker_kind, worker_runtime_id, generation] = values;
          const reason_code = values.length === 9 ? values[7] : 'deployment_replaced';
          const command_sha256 = values.length === 9 ? values[8] : values[7];
          pool.store.runtimeLeaseEvents.push({ event_id, lease_id, agency_id, deployment_id, worker_kind, worker_runtime_id, generation, event_type: 'revoked', occurred_at: new Date().toISOString(), expires_at: null, reason_code, command_sha256, created_at: new Date().toISOString() });
          return { rows: [], rowCount: 1 };
        }
        if (q.startsWith('SELECT active_key_id,generation FROM ocs_control.signing_key_state')) {
          const row = pool.store.signingKeyState;
          return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
        }
        if (q.startsWith('SELECT active_key_id,generation FROM ocs_control.resource_attestation_key_state')) {
          const row = pool.store.resourceAttestationKeyStates.get(values[0]);
          return { rows: row ? [{ active_key_id: row.active_key_id, generation: row.generation }] : [], rowCount: row ? 1 : 0 };
        }
        if (q.startsWith('SELECT agency_id,active_key_id,generation FROM ocs_control.resource_attestation_key_state')) {
          const rows = [...pool.store.resourceAttestationKeyStates.values()].sort((a, b) => a.agency_id.localeCompare(b.agency_id));
          return { rows, rowCount: rows.length };
        }
        if (q.startsWith('SELECT operation_id,agency_id,generation,prior_key_id,next_key_id')) {
          const row = pool.store.resourceAttestationKeyEvents.find((item) => item.operation_id === values[0]);
          return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
        }
        if (q.startsWith('WITH key_references AS')) {
          const rows = resourceAttestationKeyUsageRows(pool.store);
          return { rows, rowCount: rows.length };
        }
        if (q.startsWith('SELECT agency_id,key_id,effective_at,recovery_key_id,actor_id,occurred_at FROM ocs_control.resource_attestation_key_incidents')) {
          const rows = [...pool.store.resourceAttestationKeyIncidents].sort((a, b) => `${a.agency_id}:${a.key_id}`.localeCompare(`${b.agency_id}:${b.key_id}`));
          return { rows, rowCount: rows.length };
        }
        if (q.startsWith('SELECT effective_at FROM ocs_control.resource_attestation_key_incidents')) {
          const row = pool.store.resourceAttestationKeyIncidents.find((item) => item.agency_id === values[0] && item.key_id === values[1]);
          return { rows: row ? [{ effective_at: row.effective_at }] : [], rowCount: row ? 1 : 0 };
        }
        if (q.startsWith('SELECT active_key_id FROM ocs_control.resource_attestation_key_state')) {
          const row = pool.store.resourceAttestationKeyStates.get(values[0]);
          return { rows: row ? [{ active_key_id: row.active_key_id }] : [], rowCount: row ? 1 : 0 };
        }
        if (q.startsWith('SELECT max(effective_at) AS effective_at FROM ocs_control.resource_attestation_key_incidents')) {
          const rows = pool.store.resourceAttestationKeyIncidents.filter((item) => item.agency_id === values[0]);
          const latest = rows.map((item) => item.effective_at).sort().at(-1) ?? null;
          return { rows: [{ effective_at: latest }], rowCount: 1 };
        }
        if (q.startsWith('SELECT event_payload FROM ocs_control.tenant_deployment_events')) {
          const rows = pool.store.events.filter((item) => item.deployment_id === values[0] && item.to_status === 'active')
            .sort((a, b) => Number(b.sequence) - Number(a.sequence));
          const row = rows[0];
          return { rows: row ? [{ event_payload: row.event_payload }] : [], rowCount: row ? 1 : 0 };
        }
        if (q.startsWith('SELECT operation_id,event_payload,sequence FROM ocs_control.tenant_deployment_events')) {
          const rows = pool.store.events.filter((item) => item.deployment_id === values[0] && item.agency_id === values[1] && item.to_status === 'active')
            .sort((a, b) => Number(b.sequence) - Number(a.sequence));
          const row = rows[0];
          return { rows: row ? [{ operation_id: row.operation_id, event_payload: row.event_payload, sequence: row.sequence }] : [], rowCount: row ? 1 : 0 };
        }
        if (q.startsWith('SELECT operation_id,agency_id,key_id,effective_at,recovery_key_id')) {
          const row = pool.store.resourceAttestationKeyIncidents.find((item) => item.operation_id === values[0]);
          return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
        }
        if (q.startsWith('SELECT EXISTS ( SELECT 1 FROM ocs_control.resource_attestation_key_events') && q.includes(' AS known')) {
          const known = pool.store.resourceAttestationKeyEvents.some((item) => item.agency_id === values[0] && (item.next_key_id === values[1] || item.prior_key_id === values[1]));
          return { rows: [{ known }], rowCount: 1 };
        }
        if (q.startsWith('SELECT EXISTS ( SELECT 1 FROM ocs_control.resource_attestation_key_events') && q.includes(' AS used')) {
          const used = pool.store.resourceAttestationKeyEvents.some((item) => item.agency_id === values[0] && (item.next_key_id === values[1] || item.prior_key_id === values[1]))
            || pool.store.resourceAttestationKeyIncidents.some((item) => item.agency_id === values[0] && item.key_id === values[1]);
          return { rows: [{ used }], rowCount: 1 };
        }
        if (q.startsWith('SELECT operation_id FROM ocs_control.resource_attestation_key_incidents')) {
          const rows = pool.store.resourceAttestationKeyIncidents.filter((item) => item.agency_id === values[0] && item.key_id === values[1]);
          return { rows, rowCount: rows.length };
        }
        if (q.startsWith('SELECT effective_at,recovery_key_id FROM ocs_control.resource_attestation_key_incidents')) {
          const row = pool.store.resourceAttestationKeyIncidents.find((item) => item.agency_id === values[0] && item.key_id === values[1]);
          return { rows: row ? [{ effective_at: row.effective_at, recovery_key_id: row.recovery_key_id }] : [], rowCount: row ? 1 : 0 };
        }
        if (q.startsWith('INSERT INTO ocs_control.resource_attestation_key_incidents')) {
          const [event_id, operation_id, agency_id, key_id, effective_at, recovery_key_id, actor_id, occurred_at, command_sha256, recovery_signature] = values;
          pool.store.resourceAttestationKeyIncidents.push({ event_id, operation_id, agency_id, key_id, effective_at, recovery_key_id, actor_id, occurred_at, command_sha256, recovery_signature });
          return { rows: [], rowCount: 1 };
        }
        if (q.includes('FROM ocs_control.tenant_deployments GROUP BY manifest_key_id')) {
          const rows = signingKeyUsageRows(pool.store);
          return { rows, rowCount: rows.length };
        }
        if (q.startsWith("SELECT DISTINCT agency_id,event_payload->'resourceAttestation'->>'keyId'")) {
          const keyIds = new Map(pool.store.events.flatMap((item) => {
            const payload = typeof item.event_payload === 'string' ? JSON.parse(item.event_payload) : item.event_payload;
            return payload?.resourceAttestation?.keyId ? [[`${item.agency_id}:${payload.resourceAttestation.keyId}`, { agency_id: item.agency_id, key_id: payload.resourceAttestation.keyId }]] : [];
          }));
          const rows = [...keyIds.values()].sort((a, b) => `${a.agency_id}:${a.key_id}`.localeCompare(`${b.agency_id}:${b.key_id}`));
          return { rows, rowCount: rows.length };
        }
        if (q.startsWith('SELECT operation_id,generation,prior_key_id,next_key_id,actor_id,occurred_at,command_sha256')) {
          const row = pool.store.signingKeyEvents.find((item) => item.operation_id === values[0]);
          return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
        }
        if (q.startsWith('SELECT operation_id,generation,next_key_id,command_sha256,next_key_proof_signature')) {
          const row = pool.store.signingKeyEvents.find((item) => item.operation_id === values[0]);
          return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
        }
        if (q.startsWith('UPDATE ocs_control.signing_key_state')) {
          const [active_key_id, generation, priorKeyId, expectedGeneration] = values;
          const row = pool.store.signingKeyState;
          if (!row || row.active_key_id !== priorKeyId || row.generation !== expectedGeneration) return { rows: [], rowCount: 0 };
          pool.store.signingKeyState = { active_key_id, generation };
          return { rows: [{ ...pool.store.signingKeyState }], rowCount: 1 };
        }
        if (q.startsWith('INSERT INTO ocs_control.signing_key_state')) {
          const [active_key_id] = values;
          if (pool.store.signingKeyState) return { rows: [], rowCount: 0 };
          pool.store.signingKeyState = { active_key_id, generation: 1 };
          return { rows: [{ ...pool.store.signingKeyState }], rowCount: 1 };
        }
        if (q.startsWith('INSERT INTO ocs_control.signing_key_events')) {
          if (values.length === 7) {
            const [event_id, operation_id, next_key_id, actor_id, occurred_at, command_sha256, next_key_proof_signature] = values;
            pool.store.signingKeyEvents.push({ event_id, operation_id, generation: 1, prior_key_id: null, next_key_id, actor_id, occurred_at, command_sha256, authorization_signature: null, next_key_proof_signature });
          } else {
            const [event_id, operation_id, generation, prior_key_id, next_key_id, actor_id, occurred_at, command_sha256, authorization_signature, next_key_proof_signature] = values;
            pool.store.signingKeyEvents.push({ event_id, operation_id, generation, prior_key_id, next_key_id, actor_id, occurred_at, command_sha256, authorization_signature, next_key_proof_signature });
          }
          return { rows: [], rowCount: 1 };
        }
        if (q.startsWith('INSERT INTO ocs_control.resource_attestation_key_state')) {
          const [agency_id, active_key_id] = values;
          if (pool.store.resourceAttestationKeyStates.has(agency_id)) return { rows: [], rowCount: 0 };
          const row = { agency_id, active_key_id, generation: 1 };
          pool.store.resourceAttestationKeyStates.set(agency_id, row);
          return { rows: [{ active_key_id, generation: 1 }], rowCount: 1 };
        }
        if (q.startsWith('UPDATE ocs_control.resource_attestation_key_state')) {
          const [active_key_id, generation, agency_id, priorKeyId, expectedGeneration] = values;
          const row = pool.store.resourceAttestationKeyStates.get(agency_id);
          if (!row || row.active_key_id !== priorKeyId || row.generation !== expectedGeneration) return { rows: [], rowCount: 0 };
          Object.assign(row, { active_key_id, generation });
          return { rows: [{ active_key_id, generation }], rowCount: 1 };
        }
        if (q.startsWith('INSERT INTO ocs_control.resource_attestation_key_events')) {
          let event;
          if (values.length === 8) {
            const [event_id, operation_id, agency_id, next_key_id, actor_id, occurred_at, command_sha256, next_key_proof_signature] = values;
            event = { event_id, operation_id, agency_id, generation: 1, prior_key_id: null, next_key_id, authorization_key_id: null, actor_id, occurred_at, command_sha256, authorization_signature: null, next_key_proof_signature };
          } else {
            const [event_id, operation_id, agency_id, generation, prior_key_id, next_key_id, authorization_key_id, actor_id, occurred_at, command_sha256, authorization_signature, next_key_proof_signature] = values;
            event = { event_id, operation_id, agency_id, generation, prior_key_id, next_key_id, authorization_key_id, actor_id, occurred_at, command_sha256, authorization_signature, next_key_proof_signature };
          }
          pool.store.resourceAttestationKeyEvents.push(event);
          return { rows: [], rowCount: 1 };
        }
        if (q.startsWith('SELECT manifest_payload, manifest_signature, manifest_key_id, manifest_sha256 FROM ocs_control.tenant_deployments WHERE agency_id=')) {
          const rows = pool.store.deployments.filter((row) => row.status === 'active' && row.agency_id === values[0]);
          return { rows: rows.map(envelopeColumns), rowCount: rows.length };
        }
        if (q.startsWith('SELECT manifest_payload,manifest_signature,manifest_key_id,manifest_sha256 FROM ocs_control.tenant_deployments')) {
          const rows = pool.store.deployments.filter((row) => row.status === 'active' && row.agency_id === values[0] && row.deployment_id === values[1]);
          return { rows: rows.map(envelopeColumns), rowCount: rows.length };
        }
        if (q.startsWith('SELECT manifest_payload, manifest_signature, manifest_key_id, manifest_sha256 FROM ocs_control.tenant_deployments ORDER BY')) {
          return { rows: pool.store.deployments.map(envelopeColumns), rowCount: pool.store.deployments.length };
        }
        if (q.startsWith('SELECT deployment_id,agency_id,resource_kind,resource_id FROM ocs_control.tenant_deployment_resources')) {
          const ids = new Set(values[0]);
          const rows = pool.store.resources.filter((item) => ids.has(item.deployment_id));
          return { rows, rowCount: rows.length };
        }
        if (q.startsWith('SELECT deployment_id,worker_kind,runtime_id FROM ocs_control.tenant_deployment_workers')) {
          const ids = new Set(values[0]);
          const rows = pool.store.workers.filter((item) => ids.has(item.deployment_id));
          return { rows, rowCount: rows.length };
        }
        if (q.startsWith('SELECT operation_id, command_sha256')) {
          const row = pool.store.operations.find((item) => item.operation_id === values[0]);
          return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
        }
        if (q.startsWith('SELECT deployment_id, agency_id, generation')) {
          if (q.includes('ANY($1::uuid[])')) {
            const ids = new Set(values[0]);
            const rows = pool.store.deployments.filter((item) => ids.has(item.deployment_id)).sort((a, b) => a.deployment_id.localeCompare(b.deployment_id));
            return { rows, rowCount: rows.length };
          }
          const row = pool.store.deployments.find((item) => item.deployment_id === values[0]);
          return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
        }
        if (q.startsWith('INSERT INTO ocs_control.tenant_deployments')) {
          const [deployment_id, agency_id, generation, status, runtime_id, public_origin, release_id, manifest_payload, manifest_signature, manifest_key_id, manifest_sha256] = values;
          if (pool.store.deployments.some((item) => item.deployment_id === deployment_id)) throw new Error('duplicate deployment');
          pool.store.deployments.push({ deployment_id, agency_id, generation, status, runtime_id, public_origin, release_id, manifest_payload, manifest_signature, manifest_key_id, manifest_sha256 });
          return { rows: [], rowCount: 1 };
        }
        if (q.startsWith('UPDATE ocs_control.tenant_deployments')) {
          const [id, generation, status, runtime_id, public_origin, release_id, manifest_payload, manifest_signature, manifest_key_id, manifest_sha256, expectedGeneration, priorStatus] = values;
          const row = pool.store.deployments.find((item) => item.deployment_id === id && item.generation === expectedGeneration && item.status === priorStatus);
          if (!row) return { rows: [], rowCount: 0 };
          if (status === 'active' && pool.store.deployments.some((item) => item.deployment_id !== id && item.status === 'active'
            && (item.agency_id === row.agency_id || item.public_origin === public_origin))) throw new Error('active deployment uniqueness constraint');
          Object.assign(row, { generation, status, runtime_id, public_origin, release_id, manifest_payload, manifest_signature, manifest_key_id, manifest_sha256 });
          return { rows: [{ deployment_id: id }], rowCount: 1 };
        }
        if (q.startsWith('INSERT INTO ocs_control.resource_owners')) {
          const [resource_id, agency_id, resource_kind] = values;
          if (!pool.store.owners.has(resource_id)) pool.store.owners.set(resource_id, { agency_id, resource_kind });
          return { rows: [], rowCount: 1 };
        }
        if (q.startsWith('SELECT agency_id, resource_kind FROM ocs_control.resource_owners')) {
          const row = pool.store.owners.get(values[0]);
          return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
        }
        if (q.startsWith('INSERT INTO ocs_control.tenant_deployment_resources')) {
          const [deployment_id, agency_id, resource_kind, resource_id] = values;
          pool.store.resources.push({ deployment_id, agency_id, resource_kind, resource_id });
          return { rows: [], rowCount: 1 };
        }
        if (q.startsWith('INSERT INTO ocs_control.tenant_deployment_workers')) {
          const [deployment_id, worker_kind, runtime_id] = values;
          pool.store.workers.push({ deployment_id, worker_kind, runtime_id });
          return { rows: [], rowCount: 1 };
        }
        if (q.startsWith('INSERT INTO ocs_control.tenant_deployment_events')) {
          const [event_id, operation_id, deployment_id, agency_id, sequence, from_status, to_status, actor_id, occurred_at, previous_manifest_sha256, next_manifest_sha256, command_sha256, event_payload] = values;
          pool.store.events.push({ event_id, operation_id, deployment_id, agency_id, sequence, from_status, to_status, actor_id, occurred_at, previous_manifest_sha256, next_manifest_sha256, command_sha256, event_payload });
          return { rows: [], rowCount: 1 };
        }
        if (q.startsWith('INSERT INTO ocs_control.tenant_deployment_operations')) {
          const [operation_id, deployment_id, agency_id, command_sha256, event_id, result_payload, result_signature, result_key_id, result_sha256, resulting_generation, resulting_status] = values;
          pool.store.operations.push({ operation_id, deployment_id, agency_id, command_sha256, event_id, result_payload, result_signature, result_key_id, result_sha256, resulting_generation, resulting_status });
          return { rows: [], rowCount: 1 };
        }
        throw new Error(`Unexpected control-plane SQL: ${q}`);
      },
      release() {},
    };
  }

  async query(sql, values = []) {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (q.startsWith('SELECT active_key_id,generation FROM ocs_control.signing_key_state')) {
      const row = this.store.signingKeyState;
      return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
    }
    if (q.includes('FROM ocs_control.tenant_deployments GROUP BY manifest_key_id')) {
      const rows = signingKeyUsageRows(this.store);
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('SELECT agency_id,active_key_id,generation FROM ocs_control.resource_attestation_key_state')) {
      const rows = [...this.store.resourceAttestationKeyStates.values()].sort((a, b) => a.agency_id.localeCompare(b.agency_id));
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('WITH key_references AS')) {
      const rows = resourceAttestationKeyUsageRows(this.store);
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('SELECT agency_id,key_id,effective_at,recovery_key_id,actor_id,occurred_at FROM ocs_control.resource_attestation_key_incidents')) {
      const rows = [...this.store.resourceAttestationKeyIncidents].sort((a, b) => `${a.agency_id}:${a.key_id}`.localeCompare(`${b.agency_id}:${b.key_id}`));
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith('SELECT active_key_id FROM ocs_control.resource_attestation_key_state')) {
      const row = this.store.resourceAttestationKeyStates.get(values[0]);
      return { rows: row ? [{ active_key_id: row.active_key_id }] : [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith('SELECT manifest_payload')) {
      const rows = this.store.deployments.filter((row) => row.status === 'active' && row.agency_id === values[0]);
      return { rows: rows.map(envelopeColumns), rowCount: rows.length };
    }
    throw new Error(`Unexpected pool SQL: ${q}`);
  }
}

function envelopeColumns(row) {
  return {
    manifest_payload: row.manifest_payload, manifest_signature: row.manifest_signature,
    manifest_key_id: row.manifest_key_id, manifest_sha256: row.manifest_sha256,
    ...(row.deployment_id ? {
      deployment_id: row.deployment_id, agency_id: row.agency_id, generation: row.generation,
      status: row.status, runtime_id: row.runtime_id, public_origin: row.public_origin, release_id: row.release_id,
    } : {}),
  };
}

function repository(pool) {
  return createTenantDeploymentControlPlaneRepository({
    pool, signManifestBytes: signer, trustedPublicKeys, trustedResourceAttestationKeys, trustedResourceAttestationRecoveryKeys,
    resourceAttestationPolicy: { maxAgeMs: 60_000, now: () => Date.parse(stamp) }, activeSigningKeyId: 'test-key',
  });
}

function runtimeLeaseRepository(pool) {
  return createTenantDeploymentControlPlaneRepository({
    pool, signManifestBytes: signer, trustedPublicKeys, trustedResourceAttestationKeys,
    trustedResourceAttestationRecoveryKeys,
    resourceAttestationPolicy: { maxAgeMs: 60_000, now: () => Date.parse(stamp) },
    runtimeLeasePolicy: { maxLeaseDurationMs: 30_000, now: () => Date.parse(stamp) },
    activeSigningKeyId: 'test-key',
  });
}

function runtimeManifest(overrides = {}) {
  const base = manifest({
    schemaVersion: 2,
    workerLeasePolicies: Object.fromEntries(Object.keys(manifest().workerRuntimeIds).map((kind) => [kind, { ttlMs: 30_000, heartbeatMs: 5_000 }])),
    ...overrides,
  });
  return base;
}

function seedRuntimeLease(pool, { deployment, workerKind = 'document-scanner', workerManifestField = 'documentScanner', leaseId = randomUUID(), generation = 1, eventType = 'acquired', createdAt = stamp } = {}) {
  const runtimeId = deployment.workerRuntimeIds[workerManifestField];
  const event = {
    event_id: randomUUID(), lease_id: leaseId, agency_id: deployment.agencyId,
    deployment_id: deployment.deploymentId, worker_kind: workerKind, worker_runtime_id: runtimeId,
    generation, event_type: eventType, occurred_at: createdAt,
    expires_at: '2030-01-01T00:00:00.000Z', created_at: createdAt,
  };
  pool.store.runtimeLeaseEvents.push(event);
  return { event, runtimeId };
}

test('runtime lease fencing rejects a stale generation after renewal', async () => {
  const pool = new MemoryPool();
  const deployment = runtimeManifest({ status: 'active' });
  seedSignedDeployment(pool, deployment);
  const { event, runtimeId } = seedRuntimeLease(pool, { deployment, generation: 1 });
  pool.store.runtimeLeaseEvents.push({
    ...event, event_id: randomUUID(), generation: 2, event_type: 'renewed',
    occurred_at: '2026-11-04T15:00:01.000Z', created_at: '2026-11-04T15:00:01.000Z',
  });
  const repo = runtimeLeaseRepository(pool);
  const lease = {
    agencyId, deploymentId: deployment.deploymentId, workerKind: 'document-scanner', workerRuntimeId: runtimeId,
    deploymentGeneration: deployment.generation, leaseId: event.lease_id, leaseDurationMs: 30_000,
  };
  assert.equal(await repo.assertRuntimeLeaseCurrent({ ...lease, generation: 1 }), false);
  assert.equal(await repo.assertRuntimeLeaseCurrent({ ...lease, generation: 2 }), true);
});

test('v7 document blob retention lease is fenced to its dedicated runtime identity', async () => {
  const pool = new MemoryPool();
  const scannerKeys = generateKeyPairSync('ed25519');
  const base = manifest();
  const deployment = runtimeManifest({
    schemaVersion: 7,
    status: 'active',
    workerRuntimeIds: {
      ...base.workerRuntimeIds, backupRestoreSessionReconciliation: randomUUID(),
      providerSync: randomUUID(), documentBlobRetention: randomUUID(),
    },
    workerLeasePolicies: Object.fromEntries([
      ...Object.keys(base.workerRuntimeIds), 'backupRestoreSessionReconciliation', 'providerSync', 'documentBlobRetention',
    ].map((field) => [field, { ttlMs: 30_000, heartbeatMs: 5_000 }])),
    apiRuntimeLeasePolicy: { ttlMs: 30_000, heartbeatMs: 5_000 },
    scannerSignatureProvenance: {
      publicKeys: [{ keyId: 'retention-identity-test', publicKeyPem: scannerKeys.publicKey.export({ type: 'spki', format: 'pem' }) }],
    },
  });
  seedSignedDeployment(pool, deployment);
  const { event, runtimeId } = seedRuntimeLease(pool, {
    deployment, workerKind: 'document-blob-retention', workerManifestField: 'documentBlobRetention',
  });
  const repo = runtimeLeaseRepository(pool);
  const lease = {
    agencyId, deploymentId: deployment.deploymentId, workerKind: 'document-blob-retention', workerRuntimeId: runtimeId,
    deploymentGeneration: deployment.generation, leaseId: event.lease_id, leaseDurationMs: 30_000,
  };
  assert.equal(await repo.assertRuntimeLeaseCurrent({ ...lease, generation: 1 }), true, pool.queryLog.join('\n'));
  assert.equal(await repo.assertRuntimeLeaseCurrent({ ...lease, workerRuntimeId: deployment.workerRuntimeIds.documentScanner, generation: 1 }), false);
});

test('active deployment transition fences runtime checks and revokes leases before returning', async () => {
  const pool = new MemoryPool();
  const deployment = runtimeManifest({ status: 'active' });
  seedSignedDeployment(pool, deployment);
  const { event } = seedRuntimeLease(pool, { deployment });
  const repo = runtimeLeaseRepository(pool);
  const transitioned = await repo.transition({
    deploymentId: deployment.deploymentId, nextStatus: 'suspended', expectedGeneration: 1,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
  });
  assert.equal(transitioned.manifest.status, 'suspended');
  const revoked = pool.store.runtimeLeaseEvents.at(-1);
  assert.equal(revoked.event_type, 'revoked');
  assert.equal(revoked.lease_id, event.lease_id);
  assert.equal(revoked.generation, event.generation + 1);
  assert.equal(revoked.reason_code, 'deployment_inactive');
  const agencyLockIndex = pool.queryLog.findIndex((q) => q.includes('pg_advisory_xact_lock(hashtextextended(\'ocs-runtime-lease:'));
  const rowLockIndex = pool.queryLog.findIndex((q) => q.includes('FROM ocs_control.tenant_deployments WHERE deployment_id=$1 FOR UPDATE'));
  assert.ok(agencyLockIndex >= 0 && agencyLockIndex < rowLockIndex, 'agency lease fence precedes deployment row lock');
});

test('tenant deployment repository persists a signed draft, bindings, audit event and idempotency receipt atomically', async () => {
  const pool = new MemoryPool();
  const repo = repository(pool);
  const draft = manifest();
  const operationId = randomUUID();
  const result = await repo.createDraft({ manifest: draft, operationId, actorId: 'operator:demo', occurredAt: stamp });
  assert.equal(result.replayed, false);
  assert.equal(pool.store.deployments.length, 1);
  assert.equal(pool.store.resources.length, 5);
  assert.equal(pool.store.workers.length, 12);
  assert.equal(pool.store.events[0].sequence, 1);
  assert.equal(pool.store.operations.length, 1);
  assert.deepEqual(verifyTenantDeploymentManifestEnvelope({ ...result.envelope, trustedPublicKeys }).manifest, result.manifest);

  const replay = await repo.createDraft({ manifest: draft, operationId: operationId.toUpperCase(), actorId: 'operator:demo', occurredAt: stamp });
  assert.equal(replay.replayed, true);
  assert.equal(replay.eventId, result.eventId);
  assert.equal(pool.store.events.length, 1);
  await assert.rejects(repo.createDraft({ manifest: manifest({ publicOrigin: 'https://other.example.invalid' }), operationId, actorId: 'operator:demo', occurredAt: stamp }), { code: 'CONTROL_PLANE_IDEMPOTENCY_CONFLICT' });
});

test('tenant deployment repository rejects a resource already owned by another agency without partial writes', async () => {
  const pool=new MemoryPool();const repo=repository(pool);const first=manifest();
  await repo.createDraft({manifest:first,operationId:randomUUID(),actorId:'operator:demo',occurredAt:stamp});
  const before={deployments:pool.store.deployments.length,resources:pool.store.resources.length,owners:pool.store.owners.size,workers:pool.store.workers.length,events:pool.store.events.length,operations:pool.store.operations.length};
  const second=manifest({agencyId:'22222222-2222-4222-8222-222222222222',publicOrigin:'https://agency-two.example.invalid',resourceBindings:{...manifest().resourceBindings,database:first.resourceBindings.database}});
  await assert.rejects(repo.createDraft({manifest:second,operationId:randomUUID(),actorId:'operator:demo',occurredAt:stamp}),/Tenant deployment manifest is invalid/);
  assert.deepEqual({deployments:pool.store.deployments.length,resources:pool.store.resources.length,owners:pool.store.owners.size,workers:pool.store.workers.length,events:pool.store.events.length,operations:pool.store.operations.length},before);
  assert.ok(pool.queryLog.includes('ROLLBACK'),'a rejected cross-agency resource binding rolls back the transaction');
});

test('signing key usage reports current and historical references without exposing signed payloads', async () => {
  const pool = new MemoryPool();
  pool.store.signingKeyState = { active_key_id: 'test-key-v2', generation: 2 };
  pool.store.deployments.push({ manifest_key_id: 'test-key' }, { manifest_key_id: 'test-key-v2' });
  pool.store.operations.push({ result_key_id: 'test-key' }, { result_key_id: 'test-key-v2' });
  pool.store.signingKeyEvents.push(
    { prior_key_id: null, next_key_id: 'test-key' },
    { prior_key_id: 'test-key', next_key_id: 'test-key-v2' },
  );

  const usage = await repository(pool).readSigningKeyUsage();
  assert.deepEqual(usage, {
    activeKeyId: 'test-key-v2', generation: 2,
    keys: [
      { keyId: 'test-key', active: false, manifests: 1, operations: 1, lifecycleEvents: 2 },
      { keyId: 'test-key-v2', active: true, manifests: 1, operations: 1, lifecycleEvents: 1 },
    ],
  });
  assert.equal(JSON.stringify(usage).includes('payload'), false);
});

test('write operations fail closed when the trust set omits a historically referenced signing key', async () => {
  const pool = new MemoryPool();
  pool.store.signingKeyState = { active_key_id: 'test-key-v2', generation: 2 };
  pool.store.deployments.push({ manifest_key_id: 'test-key' });
  const rotated = generateKeyPairSync('ed25519');
  const nextKeys = new Map([['test-key-v2', rotated.publicKey]]);
  const repo = createTenantDeploymentControlPlaneRepository({
    pool,
    trustedPublicKeys: nextKeys,
    activeSigningKeyId: 'test-key-v2',
    signManifestBytes: async (payload) => ({ signature: sign(null, payload, rotated.privateKey), keyId: 'test-key-v2' }),
  });

  await assert.rejects(repo.createDraft({
    manifest: manifest(), operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
  }), /invalid or unavailable/);
  assert.equal(pool.store.deployments.length, 1);
  assert.equal(pool.store.operations.length, 0);
  assert.equal(pool.store.events.length, 0);
});

test('lifecycle transitions use optimistic generation, persist replay receipts, and provider reads authenticate identity', async () => {
  const pool = new MemoryPool();
  const repo = repository(pool);
  const draft = manifest();
  await repo.createDraft({ manifest: draft, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp });
  const transitionInput = { deploymentId: draft.deploymentId, nextStatus: 'provisioning', expectedGeneration: 1, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp };
  const transition = await repo.transition(transitionInput);
  assert.equal(transition.manifest.generation, 2);
  assert.equal(transition.manifest.status, 'provisioning');
  assert.equal(pool.store.events.length, 2);
  assert.equal((await repo.transition(transitionInput)).replayed, true);
  await assert.rejects(repo.transition({ ...transitionInput, nextStatus: 'decommissioned' }), { code: 'CONTROL_PLANE_IDEMPOTENCY_CONFLICT' });
  await assert.rejects(repo.transition({ ...transitionInput, operationId: randomUUID() }), /invalid/);

  await repo.transition({ ...transitionInput, expectedGeneration: 2, nextStatus: 'provisioned', operationId: randomUUID(), resourceAttestation: resourceAttestation({ ...draft, generation: 3, status: 'provisioned' }) });
  await repo.transition({ ...transitionInput, expectedGeneration: 3, nextStatus: 'active', operationId: randomUUID() });
  const envelope = await repo.readDeployment({ agencyId, runtimeId: draft.runtimeId });
  assert.equal(verifyTenantDeploymentManifestEnvelope({ ...envelope, trustedPublicKeys }).manifest.status, 'active');
  const activeInventory = await repo.readActiveDeploymentInventory();
  assert.deepEqual(activeInventory, {
    activeAgencyCount: 1, activeDeploymentCount: 1, manifestCount: 1,
  });
  assert.doesNotMatch(JSON.stringify(activeInventory), /11111111|agencyId/);
  const covered = await repo.readActiveDeploymentInventory({
    backupRestoreTargetProviderRegistry: createBackupRestoreTargetProviderRegistry({ [agencyId]: () => {} }),
  });
  assert.deepEqual(covered.backupRestoreTargetProviderCoverage, {
    status: 'passed', code: 'dedicated_provider_coverage_complete', activeAgencyCount: 1,
    registeredProviderCount: 1, coveredAgencyCount: 1, missingProviderCount: 0, unexpectedProviderCount: 0,
  });
  const missingProvider = await repo.readActiveDeploymentInventory({
    backupRestoreTargetProviderRegistry: createBackupRestoreTargetProviderRegistry({}),
  });
  assert.equal(missingProvider.backupRestoreTargetProviderCoverage.missingProviderCount, 1);
  assert.doesNotMatch(JSON.stringify(covered), /11111111|agencyId/);
  const inventoryQueries = pool.queryLog.slice(-5);
  assert.ok(inventoryQueries.includes('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY'));
  assert.ok(inventoryQueries.some((sql) => sql.startsWith('SELECT manifest_payload') && sql.includes('ORDER BY agency_id, generation') && !sql.includes('FOR UPDATE')));
  assert.ok(inventoryQueries.every((sql) => /^(BEGIN|COMMIT|SET TRANSACTION|SELECT)/.test(sql)));

  const candidate = manifest();
  await repo.createDraft({ manifest: candidate, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp });
  await repo.transition({ ...transitionInput, deploymentId: candidate.deploymentId, expectedGeneration: 1, nextStatus: 'provisioning', operationId: randomUUID() });
  await repo.transition({ ...transitionInput, deploymentId: candidate.deploymentId, expectedGeneration: 2, nextStatus: 'provisioned', operationId: randomUUID(), resourceAttestation: resourceAttestation({ ...candidate, generation: 3, status: 'provisioned' }) });
  const promotionInput = {
    agencyId, deploymentId: candidate.deploymentId, expectedGeneration: 3,
    priorDeploymentId: draft.deploymentId, priorExpectedGeneration: 4,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
    resourceAttestation: resourceAttestation({ ...candidate, generation: 4, status: 'active' }),
  };
  const { resourceAttestation: _proof, ...promotionWithoutProof } = promotionInput;
  await assert.rejects(repo.promote(promotionWithoutProof), /invalid or unavailable/);
  await assert.rejects(repo.promote({
    ...promotionInput, resourceAttestation: resourceAttestation({ ...candidate, generation: 3, status: 'active' }),
  }), /invalid or unavailable/);
  const priorLeaseIds = [randomUUID(), randomUUID()];
  for (const [index, [workerKind, workerRuntimeId]] of [
    ['agency-api', draft.runtimeId], ['document-scanner', draft.workerRuntimeIds.documentScanner],
  ].entries()) pool.store.runtimeLeaseEvents.push({
    lease_id: priorLeaseIds[index], agency_id: agencyId, deployment_id: draft.deploymentId,
    worker_kind: workerKind, worker_runtime_id: workerRuntimeId, generation: 2,
    event_type: 'renewed', expires_at: new Date(Date.now() + 60_000).toISOString(),
    created_at: new Date(Date.now() + index).toISOString(),
  });
  const promotionRepo = runtimeLeaseRepository(pool);
  const promotionQueryStart = pool.queryLog.length;
  const promotion = await promotionRepo.promote(promotionInput);
  const promotionQueries = pool.queryLog.slice(promotionQueryStart);
  const promotionAgencyLockIndex = promotionQueries.findIndex((q) => q.includes('pg_advisory_xact_lock(hashtextextended(\'ocs-runtime-lease:'));
  const promotionRowLockIndex = promotionQueries.findIndex((q) => q.includes('ORDER BY deployment_id FOR UPDATE'));
  assert.ok(promotionAgencyLockIndex >= 0 && promotionAgencyLockIndex < promotionRowLockIndex,
    'promotion agency lease fence precedes deployment row locks');
  assert.equal(promotion.manifest.status, 'active');
  assert.equal(promotion.priorManifest.status, 'draining');
  assert.equal(pool.store.events.filter((event) => event.operation_id === promotionInput.operationId).length, 2);
  for (const leaseId of priorLeaseIds) {
    const leaseEvents = pool.store.runtimeLeaseEvents.filter(({ lease_id }) => lease_id === leaseId);
    assert.deepEqual(leaseEvents.map(({ event_type }) => event_type), ['renewed', 'revoked']);
    assert.equal(leaseEvents.at(-1).reason_code, 'deployment_replaced');
    assert.equal(leaseEvents.at(-1).generation, 3);
  }
  const promotionEvent = pool.store.events.find((event) => event.operation_id === promotionInput.operationId);
  const recordedAttestation = JSON.parse(promotionEvent.event_payload).resourceAttestation;
  assert.equal(recordedAttestation.keyId, 'synthetic-provisioner');
  assert.equal(verify(null, Buffer.from(recordedAttestation.payload, 'base64'), attestationPublicKey, Buffer.from(recordedAttestation.signature, 'base64')), true);
  const missingHistoricalAttestationKey = createTenantDeploymentControlPlaneRepository({
    pool, signManifestBytes: signer, trustedPublicKeys, activeSigningKeyId: 'test-key',
    trustedResourceAttestationKeys: new Map(),
  });
  const deploymentCountBeforeKeyCoverageCheck = pool.store.deployments.length;
  await assert.rejects(missingHistoricalAttestationKey.createDraft({
    manifest: manifest(), operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
  }), /invalid or unavailable/);
  assert.equal(pool.store.deployments.length, deploymentCountBeforeKeyCoverageCheck);
  assert.equal((await repo.promote(promotionInput)).replayed, true);
  assert.equal(verifyTenantDeploymentManifestEnvelope({ ...await repo.readDeployment({ agencyId, runtimeId: candidate.runtimeId }), trustedPublicKeys }).manifest.deploymentId, candidate.deploymentId);
  const rollbackInput = {
    agencyId, deploymentId: draft.deploymentId, expectedGeneration: 5,
    priorDeploymentId: candidate.deploymentId, priorExpectedGeneration: 4,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
    resourceAttestation: resourceAttestation({ ...draft, generation: 6, status: 'active' }),
  };
  const { resourceAttestation: _rollbackProof, ...rollbackWithoutProof } = rollbackInput;
  await assert.rejects(repo.rollbackPromotion(rollbackWithoutProof), /invalid or unavailable/);
  pool.failBeforeCommit = true;
  await assert.rejects(repo.rollbackPromotion(rollbackInput), /simulated commit failure/);
  assert.equal(pool.store.deployments.find((item) => item.deployment_id === draft.deploymentId).status, 'draining');
  assert.equal(pool.store.deployments.find((item) => item.deployment_id === candidate.deploymentId).status, 'active');
  const candidateLeaseId = randomUUID();
  pool.store.runtimeLeaseEvents.push({
    lease_id: candidateLeaseId, agency_id: agencyId, deployment_id: candidate.deploymentId,
    worker_kind: 'agency-api', worker_runtime_id: candidate.runtimeId, generation: 1,
    event_type: 'acquired', expires_at: new Date(Date.now() + 60_000).toISOString(), created_at: new Date().toISOString(),
  });
  const rollback = await repo.rollbackPromotion(rollbackInput);
  assert.equal(rollback.manifest.status, 'active');
  assert.equal(rollback.priorManifest.status, 'draining');
  assert.deepEqual(pool.store.runtimeLeaseEvents.filter(({ lease_id }) => lease_id === candidateLeaseId).map(({ event_type }) => event_type), ['acquired', 'revoked']);
  assert.equal((await repo.rollbackPromotion(rollbackInput)).replayed, true);
  assert.equal(verifyTenantDeploymentManifestEnvelope({ ...await repo.readDeployment({ agencyId, runtimeId: draft.runtimeId }), trustedPublicKeys }).manifest.deploymentId, draft.deploymentId);

  const newer = manifest();
  await repo.createDraft({ manifest: newer, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp });
  await repo.transition({ ...transitionInput, deploymentId: newer.deploymentId, expectedGeneration: 1, nextStatus: 'provisioning', operationId: randomUUID() });
  await repo.transition({ ...transitionInput, deploymentId: newer.deploymentId, expectedGeneration: 2, nextStatus: 'provisioned', operationId: randomUUID(), resourceAttestation: resourceAttestation({ ...newer, generation: 3, status: 'provisioned' }) });
  const nextPromotion = await repo.promote({
    agencyId, deploymentId: newer.deploymentId, expectedGeneration: 3,
    priorDeploymentId: draft.deploymentId, priorExpectedGeneration: 6,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
    resourceAttestation: resourceAttestation({ ...newer, generation: 4, status: 'active' }),
  });
  assert.equal(nextPromotion.manifest.status, 'active');
  assert.equal(nextPromotion.priorManifest.status, 'draining');
  const staleRollback = {
    agencyId, deploymentId: candidate.deploymentId, expectedGeneration: 5,
    priorDeploymentId: newer.deploymentId, priorExpectedGeneration: 4,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
    resourceAttestation: resourceAttestation({ ...candidate, generation: 6, status: 'active' }),
  };
  await assert.rejects(repo.rollbackPromotion(staleRollback), { code: 'CONTROL_PLANE_CONFLICT' }, 'an older draining generation must not bypass the immediate predecessor');
  assert.equal(pool.store.deployments.find((item) => item.deployment_id === candidate.deploymentId).status, 'draining');
  assert.equal(pool.store.deployments.find((item) => item.deployment_id === newer.deploymentId).status, 'active');
  await assert.rejects(repo.readDeployment({ agencyId, runtimeId: randomUUID() }), /invalid/);
  await assert.rejects(repo.readDeployment({ agencyId, workerKind: 'claim-export', workerRuntimeId: randomUUID() }), /invalid/);
});

test('active deployment inventory is empty-safe, read-only, and fails closed on invalid signed inventory', async () => {
  const pool = new MemoryPool();
  const repo = repository(pool);
  assert.deepEqual(await repo.readActiveDeploymentInventory(), {
    activeAgencyCount: 0, activeDeploymentCount: 0, manifestCount: 0,
  });
  const active = manifest({ status: 'active' });
  const deployment = seedSignedDeployment(pool, active);
  assert.deepEqual(await repo.readActiveDeploymentInventory(), {
    activeAgencyCount: 1, activeDeploymentCount: 1, manifestCount: 1,
  });
  deployment.manifest_signature = Buffer.alloc(64);
  await assert.rejects(repo.readActiveDeploymentInventory(), /invalid/);
  deployment.manifest_signature = sign(null, deployment.manifest_payload, privateKey);
  seedSignedDeployment(pool, manifest({ status: 'active', publicOrigin: 'https://second-agency.example.invalid' }));
  await assert.rejects(repo.readActiveDeploymentInventory(), /invalid/,
    'two simultaneously active deployments for one agency are ambiguous and cannot feed provider coverage');
});

test('tenant deployment inventory returns every signed lifecycle status from a read-only consistent snapshot', async () => {
  const pool = new MemoryPool();
  const repo = repository(pool);
  assert.deepEqual(await repo.readTenantDeploymentInventory(), { deployments: [] });
  seedSignedDeployment(pool, manifest({ status: 'draft' }));
  seedSignedDeployment(pool, manifest({ status: 'failed', publicOrigin: 'https://second-agency.example.invalid' }));
  const result = await repo.readTenantDeploymentInventory();
  assert.deepEqual(result.deployments.map(({ status }) => status), ['draft', 'failed']);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.deployments), true);
  assert.ok(pool.queryLog.some((statement) => statement === 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY'));
  assert.ok(pool.queryLog.every((statement) => !statement.includes('FOR UPDATE')));
});

test('active deployment inventory derives worker coverage from latest durable leases without exposing runtime identities', async () => {
  const pool = new MemoryPool();
  const repo = repository(pool);
  const workerFields = ['documentScanner','policyExtraction','claimExport','portalDelivery','automationSchedule','backup',
    'idempotencyRetention','rateLimitRetention','policyJobRetention','oidcLoginTransactionRetention','claimExportRetention',
    'contactChallengeExpiry','backupRestoreSessionReconciliation'];
  const active = manifest({
    schemaVersion: 4, status: 'active',
    workerRuntimeIds: Object.fromEntries(workerFields.map((field) => [field, randomUUID()])),
    workerLeasePolicies: Object.fromEntries(workerFields.map((field) => [field, { ttlMs: 3000, heartbeatMs: 500 }])),
    apiRuntimeLeasePolicy: { ttlMs: 3000, heartbeatMs: 500 },
  });
  seedSignedDeployment(pool, active);
  const coverage = await repo.readActiveDeploymentInventory({ includeWorkerLeaseCoverage: true });
  assert.deepEqual(coverage.workerLeaseCoverage, {
    status: 'blocked', code: 'worker_lease_inventory_incomplete_or_divergent', expectedWorkerCount: 13,
    matchedWorkerCount: 0, missingWorkerCount: 13, mismatchedWorkerCount: 0,
    inactiveLeaseCount: 0, expiredLeaseCount: 0, deploymentMismatchCount: 0, leaseDurationMismatchCount: 0,
    unexpectedActiveLeaseCount: 0,
  });
  assert.ok(pool.queryLog.every((query) => !/\b(INSERT|UPDATE|DELETE|TRUNCATE)\b/i.test(query)), 'worker coverage inventory is read-only');
  assert.doesNotMatch(JSON.stringify(coverage.workerLeaseCoverage), /agencyId|runtimeId|worker_runtime_id/);
});

test('restore target lease trust is bound to the active dedicated agency deployment and key lifecycle', async () => {
  const pool = new MemoryPool();
  const repo = repository(pool);
  const draft = manifest();
  await repo.createDraft({ manifest: draft, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp });
  await repo.transition({ deploymentId: draft.deploymentId, nextStatus: 'provisioning', expectedGeneration: 1, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp });
  await repo.transition({
    deploymentId: draft.deploymentId, nextStatus: 'provisioned', expectedGeneration: 2,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
    resourceAttestation: resourceAttestation({ ...draft, generation: 3, status: 'provisioned' }),
  });
  await repo.transition({ deploymentId: draft.deploymentId, nextStatus: 'active', expectedGeneration: 3, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp });

  const scope = { agencyId, deploymentId: draft.deploymentId, databaseResourceId: draft.resourceBindings.database };
  const leaseId = randomUUID();
  const leaseFields = { scope, leaseId, generation: 1, leaseDurationMs: 30_000, issuedAt: stamp };
  const payload = createBackupRestoreTargetLeaseChallenge(leaseFields);
  const attestation = { keyId: 'synthetic-provisioner', payload, signature: sign(null, payload, attestationPrivateKey) };
  const input = { ...leaseFields, attestation };
  assert.deepEqual(await repo.verifyBackupRestoreTargetLeaseAttestation(input), {
    leaseId, generation: 1, leaseDurationMs: 30_000, issuedAt: stamp, providerKeyId: 'synthetic-provisioner',
  });
  await assert.rejects(repo.verifyBackupRestoreTargetLeaseAttestation({
    ...input, scope: { ...scope, databaseResourceId: 'db:another-agency-resource' },
  }), /invalid or unavailable/);
  await assert.rejects(repo.verifyBackupRestoreTargetLeaseAttestation({
    ...input, scope: { ...scope, agencyId: '22222222-2222-4222-8222-222222222222' },
  }), /invalid or unavailable/);

  pool.store.resourceAttestationKeyStates.get(agencyId).active_key_id = 'synthetic-provisioner-v2';
  await assert.rejects(repo.verifyBackupRestoreTargetLeaseAttestation(input), /invalid or unavailable/, 'a rotated-out provider key must be rejected');
  pool.store.resourceAttestationKeyStates.get(agencyId).active_key_id = 'synthetic-provisioner';
  pool.store.resourceAttestationKeyIncidents.push({ agency_id: agencyId, key_id: 'synthetic-provisioner', effective_at: stamp });
  await assert.rejects(repo.verifyBackupRestoreTargetLeaseAttestation(input), /invalid or unavailable/, 'a compromised provider key must be rejected at its cutoff');
});

test('provisioned status requires signed evidence bound to the next manifest generation', async () => {
  const pool = new MemoryPool();
  const repo = repository(pool);
  const draft = manifest();
  await repo.createDraft({ manifest: draft, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp });
  await repo.transition({
    deploymentId: draft.deploymentId, nextStatus: 'provisioning', expectedGeneration: 1,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
  });
  const command = {
    deploymentId: draft.deploymentId, nextStatus: 'provisioned', expectedGeneration: 2,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
  };

  await assert.rejects(repo.transition(command), /invalid or unavailable/);
  const wrongGeneration = resourceAttestation({ ...draft, generation: 2, status: 'provisioned' });
  await assert.rejects(repo.transition({ ...command, resourceAttestation: wrongGeneration }), /invalid or unavailable/);
  assert.equal(pool.store.deployments[0].status, 'provisioning');
  assert.equal(pool.store.deployments[0].generation, 2);
  assert.equal(pool.store.events.length, 2);
  assert.equal(pool.store.operations.length, 2);

  const accepted = await repo.transition({
    ...command, resourceAttestation: resourceAttestation({ ...draft, generation: 3, status: 'provisioned' }),
  });
  assert.equal(accepted.manifest.status, 'provisioned');
  await assert.rejects(repo.transition({
    ...command, nextStatus: 'active', expectedGeneration: 2, operationId: randomUUID(),
  }), { code: 'CONTROL_PLANE_STALE_GENERATION' });
  await assert.rejects(repo.transition({
    ...command, nextStatus: 'provisioning', expectedGeneration: 3, operationId: randomUUID(),
  }), { code: 'CONTROL_PLANE_CONFLICT' });
  const evidenceEvent = pool.store.events.find((event) => event.operation_id === command.operationId);
  assert.equal(JSON.parse(evidenceEvent.event_payload).resourceAttestation.keyId, 'synthetic-provisioner');
});

test('resource attestation trust is scoped to the agency environment', async () => {
  const pool = new MemoryPool();
  const repo = repository(pool);
  const otherAgencyId = '22222222-2222-4222-8222-222222222222';
  pool.store.resourceAttestationKeyStates.set(otherAgencyId, {
    agency_id: otherAgencyId, active_key_id: 'synthetic-provisioner', generation: 1,
  });
  const draft = manifest({ agencyId: otherAgencyId });
  await repo.createDraft({ manifest: draft, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp });
  await repo.transition({
    deploymentId: draft.deploymentId, nextStatus: 'provisioning', expectedGeneration: 1,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
  });
  const command = {
    deploymentId: draft.deploymentId, nextStatus: 'provisioned', expectedGeneration: 2,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
    resourceAttestation: resourceAttestation({ ...draft, generation: 3, status: 'provisioned' }),
  };
  await assert.rejects(repo.transition(command), /invalid or unavailable/);
  assert.equal(pool.store.deployments[0].status, 'provisioning');
  assert.equal(pool.store.events.length, 2);

  const agencyScopedRepository = createTenantDeploymentControlPlaneRepository({
    pool, signManifestBytes: signer, trustedPublicKeys, activeSigningKeyId: 'test-key',
    trustedResourceAttestationKeys: new Map([[otherAgencyId, new Map([['synthetic-provisioner', attestationPublicKey]])]]),
    resourceAttestationPolicy: { maxAgeMs: 60_000, now: () => Date.parse(stamp) },
  });
  const accepted = await agencyScopedRepository.transition(command);
  assert.equal(accepted.manifest.status, 'provisioned');
});

test('resource readiness attestation is rejected when expired or from the future', async () => {
  const pool = new MemoryPool();
  const repo = repository(pool);
  const draft = manifest();
  await repo.createDraft({ manifest: draft, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp });
  await repo.transition({
    deploymentId: draft.deploymentId, nextStatus: 'provisioning', expectedGeneration: 1,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
  });
  const command = {
    deploymentId: draft.deploymentId, nextStatus: 'provisioned', expectedGeneration: 2,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
  };
  const staleRepo = createTenantDeploymentControlPlaneRepository({
    pool, signManifestBytes: signer, trustedPublicKeys, trustedResourceAttestationKeys,
    resourceAttestationPolicy: { maxAgeMs: 60_000, now: () => Date.parse(stamp) + 60_001 }, activeSigningKeyId: 'test-key',
  });
  await assert.rejects(staleRepo.transition({
    ...command, resourceAttestation: resourceAttestation({ ...draft, generation: 3, status: 'provisioned' }),
  }), /invalid or unavailable/);
  await assert.rejects(repo.transition({
    ...command, resourceAttestation: resourceAttestation({ ...draft, generation: 3, status: 'provisioned' }, '2026-11-04T15:00:01.000Z'),
  }), /invalid or unavailable/);
  assert.equal(pool.store.deployments[0].status, 'provisioning');
  assert.equal(pool.store.operations.length, 2);
});

test('lifecycle writes fail closed when persisted resource or worker bindings diverge from signed manifests', async () => {
  const pool = new MemoryPool();
  const repo = repository(pool);
  const draft = manifest();
  await repo.createDraft({ manifest: draft, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp });
  const originalResource = pool.store.resources[0].resource_id;
  pool.store.resources[0].resource_id = `db:tampered-${randomUUID()}`;
  //

  await assert.rejects(repo.transition({
    deploymentId: draft.deploymentId, nextStatus: 'provisioning', expectedGeneration: 1,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
  }), /invalid or unavailable/);
  assert.equal(pool.store.deployments[0].generation, 1);
  assert.equal(pool.store.operations.length, 1);
  pool.store.resources[0].resource_id = originalResource;

  const originalWorker = pool.store.workers[0].runtime_id;
  pool.store.workers[0].runtime_id = randomUUID();
  await assert.rejects(repo.transition({
    deploymentId: draft.deploymentId, nextStatus: 'provisioning', expectedGeneration: 1,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
  }), /invalid or unavailable/);
  assert.equal(pool.store.deployments[0].generation, 1);
  assert.equal(pool.store.operations.length, 1);
  pool.store.workers[0].runtime_id = originalWorker;

  const accepted = await repo.transition({
    deploymentId: draft.deploymentId, nextStatus: 'provisioning', expectedGeneration: 1,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
  });
  assert.equal(accepted.manifest.status, 'provisioning');
});

test('failed commit rolls back deployment, ownership, event and idempotency records together', async () => {
  const pool = new MemoryPool();
  pool.failBeforeCommit = true;
  const repo = repository(pool);
  const draft = manifest();
  await assert.rejects(repo.createDraft({ manifest: draft, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp }), /simulated commit failure/);
  assert.equal(pool.store.deployments.length, 0);
  assert.equal(pool.store.owners.size, 0);
  assert.equal(pool.store.events.length, 0);
  assert.equal(pool.store.operations.length, 0);
  assert.ok(pool.queryLog.includes('ROLLBACK'));
});

test('repository snapshots trusted manifest keys so caller mutation cannot revoke or replace trust at runtime', async () => {
  const pool = new MemoryPool();
  const mutableTrustInput = new Map([['test-key', publicKey]]);
  const repo = createTenantDeploymentControlPlaneRepository({ pool, signManifestBytes: signer, trustedPublicKeys: mutableTrustInput, activeSigningKeyId: 'test-key' });
  mutableTrustInput.clear();
  const draft = manifest();
  const result = await repo.createDraft({ manifest: draft, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp });
  assert.equal(result.manifest.deploymentId, draft.deploymentId);
});

test('explicit key bootstrap is signed, idempotent, and required before control-plane writes', async () => {
  const pool = new MemoryPool();
  pool.store.signingKeyState = null;
  const repo = repository(pool);
  const draft = manifest();
  await assert.rejects(repo.createDraft({ manifest: draft, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp }), /invalid/);
  const bootstrapInput = {
    pool,
    activeSigningKeyId: 'test-key',
    signManifestBytes: signer,
    trustedPublicKeys,
    operationId: randomUUID(),
    actorId: 'operator:bootstrap',
    occurredAt: stamp,
  };
  assert.deepEqual(await initializeTenantControlPlaneSigningKeyState(bootstrapInput), { activeSigningKeyId: 'test-key', generation: 1, replayed: false });
  assert.deepEqual(await initializeTenantControlPlaneSigningKeyState(bootstrapInput), { activeSigningKeyId: 'test-key', generation: 1, replayed: true });
  const created = await repo.createDraft({ manifest: draft, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp });
  assert.equal(created.manifest.deploymentId, draft.deploymentId);
  assert.deepEqual(pool.store.signingKeyState, { active_key_id: 'test-key', generation: 1 });
  assert.equal(pool.store.signingKeyEvents.length, 1);
  assert.equal(pool.store.signingKeyEvents[0].prior_key_id, null);
  assert.equal(pool.store.signingKeyEvents[0].next_key_id, 'test-key');
  assert.equal(pool.store.signingKeyEvents[0].actor_id, 'operator:bootstrap');
});

test('agency resource-attestation key bootstrap is explicit, signed, and idempotent', async () => {
  const pool = new MemoryPool();
  pool.store.resourceAttestationKeyStates.clear();
  const command = {
    pool, agencyId, activeKeyId: 'synthetic-provisioner',
    signAttestationBytes: async (payload) => ({ signature: sign(null, payload, attestationPrivateKey), keyId: 'synthetic-provisioner' }),
    trustedResourceAttestationKeys, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
  };
  assert.deepEqual(await initializeTenantResourceAttestationKeyState(command), {
    agencyId, activeKeyId: 'synthetic-provisioner', generation: 1, replayed: false,
  });
  assert.deepEqual(await initializeTenantResourceAttestationKeyState(command), {
    agencyId, activeKeyId: 'synthetic-provisioner', generation: 1, replayed: true,
  });
  assert.equal(pool.store.resourceAttestationKeyEvents.length, 1);
  await assert.rejects(initializeTenantResourceAttestationKeyState({ ...command, operationId: randomUUID() }), /invalid or unavailable/);
  assert.equal(pool.store.resourceAttestationKeyEvents.length, 1);
});

test('agency attestation-key rotation is double-signed, durable, replayable, and fences the prior key', async () => {
  const pool = new MemoryPool();
  pool.store.resourceAttestationKeyStates.clear();
  await initializeTenantResourceAttestationKeyState({
    pool, agencyId, activeKeyId: 'synthetic-provisioner',
    signAttestationBytes: async (payload) => ({ signature: sign(null, payload, attestationPrivateKey), keyId: 'synthetic-provisioner' }),
    trustedResourceAttestationKeys, operationId: randomUUID(), actorId: 'operator:bootstrap', occurredAt: stamp,
  });
  const repo = repository(pool);
  const draft = manifest();
  await repo.createDraft({ manifest: draft, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp });
  await repo.transition({
    deploymentId: draft.deploymentId, nextStatus: 'provisioning', expectedGeneration: 1,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
  });
  const operationId = randomUUID();
  const challenge = createTenantResourceAttestationKeyRotationChallenge({
    agencyId, priorKeyId: 'synthetic-provisioner', nextKeyId: 'synthetic-provisioner-v2',
    expectedGeneration: 1, operationId, actorId: 'operator:demo', occurredAt: stamp,
  });
  const rotation = {
    agencyId, priorKeyId: 'synthetic-provisioner', nextKeyId: 'synthetic-provisioner-v2', expectedGeneration: 1,
    operationId, actorId: 'operator:demo', occurredAt: stamp,
    authorizationSignature: sign(null, challenge, attestationPrivateKey),
    nextKeyProofSignature: sign(null, challenge, nextAttestationPrivateKey),
  };
  assert.deepEqual(await repo.rotateResourceAttestationKey(rotation), {
    agencyId, activeKeyId: 'synthetic-provisioner-v2', generation: 2, replayed: false,
  });
  assert.equal((await repo.rotateResourceAttestationKey(rotation)).replayed, true);
  const usage = await repo.readResourceAttestationKeyUsage();
  assert.deepEqual(usage.agencies[0], {
    agencyId, activeKeyId: 'synthetic-provisioner-v2', generation: 2,
    incidents: [],
    keys: [
      { keyId: 'synthetic-provisioner', active: false, lifecycleEvents: 2, readinessEvents: 0 },
      { keyId: 'synthetic-provisioner-v2', active: true, lifecycleEvents: 1, readinessEvents: 0 },
    ],
  });
  const provision = {
    deploymentId: draft.deploymentId, nextStatus: 'provisioned', expectedGeneration: 2,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
  };
  await assert.rejects(repo.transition({
    ...provision, resourceAttestation: resourceAttestation({ ...draft, generation: 3, status: 'provisioned' }),
  }), /invalid or unavailable/);
  const accepted = await repo.transition({
    ...provision,
    resourceAttestation: resourceAttestation({ ...draft, generation: 3, status: 'provisioned' }, stamp, 'synthetic-provisioner-v2', nextAttestationPrivateKey),
  });
  assert.equal(accepted.manifest.status, 'provisioned');
});

test('agency recovery authority records an irreversible cutoff without the compromised key and rejects post-cutoff evidence', async () => {
  const pool = new MemoryPool();
  pool.store.resourceAttestationKeyStates.clear();
  await initializeTenantResourceAttestationKeyState({
    pool, agencyId, activeKeyId: 'synthetic-provisioner',
    signAttestationBytes: async (payload) => ({ signature: sign(null, payload, attestationPrivateKey), keyId: 'synthetic-provisioner' }),
    trustedResourceAttestationKeys, operationId: randomUUID(), actorId: 'operator:bootstrap', occurredAt: stamp,
  });
  let now = Date.parse('2026-11-04T15:01:00.000Z');
  const repo = createTenantDeploymentControlPlaneRepository({
    pool, signManifestBytes: signer, trustedPublicKeys, trustedResourceAttestationKeys,
    trustedResourceAttestationRecoveryKeys,
    resourceAttestationPolicy: { maxAgeMs: 60_000, now: () => now }, activeSigningKeyId: 'test-key',
  });
  const draft = manifest();
  await repo.createDraft({ manifest: draft, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp });
  await repo.transition({
    deploymentId: draft.deploymentId, nextStatus: 'provisioning', expectedGeneration: 1,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
  });
  const incumbent = manifest();
  await repo.createDraft({ manifest: incumbent, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp });
  await repo.transition({ deploymentId: incumbent.deploymentId, nextStatus: 'provisioning', expectedGeneration: 1, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp });
  await repo.transition({
    deploymentId: incumbent.deploymentId, nextStatus: 'provisioned', expectedGeneration: 2,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
    resourceAttestation: resourceAttestation({ ...incumbent, generation: 3, status: 'provisioned' }),
  });
  await repo.transition({ deploymentId: incumbent.deploymentId, nextStatus: 'active', expectedGeneration: 3, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp });
  const eventCountBeforeIncident = pool.store.events.length;
  const beforeCutoff = '2026-11-04T15:00:30.000Z';
  const incidentOperationId = randomUUID();
  const incidentChallenge = createTenantResourceAttestationKeyIncidentChallenge({
    agencyId, keyId: 'synthetic-provisioner', effectiveAt: beforeCutoff,
    recoveryKeyId: 'synthetic-recovery', operationId: incidentOperationId,
    actorId: 'security:incident-response', occurredAt: '2026-11-04T15:01:00.000Z',
  });
  const incidentCommand = {
    agencyId, keyId: 'synthetic-provisioner', effectiveAt: beforeCutoff,
    recoveryKeyId: 'synthetic-recovery', operationId: incidentOperationId,
    actorId: 'security:incident-response', occurredAt: '2026-11-04T15:01:00.000Z',
    recoverySignature: sign(null, incidentChallenge, recoveryPrivateKey),
  };
  assert.deepEqual(await repo.recordResourceAttestationKeyCompromise(incidentCommand), {
    agencyId, keyId: 'synthetic-provisioner', effectiveAt: beforeCutoff,
    recoveryKeyId: 'synthetic-recovery', replayed: false,
  });
  assert.equal((await repo.recordResourceAttestationKeyCompromise(incidentCommand)).replayed, true);
  const futureCutoff = '2026-11-04T15:01:30.000Z';
  const futureOperationId = randomUUID();
  const futureChallenge = createTenantResourceAttestationKeyIncidentChallenge({
    agencyId, keyId: 'synthetic-provisioner-v2', effectiveAt: futureCutoff,
    recoveryKeyId: 'synthetic-recovery', operationId: futureOperationId,
    actorId: 'security:incident-response', occurredAt: '2026-11-04T15:02:00.000Z',
  });
  await assert.rejects(repo.recordResourceAttestationKeyCompromise({
    agencyId, keyId: 'synthetic-provisioner-v2', effectiveAt: futureCutoff,
    recoveryKeyId: 'synthetic-recovery', operationId: futureOperationId,
    actorId: 'security:incident-response', occurredAt: '2026-11-04T15:02:00.000Z',
    recoverySignature: sign(null, futureChallenge, recoveryPrivateKey),
  }), /invalid or unavailable/);
  assert.equal(pool.store.events.length, eventCountBeforeIncident, 'incident recording must not rewrite or append deployment history');
  const inventory = await repo.readResourceAttestationKeyUsage();
  assert.deepEqual(inventory.agencies[0].incidents, [{
    keyId: 'synthetic-provisioner', effectiveAt: beforeCutoff, recoveryKeyId: 'synthetic-recovery',
    actorId: 'security:incident-response', occurredAt: '2026-11-04T15:01:00.000Z',
  }]);
  await assert.rejects(repo.readDeployment({ agencyId, runtimeId: incumbent.runtimeId }), /invalid or unavailable/,
    'an active runtime without post-cutoff evidence must not be issued again');

  const provision = {
    deploymentId: draft.deploymentId, nextStatus: 'provisioned', expectedGeneration: 2,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: '2026-11-04T15:01:00.000Z',
  };
  const preCutoffAttestation = resourceAttestation({ ...draft, generation: 3, status: 'provisioned' }, stamp);
  assert.equal((await repo.transition({ ...provision, resourceAttestation: preCutoffAttestation })).manifest.status, 'provisioned');
  const postCutoffAttestation = resourceAttestation({ ...draft, generation: 4, status: 'active' }, '2026-11-04T15:00:31.000Z');
  await assert.rejects(repo.transition({
    deploymentId: draft.deploymentId, nextStatus: 'active', expectedGeneration: 3,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: '2026-11-04T15:01:00.000Z',
    resourceAttestation: postCutoffAttestation,
  }), /invalid or unavailable/);
  const recoveryOperationId = randomUUID();
  const recoveryChallenge = createTenantResourceAttestationKeyRecoveryChallenge({
    agencyId, compromisedKeyId: 'synthetic-provisioner', nextKeyId: 'synthetic-provisioner-v3',
    recoveryKeyId: 'synthetic-recovery', expectedGeneration: 1,
    operationId: recoveryOperationId, actorId: 'security:key-recovery', occurredAt: '2026-11-04T15:01:00.000Z',
  });
  const recoveryCommand = {
    agencyId, compromisedKeyId: 'synthetic-provisioner', nextKeyId: 'synthetic-provisioner-v3',
    recoveryKeyId: 'synthetic-recovery', expectedGeneration: 1,
    operationId: recoveryOperationId, actorId: 'security:key-recovery', occurredAt: '2026-11-04T15:01:00.000Z',
    recoverySignature: sign(null, recoveryChallenge, recoveryPrivateKey),
    nextKeyProofSignature: sign(null, recoveryChallenge, recoveredAttestationPrivateKey),
  };
  await assert.rejects(repo.recoverResourceAttestationKey({
    ...recoveryCommand, recoverySignature: sign(null, recoveryChallenge, attestationPrivateKey),
  }), /invalid or unavailable/, 'the compromised key cannot authorize its own replacement');
  assert.deepEqual(await repo.recoverResourceAttestationKey(recoveryCommand), {
    agencyId, activeKeyId: 'synthetic-provisioner-v3', generation: 2, replayed: false,
  });
  assert.equal((await repo.recoverResourceAttestationKey(recoveryCommand)).replayed, true);
  assert.equal((await repo.readResourceAttestationKeyUsage()).agencies[0].incidents[0].keyId, 'synthetic-provisioner');
  const restored = await repo.promote({
    agencyId, deploymentId: draft.deploymentId, expectedGeneration: 3,
    priorDeploymentId: incumbent.deploymentId, priorExpectedGeneration: 4,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: '2026-11-04T15:01:00.000Z',
    resourceAttestation: resourceAttestation({ ...draft, generation: 4, status: 'active' }, '2026-11-04T15:01:00.000Z', 'synthetic-provisioner-v3', recoveredAttestationPrivateKey),
  });
  assert.equal(restored.manifest.status, 'active');
  const activeEnvelope = await repo.readDeployment({ agencyId, runtimeId: draft.runtimeId });
  assert.equal(verifyTenantDeploymentManifestEnvelope({ ...activeEnvelope, trustedPublicKeys }).manifest.deploymentId, draft.deploymentId);
  await assert.rejects(repo.recordResourceAttestationKeyCompromise({ ...incidentCommand, operationId: randomUUID() }), /invalid or unavailable/);
  assert.equal(pool.store.resourceAttestationKeyIncidents.length, 1, 'a key cutoff cannot be overwritten with a second operation');
});

test('signing-key rotation keeps the old key for history while all new manifests use the active key', async () => {
  const pool = new MemoryPool();
  const nextPair = generateKeyPairSync('ed25519');
  const nextKeys = new Map([['test-key', publicKey], ['test-key-v2', nextPair.publicKey]]);
  const oldRepo = createTenantDeploymentControlPlaneRepository({ pool, signManifestBytes: signer, trustedPublicKeys: nextKeys, activeSigningKeyId: 'test-key' });
  const draft = manifest();
  await oldRepo.createDraft({ manifest: draft, operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp });
  const oldRecord = pool.store.deployments[0];
  assert.equal(oldRecord.manifest_key_id, 'test-key');

  const operationId = randomUUID();
  const rotationChallenge = createTenantSigningKeyRotationChallenge({
    priorKeyId: 'test-key', nextKeyId: 'test-key-v2', expectedGeneration: 1,
    operationId, actorId: 'operator:demo', occurredAt: stamp,
  });
  const rotation = await oldRepo.rotateSigningKey({
    nextSigningKeyId: 'test-key-v2', expectedGeneration: 1, operationId,
    actorId: 'operator:demo', occurredAt: stamp,
    authorizationSignature: sign(null, rotationChallenge, privateKey),
    nextKeyProofSignature: sign(null, rotationChallenge, nextPair.privateKey),
  });
  assert.deepEqual(rotation, { activeSigningKeyId: 'test-key-v2', generation: 2, replayed: false });
  assert.equal((await oldRepo.rotateSigningKey({
    nextSigningKeyId: 'test-key-v2', expectedGeneration: 1, operationId,
    actorId: 'operator:demo', occurredAt: stamp,
    authorizationSignature: sign(null, rotationChallenge, privateKey),
    nextKeyProofSignature: sign(null, rotationChallenge, nextPair.privateKey),
  })).replayed, true);

  await assert.rejects(oldRepo.transition({
    deploymentId: draft.deploymentId, nextStatus: 'provisioning', expectedGeneration: 1,
    operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp,
  }), /invalid/);

  const nextSigner = async (payload) => ({ signature: sign(null, payload, nextPair.privateKey), keyId: 'test-key-v2' });
  const rotated = createTenantDeploymentControlPlaneRepository({
    pool,
    signManifestBytes: nextSigner,
    trustedPublicKeys: nextKeys,
    activeSigningKeyId: 'test-key-v2',
  });

  const provisioning = await rotated.transition({
    deploymentId: draft.deploymentId,
    nextStatus: 'provisioning',
    expectedGeneration: 1,
    operationId: randomUUID(),
    actorId: 'operator:demo',
    occurredAt: stamp,
  });
  assert.equal(provisioning.envelope.keyId, 'test-key-v2');
  assert.equal(verifyTenantDeploymentManifestEnvelope({ ...provisioning.envelope, trustedPublicKeys: nextKeys }).manifest.status, 'provisioning');
  assert.equal(pool.store.operations[0].result_key_id, 'test-key', 'historical signed operation remains unchanged');
  assert.equal(pool.store.deployments[0].manifest_key_id, 'test-key-v2');
});

test('active signing key is mandatory and a signer cannot silently continue using a retired key', async () => {
  const pool = new MemoryPool();
  assert.throws(() => createTenantDeploymentControlPlaneRepository({ pool, signManifestBytes: signer, trustedPublicKeys }));
  const nextPair = generateKeyPairSync('ed25519');
  const bothKeys = new Map([['test-key', publicKey], ['test-key-v2', nextPair.publicKey]]);
  pool.store.signingKeyState = { active_key_id: 'test-key-v2', generation: 2 };
  const incorrectlyStillOld = createTenantDeploymentControlPlaneRepository({
    pool,
    signManifestBytes: signer,
    trustedPublicKeys: bothKeys,
    activeSigningKeyId: 'test-key-v2',
  });
  await assert.rejects(incorrectlyStillOld.createDraft({ manifest: manifest(), operationId: randomUUID(), actorId: 'operator:demo', occurredAt: stamp }), /invalid/);
  assert.equal(pool.store.deployments.length, 0);
  assert.ok(pool.queryLog.includes('ROLLBACK'));
});
