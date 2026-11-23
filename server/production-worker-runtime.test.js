import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import {
  assertProductionWorkerRegistered,
  createProductionWorkerComposition,
  createProductionWorkerRegistry,
  installProductionWorkerShutdownHandlers,
  parseProductionWorkerConfig,
  resolveProductionWorkerComposition,
  runRegisteredProductionWorker,
  PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS,
} from './production-worker-runtime.js';
import { productionMaintenanceWorkerRegistries } from './maintenance/production-maintenance-worker-registry.js';
import { parseProductionMaintenanceWorkerKind, runProductionMaintenanceWorkerProcess } from './maintenance/production-maintenance-worker-process.js';
import { runProductionBackupRestoreSessionReconciliationWorker } from './maintenance/backup-restore-session-reconciliation-worker-production.js';
import { productionDocumentScannerWorkerRegistry } from './documents/scanner-worker-production-registry.js';
import { productionPolicyExtractionWorkerRegistry } from './documents/policy-extraction-worker-production-registry.js';
import { productionClaimExportWorkerRegistry } from './exports/claim-export-worker-production-registry.js';
import { productionPortalDeliveryWorkerRegistry } from './notifications/portal-delivery-worker-production-registry.js';
import { productionAutomationScheduleWorkerRegistry } from './automation/automation-schedule-worker-production-registry.js';
import { productionProviderSyncWorkerRegistry } from './imports/provider-sync-worker-production-registry.js';
import { PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS } from './runtime-lease-policy.js';
import { formatProductionPortalDeliveryStatus } from './notifications/portal-delivery-worker-production.js';
import { formatProductionPolicyExtractionStatus } from './documents/policy-extraction-worker-production.js';
import { formatProductionClaimExportStatus } from './exports/claim-export-worker-production.js';
import { runProductionDocumentScannerWorker } from './documents/scanner-worker-production.js';
import { runProductionPolicyExtractionWorker } from './documents/policy-extraction-worker-production.js';
import { runProductionClaimExportWorker } from './exports/claim-export-worker-production.js';
import { runProductionPortalDeliveryWorker } from './notifications/portal-delivery-worker-production.js';
import { runProductionAutomationScheduleWorker } from './automation/automation-schedule-worker-production.js';
import { runProductionProviderSyncWorker } from './imports/provider-sync-worker-production.js';
import { formatProductionWorkerObservation } from './production-worker-observation.js';
import { PortalDeliveryWorkerRestartRequiredError } from './notifications/portal-delivery-provider-error.js';
import { createEncryptedProviderCheckpoint } from './imports/provider-cursor-repository.js';
import { stageProviderImportReviewProposal } from './imports/provider-import-review-repository.js';
import { runProviderSyncPage } from './imports/provider-sync-cycle.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const releaseId = 'ocs-2026.11.04+test';
const tenantPublicOrigin = 'https://tenant.example.invalid';
const workerRuntimeIds = {
  'document-scanner': '51111111-1111-4111-8111-111111111111',
  'policy-extraction': '61111111-1111-4111-8111-111111111111',
  'claim-export': '71111111-1111-4111-8111-111111111111',
  'portal-delivery': '81111111-1111-4111-8111-111111111111',
  'automation-schedule': '91111111-1111-4111-8111-111111111111',
  'provider-sync': 'a8111111-1111-4111-8111-111111111111',
  'idempotency-retention': 'b1111111-1111-4111-8111-111111111111',
  'rate-limit-retention': 'c1111111-1111-4111-8111-111111111111',
  'policy-job-retention': 'd1111111-1111-4111-8111-111111111111',
  'oidc-login-transaction-retention': 'e1111111-1111-4111-8111-111111111111',
  'claim-export-retention': 'f2111111-1111-4111-8111-111111111111',
  'contact-challenge-expiry': 'f3111111-1111-4111-8111-111111111111',
  'backup-restore-session-reconciliation': 'a7111111-1111-4111-8111-111111111111',
};
const workerManifestFields = {
  'document-scanner': 'documentScanner', 'policy-extraction': 'policyExtraction',
  'claim-export': 'claimExport', 'portal-delivery': 'portalDelivery',
  'automation-schedule': 'automationSchedule',
  'provider-sync': 'providerSync',
  'idempotency-retention': 'idempotencyRetention',
  'rate-limit-retention': 'rateLimitRetention',
  'policy-job-retention': 'policyJobRetention',
  'oidc-login-transaction-retention': 'oidcLoginTransactionRetention',
  'claim-export-retention': 'claimExportRetention',
  'contact-challenge-expiry': 'contactChallengeExpiry',
  'backup-restore-session-reconciliation': 'backupRestoreSessionReconciliation',
};
const workerManifestKeys = generateKeyPairSync('ed25519');
function workerEnv(workerKind, enabledKey, compositionKey, compositionId = `ocs-${workerKind}-synthetic-v1`) {
  const lease = PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS[workerKind];
  return {
    OCS_RUNTIME: 'production', OCS_AGENCY_ID: agencyId, OCS_WORKER_RUNTIME_ID: workerRuntimeIds[workerKind],
    OCS_RELEASE_ID: releaseId, OCS_TENANT_PUBLIC_ORIGIN: tenantPublicOrigin,
    [lease.ttlMs]: '900', [lease.heartbeatMs]: '200',
    [enabledKey]: '1', [compositionKey]: compositionId,
  };
}
function workerManifestDependencies(workerKind, { wrongWorkerId = false, wrongLeasePolicy = false, wrongLeaseDeploymentGeneration = false } = {}) {
  const schemaVersion = workerKind === 'provider-sync' ? 6 : 3;
  const scannerUpdater = schemaVersion === 6 ? generateKeyPairSync('ed25519') : null;
  const manifest = {
    schemaVersion, deploymentId: '41111111-1111-4111-8111-111111111111', agencyId,
    generation: 1, status: 'active', runtimeId: '31111111-1111-4111-8111-111111111111',
    publicOrigin: tenantPublicOrigin, releaseId,
    resourceBindings: { database: 'db:worker-test', objectStorage: 'objects:worker-test', encryptionKeys: 'keys:worker-test', workerQueue: 'queue:worker-test', backups: 'backup:worker-test' },
    workerRuntimeIds: {
      documentScanner: wrongWorkerId && workerKind === 'document-scanner' ? 'f1111111-1111-4111-8111-111111111111' : workerRuntimeIds['document-scanner'],
      policyExtraction: wrongWorkerId && workerKind === 'policy-extraction' ? 'f1111111-1111-4111-8111-111111111111' : workerRuntimeIds['policy-extraction'],
      claimExport: wrongWorkerId && workerKind === 'claim-export' ? 'f1111111-1111-4111-8111-111111111111' : workerRuntimeIds['claim-export'],
      portalDelivery: wrongWorkerId && workerKind === 'portal-delivery' ? 'f1111111-1111-4111-8111-111111111111' : workerRuntimeIds['portal-delivery'],
      automationSchedule: wrongWorkerId && workerKind === 'automation-schedule' ? 'f1111111-1111-4111-8111-111111111111' : workerRuntimeIds['automation-schedule'],
      ...(schemaVersion === 6 ? { providerSync: wrongWorkerId ? 'f1111111-1111-4111-8111-111111111111' : workerRuntimeIds['provider-sync'] } : {}),
      backup: 'a1111111-1111-4111-8111-111111111111',
      idempotencyRetention: wrongWorkerId && workerKind === 'idempotency-retention' ? 'f1111111-1111-4111-8111-111111111111' : workerRuntimeIds['idempotency-retention'],
      rateLimitRetention: wrongWorkerId && workerKind === 'rate-limit-retention' ? 'f1111111-1111-4111-8111-111111111111' : workerRuntimeIds['rate-limit-retention'],
      policyJobRetention: wrongWorkerId && workerKind === 'policy-job-retention' ? 'f1111111-1111-4111-8111-111111111111' : workerRuntimeIds['policy-job-retention'],
      oidcLoginTransactionRetention: wrongWorkerId && workerKind === 'oidc-login-transaction-retention' ? 'f1111111-1111-4111-8111-111111111111' : workerRuntimeIds['oidc-login-transaction-retention'],
      claimExportRetention: wrongWorkerId && workerKind === 'claim-export-retention' ? 'f1111111-1111-4111-8111-111111111111' : workerRuntimeIds['claim-export-retention'],
      contactChallengeExpiry: wrongWorkerId && workerKind === 'contact-challenge-expiry' ? 'f1111111-1111-4111-8111-111111111111' : workerRuntimeIds['contact-challenge-expiry'],
      backupRestoreSessionReconciliation: wrongWorkerId && workerKind === 'backup-restore-session-reconciliation' ? 'f1111111-1111-4111-8111-111111111111' : workerRuntimeIds['backup-restore-session-reconciliation'],
    },
    workerLeasePolicies: Object.fromEntries(['documentScanner','policyExtraction','claimExport','portalDelivery','automationSchedule','backup','idempotencyRetention','rateLimitRetention','policyJobRetention','oidcLoginTransactionRetention','claimExportRetention','contactChallengeExpiry','backupRestoreSessionReconciliation', ...(schemaVersion === 6 ? ['providerSync'] : [])].map((field) => [field, wrongLeasePolicy && field === workerManifestFields[workerKind] ? { ttlMs: 600, heartbeatMs: 200 } : { ttlMs: 900, heartbeatMs: 200 }])),
    ...(schemaVersion === 6 ? {
      apiRuntimeLeasePolicy: { ttlMs: 30000, heartbeatMs: 5000 },
      scannerSignatureProvenance: { publicKeys: [{ keyId: 'synthetic-updater', publicKeyPem: scannerUpdater.publicKey.export({ type: 'spki', format: 'pem' }) }] },
    } : {}),
  };
  const payload = Buffer.from(JSON.stringify(manifest));
  return {
    tenantDeploymentProvider: {
      kind: 'tenant-deployment-manifest-provider',
      async readDeployment({ agencyId: requestedAgency, workerKind: requestedKind, workerRuntimeId }) {
        assert.equal(requestedAgency, agencyId);
        assert.equal(requestedKind, workerKind);
        assert.equal(workerRuntimeId, workerRuntimeIds[workerKind]);
        return { payload, signature: sign(null, payload, workerManifestKeys.privateKey), keyId: 'worker-manifest-v1' };
      },
    },
    runtimeLeaseProvider: {
      kind: 'ocs-runtime-lease-provider',
    async acquire({ agencyId: requestedAgency, deploymentId, workerKind: requestedKind, workerRuntimeId, deploymentGeneration, leaseDurationMs }) {
        assert.equal(requestedAgency, agencyId);
        assert.equal(requestedKind, workerKind);
        assert.equal(workerRuntimeId, workerRuntimeIds[workerKind]);
      return { leaseId: randomUUID(), agencyId: requestedAgency, deploymentId, workerKind: requestedKind, workerRuntimeId,
        deploymentGeneration: wrongLeaseDeploymentGeneration ? deploymentGeneration + 1 : deploymentGeneration,
        generation: 1, leaseDurationMs };
      },
      async renew(lease) { return { ...lease, generation: lease.generation + 1 }; },
      async release() { return { released: true }; },
    },
    trustedTenantManifestPublicKeys: new Map([['worker-manifest-v1', workerManifestKeys.publicKey]]),
  };
}

const workerConfigs = [
  ['document-scanner', 'OCS_SCANNER_WORKER_ENABLED', 'OCS_SCANNER_WORKER_COMPOSITION_ID'],
  ['policy-extraction', 'OCS_POLICY_EXTRACTION_WORKER_ENABLED', 'OCS_POLICY_EXTRACTION_WORKER_COMPOSITION_ID'],
  ['claim-export', 'OCS_CLAIM_EXPORT_WORKER_ENABLED', 'OCS_CLAIM_EXPORT_WORKER_COMPOSITION_ID'],
  ['portal-delivery', 'OCS_PORTAL_DELIVERY_WORKER_ENABLED', 'OCS_PORTAL_DELIVERY_WORKER_COMPOSITION_ID'],
  ['automation-schedule', 'OCS_AUTOMATION_SCHEDULE_WORKER_ENABLED', 'OCS_AUTOMATION_SCHEDULE_WORKER_COMPOSITION_ID'],
  ['provider-sync', 'OCS_PROVIDER_SYNC_WORKER_ENABLED', 'OCS_PROVIDER_SYNC_WORKER_COMPOSITION_ID'],
];

const productionRegistries = [
  ['document-scanner', workerConfigs[0], productionDocumentScannerWorkerRegistry],
  ['policy-extraction', workerConfigs[1], productionPolicyExtractionWorkerRegistry],
  ['claim-export', workerConfigs[2], productionClaimExportWorkerRegistry],
  ['portal-delivery', workerConfigs[3], productionPortalDeliveryWorkerRegistry],
  ['automation-schedule', workerConfigs[4], productionAutomationScheduleWorkerRegistry],
  ['provider-sync', workerConfigs[5], productionProviderSyncWorkerRegistry],
];
const productionWorkerEntrypoints = [
  ['document-scanner', runProductionDocumentScannerWorker, workerConfigs[0]],
  ['policy-extraction', runProductionPolicyExtractionWorker, workerConfigs[1]],
  ['claim-export', runProductionClaimExportWorker, workerConfigs[2]],
  ['portal-delivery', runProductionPortalDeliveryWorker, workerConfigs[3]],
  ['automation-schedule', runProductionAutomationScheduleWorker, workerConfigs[4]],
  ['provider-sync', runProductionProviderSyncWorker, workerConfigs[5]],
  ['backup-restore-session-reconciliation', runProductionBackupRestoreSessionReconciliationWorker, null],
];

test('production worker entrypoints forward their signed manifest and runtime lease providers', async () => {
  for (const [workerKind, run, selectedConfig] of productionWorkerEntrypoints) {
    const enabledKey = selectedConfig?.[1] ?? PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS[workerKind][4];
    const compositionKey = selectedConfig?.[2] ?? PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS[workerKind][5];
    const env = workerEnv(workerKind, enabledKey, compositionKey, `ocs-${workerKind}-entrypoint-v1`);
    const dependencies = workerManifestDependencies(workerKind);
    let closed = false;
    let observationOutput = '';
    const supervisedEvents = [];
    const registry = createProductionWorkerRegistry({ workerKind, factories: {
      [env[compositionKey]]: async () => createProductionWorkerComposition({
        workerKind,
        run: async ({ onResult, onError }) => {
          if (workerKind === 'backup-restore-session-reconciliation') {
            onResult({ status: 'completed', examined: 3, removed: 2, durationMs: 7 });
            onError({ status: 'failed', code: 'UNSPECIFIED', durationMs: 2 });
          }
          return { status: 'stopped', processed: 0 };
        },
        close: async () => { closed = true; },
      }),
    } });
    const result = await run({
      env, registry, ...dependencies,
      ...(workerKind === 'backup-restore-session-reconciliation'
        ? { onResult: (event) => supervisedEvents.push(event), onError: (event) => supervisedEvents.push(event) }
        : {}),
      ...(workerKind === 'backup-restore-session-reconciliation'
        ? { stdout: { write(value) { observationOutput += value; } }, stderr: { write(value) { observationOutput += value; } } }
        : {}),
    });
    assert.equal(result.status, 'stopped', `${workerKind} forwards both deployment and lease dependencies`);
    assert.equal(closed, true, `${workerKind} closes its prepared composition`);
    if (workerKind === 'backup-restore-session-reconciliation') {
      const events = observationOutput.trim().split('\n').map((line) => JSON.parse(line));
      assert.deepEqual(events.map(({ status }) => status), ['started', 'completed', 'failed', 'stopped']);
      assert.equal(Object.hasOwn(events[1], 'affectedCount'), false);
      assert.equal(events[1].durationMs, 7);
      assert.equal(events[2].code, 'UNSPECIFIED');
      assert.equal(events[2].durationMs, 2);
      assert.deepEqual(supervisedEvents.map(({ status }) => status), ['completed', 'failed'], 'logging preserves supervisor callbacks');
      assert.equal(supervisedEvents[0].removed, 2, 'the injected supervisor still receives the private cycle count');
      assert.doesNotMatch(observationOutput, /agencyId|deploymentId|databaseResourceId|sessionId|artifactId/i);
    }
  }
});

test('every production maintenance kind has a closed CLI selector and minimized supervised process wrapper', async () => {
  for (const workerKind of Object.keys(PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS)) {
    assert.equal(parseProductionMaintenanceWorkerKind([workerKind]), workerKind);
    assert.throws(() => parseProductionMaintenanceWorkerKind(['../../server/app.js']));
    const [enabledKey, compositionKey] = PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS[workerKind].slice(-2);
    const env = workerEnv(workerKind, enabledKey, compositionKey, `ocs-${workerKind}-observer-test-v1`);
    const dependencies = workerManifestDependencies(workerKind);
    const registry = createProductionWorkerRegistry({ workerKind, factories: {
      [env[compositionKey]]: async () => createProductionWorkerComposition({
        workerKind,
        run: async ({ onResult, onError }) => {
          onResult({ status: 'completed', removed: 3, expired: 3, durationMs: 11 });
          onError({ status: 'failed', code: 'UNSPECIFIED', durationMs: 2 });
          return { status: 'stopped' };
        },
        close: async () => {},
      }),
    } });
    let output = '';
    const supervised = [];
    await runProductionMaintenanceWorkerProcess({
      workerKind, env, registry, ...dependencies,
      stdout: { write(value) { output += value; } }, stderr: { write(value) { output += value; } },
      onResult: (event) => supervised.push(event), onError: (event) => supervised.push(event),
    });
    const events = output.trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(events.map(({ status }) => status), ['started', 'completed', 'failed', 'stopped'], workerKind);
    assert.equal(Object.hasOwn(events[1], 'affectedCount'), false, workerKind);
    assert.equal(events[1].durationMs, 11, workerKind);
    assert.equal(events[2].code, 'UNSPECIFIED', workerKind);
    assert.equal(events[2].durationMs, 2, workerKind);
    assert.deepEqual(supervised.map(({ status }) => status), ['completed', 'failed'], workerKind);
    assert.equal(supervised[0].removed, 3, `${workerKind} keeps the exact cycle count for its explicitly injected supervisor`);
    assert.doesNotMatch(output, /agencyId|deploymentId|databaseResourceId|sessionId|artifactId|secret/i, workerKind);
  }
});

test('provider-sync synthetic composition runs under signed manifest and lease, stages human review, and never applies claims', async () => {
  const [workerKind, enabledKey, compositionKey] = workerConfigs.find(([kind]) => kind === 'provider-sync');
  const compositionId = 'ocs-provider-sync-synthetic-e2e-v1';
  const env = workerEnv(workerKind, enabledKey, compositionKey, compositionId);
  const now = new Date('2026-11-08T12:00:00.000Z');
  const keyRing = { activeKeyId: 'synthetic-key-v1', keys: new Map([['synthetic-key-v1', randomBytes(32)]]) };
  const state = { checkpoint: null, sourceStatus: null, drafts: [] };
  const lifecycle = [];
  const queryState = async (target, sql, parameters) => {
    if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };
    if (sql.includes('FROM public.provider_import_field_mappings')) return { rows: [] };
    if (sql.includes('FROM public.agency_custom_fields')) return { rows: [] };
    if (sql.startsWith('INSERT INTO provider_import_sync_checkpoints')) {
      const [agencyId, source, cursorKeyId, cursorEnvelope, cursorExpiresAt, updatedAt] = parameters;
      target.checkpoint = { agencyId, source, status: 'ready', cursorKeyId, cursorEnvelope: Buffer.from(cursorEnvelope), cursorExpiresAt, version: 1, snapshotGeneration: 1, pageCount: 0, consecutiveFailures: 0, retryExhausted: false, nextRetryAt: null, updatedAt };
      return { rows: [target.checkpoint] };
    }
    if (sql.startsWith('SELECT') && (sql.includes('FROM provider_import_sync_checkpoints')||sql.includes('FROM public.provider_import_sync_checkpoints'))) {
      return { rows: target.checkpoint ? [{ ...target.checkpoint, cursorEnvelope: Buffer.from(target.checkpoint.cursorEnvelope) }] : [] };
    }
    if (sql.startsWith('SELECT') && sql.includes('FROM public.provider_import_source_status')) return { rows: target.sourceStatus ? [{ status: target.sourceStatus.status, checkpointVersion: target.sourceStatus.checkpointVersion, snapshotGeneration: target.sourceStatus.snapshotGeneration }] : [] };
    if (sql.startsWith('SELECT') && sql.includes('FROM public.provider_import_sync_restart_requests')) return { rows: [] };
    if (sql.startsWith('UPDATE provider_import_sync_checkpoints')) {
      const [agencyId, source, version, cursorKeyId, cursorEnvelope, cursorExpiresAt, updatedAt] = parameters;
      if (!target.checkpoint || target.checkpoint.agencyId !== agencyId || target.checkpoint.source !== source || target.checkpoint.version !== version) return { rows: [] };
      target.checkpoint = { ...target.checkpoint, cursorKeyId, cursorEnvelope: Buffer.from(cursorEnvelope), cursorExpiresAt, version: version + 1, pageCount: target.checkpoint.pageCount + 1, updatedAt };
      lifecycle.push('checkpoint-advanced');
      return { rows: [target.checkpoint] };
    }
    if (sql.includes('INSERT INTO public.provider_import_source_status')) {
      const [agencyId, source, status, updatedAt, checkpointVersion, snapshotGeneration] = parameters;
      target.sourceStatus = { agencyId, source, status, sourceChangedAt: status === 'source_changed' ? updatedAt : target.sourceStatus?.sourceChangedAt ?? null, checkpointVersion, snapshotGeneration,
        attemptCount: target.sourceStatus?.attemptCount ?? 0, lastAttemptId: target.sourceStatus?.lastAttemptId ?? null,
        lastAttemptStartedAt: target.sourceStatus?.lastAttemptStartedAt ?? null, lastAttemptFinishedAt: target.sourceStatus?.lastAttemptFinishedAt ?? null,
        lastAttemptResult: target.sourceStatus?.lastAttemptResult ?? 'never_run', updatedAt };
      return { rows: [target.sourceStatus] };
    }
    if (sql.startsWith('UPDATE public.provider_import_source_status') && sql.includes('SET attempt_count=')) {
      const [agencyId, source, checkpointVersion, attemptId, startedAt, snapshotGeneration] = parameters;
      if (!target.sourceStatus || target.sourceStatus.agencyId !== agencyId || target.sourceStatus.source !== source
        || target.sourceStatus.checkpointVersion !== checkpointVersion || target.sourceStatus.snapshotGeneration !== snapshotGeneration) return { rows: [] };
      target.sourceStatus = { ...target.sourceStatus, attemptCount: target.sourceStatus.attemptCount + 1, lastAttemptId: attemptId,
        lastAttemptStartedAt: startedAt, lastAttemptFinishedAt: null, lastAttemptResult: 'running', updatedAt: startedAt };
      return { rows: [{ attemptId, attemptCount: target.sourceStatus.attemptCount, startedAt, result: 'running' }] };
    }
    if (sql.startsWith('UPDATE public.provider_import_source_status') && sql.includes('SET last_attempt_result=')) {
      const [agencyId, source, attemptId, result, finishedAt] = parameters;
      if (!target.sourceStatus || target.sourceStatus.agencyId !== agencyId || target.sourceStatus.source !== source
        || target.sourceStatus.lastAttemptId !== attemptId || target.sourceStatus.lastAttemptResult !== 'running') return { rows: [] };
      target.sourceStatus = { ...target.sourceStatus, lastAttemptResult: result, lastAttemptFinishedAt: finishedAt, updatedAt: finishedAt };
      return { rows: [{ attemptId, result, finishedAt }] };
    }
    if (sql.startsWith('UPDATE public.provider_import_source_status')) return { rows: [] };
    if (sql.startsWith('UPDATE public.provider_import_sync_restart_requests')) return { rows: [] };
    if (sql.includes('INSERT INTO public.provider_import_review_proposals')) {
      const [agencyId, source, pageKey, checkpointVersion, snapshotGeneration, workerRuntimeId, items, itemCount, payloadHash] = parameters;
      const parsed = JSON.parse(items);
      if (!target.drafts.some((draft) => draft.pageKey === pageKey)) target.drafts.push({ agencyId, source, pageKey, checkpointVersion, snapshotGeneration, workerRuntimeId, items: parsed, itemCount, payloadHash: Buffer.from(payloadHash), status: 'pending_review', claimsApplied: false, id: randomUUID(), createdAt: new Date(now) });
      lifecycle.push('draft-staged');
      const draft = target.drafts.find((value) => value.pageKey === pageKey);
      return { rows: [{ id: draft.id, itemCount: draft.itemCount, createdAt: draft.createdAt }] };
    }
    if (sql.includes('FROM public.provider_import_review_proposals') && sql.startsWith('SELECT id,checkpoint_version')) {
      const draft = target.drafts.find((value) => value.agencyId === parameters[0] && value.source === parameters[1] && value.pageKey === parameters[2]);
      return { rows: draft ? [{ id: draft.id, checkpointVersion: draft.checkpointVersion, snapshotGeneration:draft.snapshotGeneration, itemCount: draft.itemCount, payloadHash: Buffer.from(draft.payloadHash), createdAt: draft.createdAt }] : [] };
    }
    throw new Error('Unexpected synthetic provider-sync database statement.');
  };
  const copyState = (value) => ({ checkpoint: value.checkpoint ? { ...value.checkpoint, cursorEnvelope: Buffer.from(value.checkpoint.cursorEnvelope) } : null, sourceStatus: value.sourceStatus ? { ...value.sourceStatus } : null, drafts: structuredClone(value.drafts) });
  const database = {
    async query(sql, parameters) { return queryState(state, sql, parameters); },
    async withTenantTransaction(operation) {
      const staged = copyState(state);
      const result = await operation({ query: (sql, parameters) => queryState(staged, sql, parameters) });
      state.checkpoint = staged.checkpoint;
      state.sourceStatus = staged.sourceStatus;
      state.drafts = staged.drafts;
      return result;
    },
  };
  await createEncryptedProviderCheckpoint({ database, agencyId, source: 'ClaimWizard', cursor: 'synthetic-page-1', cursorExpiresAt: '2026-11-08T13:00:00.000Z', keyRing, now });

  const registry = createProductionWorkerRegistry({ workerKind, factories: {
    [compositionId]: async ({ tenantDeployment }) => {
      assert.equal(tenantDeployment.manifest.schemaVersion, 6);
      assert.equal(tenantDeployment.manifest.workerRuntimeIds.providerSync, workerRuntimeIds[workerKind]);
          const runtimeId = workerRuntimeIds[workerKind];
          return createProductionWorkerComposition({
        workerKind,
        async run({ signal }) {
          lifecycle.push('cycle-started');
          const result = await runProviderSyncPage({
            agencyId, source: 'ClaimWizard', database, keyRing,
            adapter: { async readPage(request) {
              lifecycle.push(`adapter:${request.accessMode}`);
              return { items: [{ sourceRecordId: 'synthetic-claim-17', sourceVersion: 'rev-17', lossType: 'wind', customerName: 'Demo Client', email: 'must-be-dropped@example.invalid' }], nextCursor: 'synthetic-page-2', cursorExpiresAt: '2026-11-08T13:00:00.000Z' };
            } },
            commitPage: async ({ database: transaction, source, expectedVersion, snapshotGeneration, pageKey, items }) => {
              await stageProviderImportReviewProposal({ database: transaction, agencyId, source, pageKey, checkpointVersion: expectedVersion, snapshotGeneration, workerRuntimeId: runtimeId, items });
            },
            signal, now,
          });
          return { status: result.status, processed: 1 };
        },
        async close() { lifecycle.push('composition-closed'); },
      });
    },
  } });
  const dependencies = workerManifestDependencies(workerKind);
  const release = dependencies.runtimeLeaseProvider.release;
  dependencies.runtimeLeaseProvider.release = async (lease) => { lifecycle.push(`lease-released:${lease.generation}`); return release(lease); };
  const result = await runRegisteredProductionWorker({ workerKind, env, registry, ...dependencies });
  assert.deepEqual(result, { status: 'advanced', processed: 1 });
  assert.equal(state.checkpoint.version, 2);
  assert.equal(state.drafts.length, 1);
  assert.equal(state.drafts[0].status, 'pending_review');
  assert.equal(state.drafts[0].claimsApplied, false);
  assert.deepEqual(state.drafts[0].items[0], { sourceRecordId: 'synthetic-claim-17', sourceVersion: 'rev-17', lossType: 'wind', customerName: 'Demo Client', customFields: { client: {}, claim: {} }, mappingVersion: 1, mappedFieldVersions: [] });
  assert.deepEqual(lifecycle, ['cycle-started', 'adapter:read_only', 'draft-staged', 'checkpoint-advanced', 'composition-closed', 'lease-released:2']);
});

test('production package exposes entrypoints for every declared worker process',()=>{
  const scripts=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).scripts;
  assert.equal(scripts['start:scanner-worker-production'],'node server/documents/scanner-worker-production.js');
  assert.equal(scripts['start:policy-extraction-worker-production'],'node server/documents/policy-extraction-worker-production.js');
  assert.equal(scripts['start:claim-export-worker-production'],'node server/exports/claim-export-worker-production.js');
  assert.equal(scripts['start:portal-delivery-worker-production'],'node server/notifications/portal-delivery-worker-production.js');
  assert.equal(scripts['start:backup-worker-production'],'node server/db/backup-worker-cli.js');
  assert.equal(scripts['start:backup-restore-session-reconciliation-worker-production'],'node server/maintenance/backup-restore-session-reconciliation-worker-production.js');
  assert.equal(scripts['start:automation-schedule-worker-production'],'node server/automation/automation-schedule-worker-production.js');
  assert.equal(scripts['check:automation-schedule-worker-config'],'node server/production-worker-config-preflight.js automation-schedule');
  assert.equal(scripts['start:provider-sync-worker-production'],'node server/imports/provider-sync-worker-production.js');
  assert.equal(scripts['check:provider-sync-worker-config'],'node server/production-worker-config-preflight.js provider-sync');
  for (const workerKind of Object.keys(PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS)) {
    assert.equal(scripts[`check:${workerKind}-worker-config`], `node server/production-worker-config-preflight.js ${workerKind}`);
    const expectedEntrypoint = workerKind === 'backup-restore-session-reconciliation'
      ? 'node server/maintenance/backup-restore-session-reconciliation-worker-production.js'
      : `node server/maintenance/production-maintenance-worker-cli.js ${workerKind}`;
    assert.equal(scripts[`start:${workerKind}-worker-production`], expectedEntrypoint);
  }
  assert.match(scripts['test:production-boundary'],/server\/production-worker-runtime\.test\.js/);
  assert.match(scripts['test:production-boundary'],/server\/test\/backup-worker-runtime-config\.test\.js/);
});

test('production worker selectors are explicit, scoped by kind, and ignore ambient connection values', () => {
  for (const [workerKind, enabledKey, compositionKey] of workerConfigs) {
    const config = parseProductionWorkerConfig({
      workerKind,
      env: { ...workerEnv(workerKind, enabledKey, compositionKey), DATABASE_URL: 'postgres://secret.invalid/private' },
    });
    assert.deepEqual(config, {
      runtime: 'production', workerKind, compositionId: `ocs-${workerKind}-synthetic-v1`,
      agencyId, workerRuntimeId: workerRuntimeIds[workerKind], releaseId, publicOrigin: tenantPublicOrigin,
    });
    assert.deepEqual(Object.keys(config).sort(), ['agencyId', 'compositionId', 'publicOrigin', 'releaseId', 'runtime', 'workerKind', 'workerRuntimeId']);
  }
  assert.throws(() => parseProductionWorkerConfig({ workerKind: 'unregistered', env: {} }), /configuration or composition is invalid/);
});

test('maintenance worker selectors and runtime gates bind each process to its signed dedicated worker ID', async () => {
  for (const [workerKind, variables] of Object.entries(PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS)) {
    const [enabledKey, compositionKey] = variables.slice(-2);
    const env = workerEnv(workerKind, enabledKey, compositionKey);
    const config = parseProductionWorkerConfig({ env, workerKind });
    assert.equal(config.workerRuntimeId, workerRuntimeIds[workerKind]);
    assert.throws(() => assertProductionWorkerRegistered({ config, registry: productionMaintenanceWorkerRegistries[workerKind] }), /invalid or unavailable/);
    let prepared = 0;
    let closed = 0;
    const compositionId = `ocs-${workerKind}-verified-v1`;
    env[compositionKey] = compositionId;
    const registry = createProductionWorkerRegistry({ workerKind, factories: {
      [compositionId]: async ({ tenantDeployment }) => {
        prepared += 1;
        assert.equal(tenantDeployment.manifest.workerRuntimeIds[workerManifestFields[workerKind]], workerRuntimeIds[workerKind]);
        return createProductionWorkerComposition({ workerKind, run: async () => ({ status: 'stopped', processed: 0 }), close: async () => { closed += 1; } });
      },
    } });
    assert.deepEqual(await runRegisteredProductionWorker({ workerKind, env, registry, ...workerManifestDependencies(workerKind) }), { status: 'stopped', processed: 0 });
    assert.equal(prepared, 1);
    assert.equal(closed, 1);
    await assert.rejects(runRegisteredProductionWorker({ workerKind, env, registry, ...workerManifestDependencies(workerKind, { wrongWorkerId: true }) }), /invalid or unavailable/);
    assert.equal(prepared, 1, `${workerKind} rejects a mismatched signed worker runtime before factory preparation`);
  }
});

test('production registries remain empty and cannot cross-resolve', () => {
  for (const [workerKind, [, enabledKey, compositionKey], registry] of productionRegistries) {
    const config = parseProductionWorkerConfig({ workerKind, env: workerEnv(workerKind, enabledKey, compositionKey) });
    assert.throws(() => assertProductionWorkerRegistered({ config, registry }), /configuration or composition is invalid/);
    const otherRegistry = productionRegistries.find(([, , candidate]) => candidate !== registry)[2];
    assert.throws(() => assertProductionWorkerRegistered({ config, registry: otherRegistry }), /configuration or composition is invalid/);
  }
});

test('backup restore reconciler production entrypoint is closed before provider access without a registered composition', async () => {
  const workerKind = 'backup-restore-session-reconciliation';
  const selectors = PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS[workerKind];
  const [enabledKey, compositionKey] = selectors.slice(-2);
  const lease = PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS[workerKind];
  let providerReads = 0;
  let output = '';
  await assert.rejects(runProductionBackupRestoreSessionReconciliationWorker({
    env: {
      OCS_RUNTIME: 'production', OCS_AGENCY_ID: agencyId,
      OCS_WORKER_RUNTIME_ID: workerRuntimeIds[workerKind], OCS_RELEASE_ID: releaseId,
      OCS_TENANT_PUBLIC_ORIGIN: tenantPublicOrigin,
      [enabledKey]: '1', [compositionKey]: `ocs-${workerKind}-synthetic-v1`,
      [lease.ttlMs]: '900', [lease.heartbeatMs]: '200',
    },
    stdout: { write(value) { output += value; } },
    stderr: { write(value) { output += value; } },
    tenantDeploymentProvider: { kind: 'tenant-deployment-manifest-provider', async readDeployment() { providerReads += 1; } },
  }), /invalid or unavailable/);
  assert.equal(providerReads, 0);
  const events = output.trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(events.map(({ status }) => status), ['started', 'failed']);
  assert.ok(Number.isSafeInteger(events[1].durationMs) && events[1].durationMs >= 0);
  assert.doesNotMatch(output, /agencyId|deploymentId|databaseResourceId|secret|sessionId|artifactId/i);
});

test('portal delivery selector is recognized but its static production registry remains empty', async () => {
  const config = parseProductionWorkerConfig({ workerKind: 'portal-delivery', env: workerEnv('portal-delivery', 'OCS_PORTAL_DELIVERY_WORKER_ENABLED', 'OCS_PORTAL_DELIVERY_WORKER_COMPOSITION_ID') });
  assert.throws(() => assertProductionWorkerRegistered({ config, registry: productionPortalDeliveryWorkerRegistry }),
    /configuration or composition is invalid/);
  const unregisteredComposition = createProductionWorkerComposition({
    workerKind: 'portal-delivery', run: async () => {}, close: async () => {},
  });
  assert.equal(unregisteredComposition.workerKind, 'portal-delivery');
  await assert.rejects(resolveProductionWorkerComposition({ config, registry: productionPortalDeliveryWorkerRegistry }),
    /configuration or composition is invalid/);
});

test('production worker output formatters allowlist status and discard hostile payload fields', () => {
  const hostile={status:'failed\nprivate-tenant/document.pdf',tenantId:'private-tenant',jobId:'private-job',failureCode:'secret-token'};
  for(const [formatter,label] of [
    [formatProductionPolicyExtractionStatus,'policy extraction worker'],
    [formatProductionClaimExportStatus,'claim export worker'],
    [formatProductionPortalDeliveryStatus,'portal delivery worker'],
  ]){
    const output=formatter(hostile);
    assert.equal(output,`${label}: unknown`);
    assert.doesNotMatch(output,/private|document\.pdf|secret-token/);
  }
  assert.equal(formatProductionPolicyExtractionStatus({status:'retry'}),'policy extraction worker: retry');
  assert.equal(formatProductionClaimExportStatus({status:'lease_lost'}),'claim export worker: lease_lost');
});

test('production worker preflight refuses every empty registry without exposing environment secrets', () => {
  for (const [workerKind, enabledKey, compositionKey] of workerConfigs) {
    const result = spawnSync(process.execPath, [new URL('./production-worker-config-preflight.js', import.meta.url).pathname, workerKind], {
      encoding: 'utf8',
      env: {
        ...process.env,
        ...workerEnv(workerKind, enabledKey, compositionKey),
        DATABASE_URL: 'postgres://private-secret@db.invalid/ocs',
        PROVIDER_API_KEY: 'must-not-be-printed',
      },
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /preflight failed/);
    assert.match(result.stderr, new RegExp(enabledKey));
    assert.match(result.stderr, new RegExp(compositionKey));
    assert.match(result.stderr, /static composition is not registered/);
    assert.doesNotMatch(result.stdout + result.stderr, /private-secret|db\.invalid|must-not-be-printed/);
  }
});

test('worker preflight names missing selectors without echoing environment values',()=>{
  for(const [workerKind,enabledKey,compositionKey] of workerConfigs){
    const result=spawnSync(process.execPath,[new URL('./production-worker-config-preflight.js',import.meta.url).pathname,workerKind],{
      encoding:'utf8',env:{PATH:process.env.PATH??'',OCS_RUNTIME:'production',PROVIDER_API_KEY:'synthetic-must-not-appear'},timeout:5000,
    });
    assert.equal(result.status,1);
    assert.match(result.stderr,new RegExp(enabledKey));
    assert.match(result.stderr,new RegExp(compositionKey));
    assert.doesNotMatch(result.stdout+result.stderr,/synthetic-must-not-appear|https?:\/\//);
  }
});

test('worker preflight rejects malformed selectors without reflecting their values',()=>{
  for(const [workerKind,enabledKey,compositionKey] of workerConfigs){
    const marker='../../private-synthetic-selector';
    const result=spawnSync(process.execPath,[new URL('./production-worker-config-preflight.js',import.meta.url).pathname,workerKind],{
      encoding:'utf8',env:{PATH:process.env.PATH??'',...workerEnv(workerKind,enabledKey,compositionKey,marker)},timeout:5000,
    });
    assert.equal(result.status,1);
    assert.match(result.stderr,/configuration preflight failed/);
    assert.match(result.stderr,new RegExp(enabledKey));
    assert.match(result.stderr,new RegExp(compositionKey));
    assert.doesNotMatch(result.stdout+result.stderr,/private-synthetic-selector|https?:\/\//);
  }
});

test('maintenance preflight recognizes explicit selectors and stays closed without a registered factory', () => {
  for (const [workerKind, variables] of Object.entries(PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS)) {
    const [enabledKey, compositionKey] = variables.slice(-2);
    const result = spawnSync(process.execPath, [new URL('./production-worker-config-preflight.js', import.meta.url).pathname, workerKind], {
      encoding: 'utf8', timeout: 5000,
      env: { PATH: process.env.PATH ?? '', ...workerEnv(workerKind, enabledKey, compositionKey), DATABASE_URL: 'postgres://private-secret@db.invalid/ocs' },
    });
    assert.equal(result.status, 1, workerKind);
    assert.match(result.stderr, /static composition is not registered/, workerKind);
    assert.match(result.stderr, new RegExp(enabledKey));
    assert.match(result.stderr, new RegExp(compositionKey));
    assert.doesNotMatch(result.stdout + result.stderr, /private-secret|db\.invalid/);
  }
});

test('portal delivery preflight recognizes selectors but refuses its empty production registry without exposing secrets', () => {
  const result = spawnSync(process.execPath, [new URL('./production-worker-config-preflight.js', import.meta.url).pathname, 'portal-delivery'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      ...workerEnv('portal-delivery', 'OCS_PORTAL_DELIVERY_WORKER_ENABLED', 'OCS_PORTAL_DELIVERY_WORKER_COMPOSITION_ID'),
      DATABASE_URL: 'postgres://private-secret@db.invalid/ocs',
      VONAGE_API_KEY: 'must-not-be-printed',
    },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /preflight failed/);
  assert.doesNotMatch(result.stdout + result.stderr, /private-secret|db\.invalid|must-not-be-printed/);
  assert.deepEqual(productionPortalDeliveryWorkerRegistry.workerKind, 'portal-delivery');
});

test('scanner, extraction, export, and portal production entrypoints do not start against empty registries', () => {
  const entrypoints = [
    [workerConfigs[0], new URL('./documents/scanner-worker-production.js', import.meta.url)],
    [workerConfigs[1], new URL('./documents/policy-extraction-worker-production.js', import.meta.url)],
    [workerConfigs[2], new URL('./exports/claim-export-worker-production.js', import.meta.url)],
    [workerConfigs[3], new URL('./notifications/portal-delivery-worker-production.js', import.meta.url)],
    [workerConfigs[4], new URL('./automation/automation-schedule-worker-production.js', import.meta.url)],
    [workerConfigs[5], new URL('./imports/provider-sync-worker-production.js', import.meta.url)],
  ];
  for (const [[workerKind, enabledKey, compositionKey], entrypoint] of entrypoints) {
    const result = spawnSync(process.execPath, [entrypoint.pathname], {
      encoding: 'utf8',
      env: {
        ...process.env,
        ...workerEnv(workerKind, enabledKey, compositionKey),
        DATABASE_URL: 'postgres://private-secret@db.invalid/ocs',
        PROVIDER_API_KEY: 'must-not-be-printed',
      },
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /did not start/);
    assert.doesNotMatch(result.stdout + result.stderr, /started|private-secret|db\.invalid|must-not-be-printed/);
  }
});

test('every production worker kind closes its registered composition after success and failure', async () => {
  for(const [workerKind,enabledKey,compositionKey] of workerConfigs){
    const compositionId=`ocs-${workerKind}-test-v1`;
    const env=workerEnv(workerKind,enabledKey,compositionKey,compositionId);
    for(const [run,shouldReject] of [
      [async()=>({status:'stopped',processed:0}),false],
      [async()=>{throw new Error('synthetic worker failure')},true],
    ]){
      let closes=0;
      const registry=createProductionWorkerRegistry({workerKind,factories:{[compositionId]:async({tenantDeployment})=>{
        assert.equal(tenantDeployment.manifest.agencyId,agencyId);
        assert.equal(tenantDeployment.manifest.workerRuntimeIds[workerManifestFields[workerKind]],workerRuntimeIds[workerKind]);
        return createProductionWorkerComposition({workerKind,run,close:async()=>{closes++}});
      }}});
      const execute=runRegisteredProductionWorker({workerKind,env,registry,...workerManifestDependencies(workerKind)});
      if(shouldReject)await assert.rejects(execute,/synthetic worker failure/);else assert.deepEqual(await execute,{status:'stopped',processed:0});
      assert.equal(closes,1,`${workerKind} composition closes exactly once`);
    }
  }
});

test('Portal credential rotation failure closes the process composition and releases its runtime lease before restart', async () => {
  const [workerKind, enabledKey, compositionKey] = workerConfigs.find(([kind]) => kind === 'portal-delivery');
  const compositionId = 'ocs-portal-delivery-rotation-restart-v1';
  const env = workerEnv(workerKind, enabledKey, compositionKey, compositionId);
  let cycle = 0;
  const lifecycle = [];
  const registry = createProductionWorkerRegistry({ workerKind, factories: {
    [compositionId]: async ({ tenantDeployment }) => {
      assert.equal(tenantDeployment.manifest.agencyId, agencyId);
      cycle += 1;
      const credentialVersion = `synthetic-gmail-v${cycle}`;
      return createProductionWorkerComposition({
        workerKind,
        async run() {
          lifecycle.push(`run:${credentialVersion}`);
          if (cycle === 1) throw new PortalDeliveryWorkerRestartRequiredError();
          return { status: 'stopped', processed: 1 };
        },
        async close() { lifecycle.push(`close:${credentialVersion}`); },
      });
    },
  } });
  const firstDependencies = workerManifestDependencies(workerKind);
  firstDependencies.runtimeLeaseProvider.release = async (lease) => {
    lifecycle.push(`release:${lease.generation}`);
    return { released: true };
  };
  await assert.rejects(runRegisteredProductionWorker({
    workerKind, env, registry, ...firstDependencies,
  }), (error) => error.code === 'PORTAL_DELIVERY_RESTART_REQUIRED');
  assert.deepEqual(lifecycle, ['run:synthetic-gmail-v1', 'close:synthetic-gmail-v1', 'release:2']);

  lifecycle.length = 0;
  const secondDependencies = workerManifestDependencies(workerKind);
  secondDependencies.runtimeLeaseProvider.release = async (lease) => {
    lifecycle.push(`release:${lease.generation}`);
    return { released: true };
  };
  assert.deepEqual(await runRegisteredProductionWorker({
    workerKind, env, registry, ...secondDependencies,
  }), { status: 'stopped', processed: 1 });
  assert.deepEqual(lifecycle, ['run:synthetic-gmail-v2', 'close:synthetic-gmail-v2', 'release:2']);
});

test('registered production worker reports a bounded close timeout to its process supervisor', async () => {
  const [workerKind, enabledKey, compositionKey] = workerConfigs[0];
  const compositionId = 'ocs-scanner-close-timeout-v1';
  const env = workerEnv(workerKind, enabledKey, compositionKey, compositionId);
  let released = 0;
  const shutdownTimeouts = [];
  const registry = createProductionWorkerRegistry({ workerKind, factories: {
    [compositionId]: async () => createProductionWorkerComposition({
      workerKind,
      run: ({ signal }) => new Promise((resolve) => signal.addEventListener('abort', () => resolve({ status: 'stopped', processed: 0 }), { once: true })),
      close: () => new Promise(() => {}),
    }),
  } });
  const dependencies = workerManifestDependencies(workerKind);
  let renewals = 0;
  dependencies.runtimeLeaseProvider.renew = async (lease) => {
    renewals += 1;
    if (renewals > 1) throw new Error('synthetic lease loss');
    return { ...lease, generation: lease.generation + 1 };
  };
  dependencies.runtimeLeaseProvider.release = async () => { released += 1; };
  assert.deepEqual(await runRegisteredProductionWorker({
    workerKind, env, registry, ...dependencies, shutdownTimeoutMs: 20,
    onShutdownTimeout: (phase) => shutdownTimeouts.push(phase),
  }), { status: 'lease-lost', processed: 0 });
  assert.deepEqual(shutdownTimeouts, ['close']);
  assert.equal(released, 0, 'release waits until resource close has completed');
});

test('worker process terminates only after a bounded lease-loss drain closes and releases resources', () => {
  const result = spawnSync(process.execPath, [new URL('./test/production-worker-drain-timeout-child.js', import.meta.url).pathname], {
    encoding: 'utf8', timeout: 5_000,
  });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 1, result.stderr);
  assert.ok(result.stdout.indexOf('COMPOSITION_CLOSED') >= 0, result.stdout);
  assert.ok(result.stdout.indexOf('LEASE_RELEASED') > result.stdout.indexOf('COMPOSITION_CLOSED'), result.stdout);
  assert.match(result.stderr, /shutdown exceeded its safety deadline; terminating the process/);
});

test('startup failure bounds a hung prepared close and does not release the lease', async () => {
  const [workerKind, enabledKey, compositionKey] = workerConfigs[0];
  const compositionId = 'ocs-scanner-startup-close-timeout-v1';
  const env = workerEnv(workerKind, enabledKey, compositionKey, compositionId);
  const dependencies = workerManifestDependencies(workerKind);
  dependencies.runtimeLeaseProvider.renew = async () => { throw new Error('synthetic startup renewal failure'); };
  let releases = 0;
  dependencies.runtimeLeaseProvider.release = async () => { releases += 1; };
  const cleanupTimeouts = [];
  const registry = createProductionWorkerRegistry({ workerKind, factories: {
    [compositionId]: async () => createProductionWorkerComposition({
      workerKind, run: async () => ({ status: 'stopped', processed: 0 }), close: () => new Promise(() => {}),
    }),
  } });
  await assert.rejects(runRegisteredProductionWorker({
    workerKind, env, registry, ...dependencies, shutdownTimeoutMs: 20,
    onShutdownTimeout: (phase) => cleanupTimeouts.push(phase),
  }), /invalid or unavailable/);
  assert.deepEqual(cleanupTimeouts, ['close']);
  assert.equal(releases, 0, 'startup cleanup retains the lease while prepared resources may remain open');
});

test('startup failure bounds a hung lease release without replacing the generic startup error', async () => {
  const [workerKind, enabledKey, compositionKey] = workerConfigs[0];
  const compositionId = 'ocs-scanner-startup-release-timeout-v1';
  const env = workerEnv(workerKind, enabledKey, compositionKey, compositionId);
  const dependencies = workerManifestDependencies(workerKind);
  let releases = 0;
  dependencies.runtimeLeaseProvider.release = () => { releases += 1; return new Promise(() => {}); };
  const cleanupTimeouts = [];
  const registry = createProductionWorkerRegistry({ workerKind, factories: {
    [compositionId]: async () => { throw new Error('synthetic preparation failure'); },
  } });
  await assert.rejects(runRegisteredProductionWorker({
    workerKind, env, registry, ...dependencies, shutdownTimeoutMs: 20,
    onShutdownTimeout: (phase) => cleanupTimeouts.push(phase),
  }), /invalid or unavailable/);
  assert.deepEqual(cleanupTimeouts, ['release']);
  assert.equal(releases, 1);
});

test('startup manifest read has a deadline and times out before lease acquisition or factory preparation', async () => {
  const [workerKind, enabledKey, compositionKey] = workerConfigs[0];
  const compositionId = 'ocs-scanner-manifest-read-timeout-v1';
  const env = workerEnv(workerKind, enabledKey, compositionKey, compositionId);
  const dependencies = workerManifestDependencies(workerKind);
  dependencies.tenantDeploymentProvider.readDeployment = () => new Promise(() => {});
  let acquisitions = 0;
  dependencies.runtimeLeaseProvider.acquire = async () => { acquisitions += 1; };
  let preparations = 0;
  const shutdownTimeouts = [];
  const registry = createProductionWorkerRegistry({ workerKind, factories: {
    [compositionId]: async () => { preparations += 1; throw new Error('must not prepare'); },
  } });

  await assert.rejects(runRegisteredProductionWorker({
    workerKind, env, registry, ...dependencies, shutdownTimeoutMs: 20,
    onShutdownTimeout: (phase) => shutdownTimeouts.push(phase),
  }), /invalid or unavailable/);
  assert.deepEqual(shutdownTimeouts, ['tenant-deployment-read']);
  assert.equal(acquisitions, 0);
  assert.equal(preparations, 0);
});

test('startup lease acquisition has a deadline and best-effort releases a lease returned late', async () => {
  const [workerKind, enabledKey, compositionKey] = workerConfigs[0];
  const compositionId = 'ocs-scanner-lease-acquire-timeout-v1';
  const env = workerEnv(workerKind, enabledKey, compositionKey, compositionId);
  const dependencies = workerManifestDependencies(workerKind);
  let finishAcquisition;
  let acquiredIdentity;
  let released;
  dependencies.runtimeLeaseProvider.acquire = (identity) => {
    acquiredIdentity = identity;
    return new Promise((resolve) => { finishAcquisition = resolve; });
  };
  dependencies.runtimeLeaseProvider.release = async (lease) => { released = lease; return { released: true }; };
  let preparations = 0;
  const shutdownTimeouts = [];
  const registry = createProductionWorkerRegistry({ workerKind, factories: {
    [compositionId]: async () => { preparations += 1; throw new Error('must not prepare'); },
  } });

  await assert.rejects(runRegisteredProductionWorker({
    workerKind, env, registry, ...dependencies, shutdownTimeoutMs: 20,
    onShutdownTimeout: (phase) => shutdownTimeouts.push(phase),
  }), /invalid or unavailable/);
  assert.deepEqual(shutdownTimeouts, ['runtime-lease-acquisition']);
  assert.equal(preparations, 0);

  const lateLease = { ...acquiredIdentity, leaseId: randomUUID(), generation: 1, leaseDurationMs: 900 };
  finishAcquisition(lateLease);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(released, lateLease);
});

test('worker composition preparation has a deadline and closes/releases resources that resolve late', async () => {
  const [workerKind, enabledKey, compositionKey] = workerConfigs[0];
  const compositionId = 'ocs-scanner-composition-preparation-timeout-v1';
  const env = workerEnv(workerKind, enabledKey, compositionKey, compositionId);
  const dependencies = workerManifestDependencies(workerKind);
  const lifecycle = [];
  dependencies.runtimeLeaseProvider.release = async (lease) => {
    lifecycle.push(`release:${lease.generation}`);
    return { released: true };
  };
  const registry = createProductionWorkerRegistry({ workerKind, factories: {
    [compositionId]: async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return createProductionWorkerComposition({
        workerKind,
        run: async () => { lifecycle.push('run'); return { status: 'stopped', processed: 0 }; },
        close: async () => { lifecycle.push('close'); },
      });
    },
  } });
  const shutdownTimeouts = [];

  await assert.rejects(runRegisteredProductionWorker({
    workerKind, env, registry, ...dependencies, shutdownTimeoutMs: 20,
    onShutdownTimeout: (phase) => { shutdownTimeouts.push(phase); lifecycle.push(`timeout:${phase}`); },
  }), /invalid or unavailable/);
  assert.deepEqual(shutdownTimeouts, ['worker-composition-preparation']);
  assert.deepEqual(lifecycle, ['close', 'release:1', 'timeout:worker-composition-preparation']);
});

test('worker composition preparation that stays unresolved is bounded and retains the lease until expiry', async () => {
  const [workerKind, enabledKey, compositionKey] = workerConfigs[0];
  const compositionId = 'ocs-scanner-composition-preparation-hung-v1';
  const dependencies = workerManifestDependencies(workerKind);
  const shutdownTimeouts = [];
  let releases = 0;
  dependencies.runtimeLeaseProvider.release = async () => { releases += 1; return { released: true }; };
  const registry = createProductionWorkerRegistry({ factories: {
    [compositionId]: () => new Promise(() => {}),
  }, workerKind });

  await assert.rejects(runRegisteredProductionWorker({
    workerKind, env: workerEnv(workerKind, enabledKey, compositionKey, compositionId), registry,
    ...dependencies, shutdownTimeoutMs: 20,
    onShutdownTimeout: (phase) => shutdownTimeouts.push(phase),
  }), /invalid or unavailable/);
  assert.deepEqual(shutdownTimeouts, ['worker-composition-preparation']);
  assert.equal(releases, 0, 'keep the lease fence until its TTL expires when resource preparation never settles');
});

test('startup renewal has a lease-bounded deadline and never runs after a late renewal response', async () => {
  const [workerKind, enabledKey, compositionKey] = workerConfigs[0];
  const compositionId = 'ocs-scanner-startup-renewal-timeout-v1';
  const env = workerEnv(workerKind, enabledKey, compositionKey, compositionId);
  const lifecycle = [];
  let finishRenewal;
  const cleanupTimeouts = [];
  const dependencies = workerManifestDependencies(workerKind);
  dependencies.runtimeLeaseProvider.renew = (lease) => {
    lifecycle.push(`renew:${lease.generation}`);
    return new Promise((resolve) => { finishRenewal = resolve; });
  };
  dependencies.runtimeLeaseProvider.release = async (lease) => {
    lifecycle.push(`release:${lease.generation}`);
    return { released: true };
  };
  const registry = createProductionWorkerRegistry({ workerKind, factories: {
    [compositionId]: async () => createProductionWorkerComposition({
      workerKind,
      run: async () => { lifecycle.push('run'); return { status: 'stopped', processed: 0 }; },
      close: async () => { lifecycle.push('close'); },
    }),
  } });

  await assert.rejects(runRegisteredProductionWorker({
    workerKind, env, registry, ...dependencies, shutdownTimeoutMs: 20,
    onShutdownTimeout: (phase) => cleanupTimeouts.push(phase),
  }), /invalid or unavailable/);
  assert.deepEqual(lifecycle, ['renew:1', 'close', 'release:1']);
  assert.deepEqual(cleanupTimeouts, ['startup-renewal']);

  finishRenewal({ leaseId: 'late', generation: 2 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(lifecycle, ['renew:1', 'close', 'release:1']);
});

test('worker startup renews its per-kind lease after resource preparation before any job can run', async () => {
  const [workerKind, enabledKey, compositionKey] = workerConfigs[0];
  const compositionId = 'ocs-scanner-startup-renewal-v1';
  let renewed = false;
  let requestedTtl;
  let closed = 0;
  const registry = createProductionWorkerRegistry({ workerKind, factories: {
    [compositionId]: async () => createProductionWorkerComposition({
      workerKind,
      run: async () => { assert.equal(renewed, true); return { status: 'stopped', processed: 0 }; },
      close: async () => { closed += 1; },
    }),
  } });
  const dependencies = workerManifestDependencies(workerKind);
  const provider = {
    kind: 'ocs-runtime-lease-provider',
    async acquire({ leaseDurationMs, ...identity }) {
      requestedTtl = leaseDurationMs;
      return { ...identity, leaseId: randomUUID(), generation: 1, leaseDurationMs };
    },
    async renew(lease) { renewed = true; return { ...lease, generation: lease.generation + 1 }; },
    async release() { return { released: true }; },
  };
  assert.deepEqual(await runRegisteredProductionWorker({
    workerKind, env: workerEnv(workerKind, enabledKey, compositionKey, compositionId), registry,
    ...dependencies, runtimeLeaseProvider: provider,
  }), { status: 'stopped', processed: 0 });
  assert.equal(requestedTtl, 900);
  assert.equal(renewed, true);
  assert.equal(closed, 1);
});

test('lease expiry during slow resource preparation closes its late composition and prevents job execution', async () => {
  const [workerKind, enabledKey, compositionKey] = workerConfigs[0];
  const compositionId = 'ocs-scanner-expired-startup-lease-v1';
  let acquiredAt;
  let ran = 0;
  let closed = 0;
  let released = 0;
  const registry = createProductionWorkerRegistry({ workerKind, factories: {
    [compositionId]: async () => {
      await new Promise((resolve) => setTimeout(resolve, 920));
      return createProductionWorkerComposition({ workerKind, run: async () => { ran += 1; }, close: async () => { closed += 1; } });
    },
  } });
  const dependencies = workerManifestDependencies(workerKind);
  const provider = {
    kind: 'ocs-runtime-lease-provider',
    async acquire({ leaseDurationMs, ...identity }) {
      acquiredAt = Date.now();
      return { ...identity, leaseId: randomUUID(), generation: 1, leaseDurationMs };
    },
    async renew() {
      if (Date.now() - acquiredAt >= 900) throw new Error('synthetic expired lease');
      throw new Error('renewal path should not be reached after the simulated expiry');
    },
    async release() { released += 1; return { released: true }; },
  };
  const shutdownTimeouts = [];
  await assert.rejects(runRegisteredProductionWorker({
    workerKind, env: workerEnv(workerKind, enabledKey, compositionKey, compositionId), registry,
    ...dependencies, runtimeLeaseProvider: provider,
    onShutdownTimeout: (phase) => shutdownTimeouts.push(phase),
  }), /configuration or composition is invalid/);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(ran, 0);
  assert.equal(closed, 1);
  assert.equal(released, 1);
  assert.deepEqual(shutdownTimeouts, ['worker-composition-preparation']);
});

test('worker runtime mismatch is rejected before a production factory is prepared', async () => {
  for (const [workerKind, enabledKey, compositionKey] of workerConfigs) {
    let preparations = 0;
    const compositionId = `ocs-${workerKind}-mismatch-v1`;
    const registry = createProductionWorkerRegistry({ workerKind, factories: {
      [compositionId]: async () => { preparations += 1; return createProductionWorkerComposition({ workerKind, run: async () => {}, close: async () => {} }); },
    } });
    await assert.rejects(runRegisteredProductionWorker({
      workerKind, env: workerEnv(workerKind, enabledKey, compositionKey, compositionId), registry,
      ...workerManifestDependencies(workerKind, { wrongWorkerId: true }),
    }), /configuration or composition is invalid/);
    assert.equal(preparations, 0, `${workerKind} rejects a manifest binding mismatch before factory preparation`);
  }
});

test('worker rejects a validly signed but environment-mismatched lease policy before lease acquisition or factory preparation', async () => {
  const [workerKind, enabledKey, compositionKey] = workerConfigs[0];
  const compositionId = 'ocs-scanner-policy-mismatch-v1';
  let preparations = 0;
  let acquisitions = 0;
  const registry = createProductionWorkerRegistry({ workerKind, factories: {
    [compositionId]: async () => { preparations += 1; return createProductionWorkerComposition({ workerKind, run: async () => {}, close: async () => {} }); },
  } });
  const deps = workerManifestDependencies(workerKind, { wrongLeasePolicy: true });
  deps.runtimeLeaseProvider = { ...deps.runtimeLeaseProvider, async acquire() { acquisitions += 1; throw new Error('must not acquire'); } };
  await assert.rejects(runRegisteredProductionWorker({
    workerKind, env: workerEnv(workerKind, enabledKey, compositionKey, compositionId), registry, ...deps,
  }), /configuration or composition is invalid/);
  assert.equal(preparations, 0);
  assert.equal(acquisitions, 0);
});

test('all application and maintenance workers reject a lease from another signed deployment generation before factory preparation', async () => {
  const maintenanceConfigs = Object.entries(PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS)
    .map(([workerKind, selectors]) => [workerKind, selectors[4], selectors[5]]);
  for (const [workerKind, enabledKey, compositionKey] of [...workerConfigs, ...maintenanceConfigs]) {
    const compositionId = `ocs-${workerKind}-badgen-v1`;
    const env = workerEnv(workerKind, enabledKey, compositionKey, compositionId);
    let preparations = 0;
    let releases = 0;
    const registry = createProductionWorkerRegistry({ workerKind, factories: {
      [compositionId]: async () => {
        preparations += 1;
        return createProductionWorkerComposition({ workerKind, run: async () => {}, close: async () => {} });
      },
    } });
    const dependencies = workerManifestDependencies(workerKind, { wrongLeaseDeploymentGeneration: true });
    dependencies.runtimeLeaseProvider = { ...dependencies.runtimeLeaseProvider, async release() { releases += 1; return { released: true }; } };

    await assert.rejects(runRegisteredProductionWorker({ workerKind, env, registry, ...dependencies }), /configuration or composition is invalid/);
    assert.equal(preparations, 0, `${workerKind} rejects a lease for a different deployment generation before factory preparation`);
    assert.equal(releases, 1, `${workerKind} releases the mismatched acquired lease`);
  }
});

test('every production worker kind skips preparation on shutdown and closes if shutdown lands during preparation', async () => {
  for(const [workerKind,enabledKey,compositionKey] of workerConfigs){
    const compositionId=`ocs-${workerKind}-shutdown-v1`;
    const env=workerEnv(workerKind,enabledKey,compositionKey,compositionId);
    let preparations=0,runs=0,closes=0;
    const registry=createProductionWorkerRegistry({workerKind,factories:{[compositionId]:async({signal})=>{
      preparations++;
      assert.ok(signal instanceof AbortSignal);
      return createProductionWorkerComposition({workerKind,run:async()=>{runs++;return {status:'stopped',processed:0}},close:async()=>{closes++}});
    }}});
    const alreadyStopped=new AbortController();alreadyStopped.abort();
    assert.deepEqual(await runRegisteredProductionWorker({workerKind,env,registry,signal:alreadyStopped.signal,...workerManifestDependencies(workerKind)}),{status:'stopped',processed:0});
    assert.deepEqual([preparations,runs,closes],[0,0,0],`${workerKind} does not prepare infrastructure after shutdown`);

    const shuttingDown=new AbortController();
    const abortingRegistry=createProductionWorkerRegistry({workerKind,factories:{[compositionId]:async({signal})=>{
      assert.ok(signal instanceof AbortSignal);
      const composition=createProductionWorkerComposition({workerKind,run:async()=>{runs++;return {status:'stopped',processed:0}},close:async()=>{closes++}});
      shuttingDown.abort();
      assert.equal(signal.aborted,true);
      return composition;
    }}});
    assert.deepEqual(await runRegisteredProductionWorker({workerKind,env,registry:abortingRegistry,signal:shuttingDown.signal,...workerManifestDependencies(workerKind)}),{status:'stopped',processed:0});
    assert.deepEqual([runs,closes],[0,1],`${workerKind} closes prepared resources without running after shutdown`);
  }
});

test('production worker shutdown handlers abort on SIGINT/SIGTERM and remove both listeners', () => {
  for (const signalName of ['SIGINT', 'SIGTERM']) {
    const processObject = new EventEmitter();
    const controller = new AbortController();
    const shutdown = installProductionWorkerShutdownHandlers({ controller, processObject });
    assert.equal(processObject.listenerCount('SIGINT'), 1);
    assert.equal(processObject.listenerCount('SIGTERM'), 1);
    processObject.emit(signalName);
    assert.equal(controller.signal.aborted, true, `${signalName} aborts the worker signal`);
    shutdown.remove();
    assert.equal(processObject.listenerCount('SIGINT'), 0);
    assert.equal(processObject.listenerCount('SIGTERM'), 0);
  }
});

test('removing production worker shutdown handlers prevents later process signals from aborting the controller', () => {
  const processObject = new EventEmitter();
  const controller = new AbortController();
  const shutdown = installProductionWorkerShutdownHandlers({ controller, processObject });
  shutdown.remove();
  processObject.emit('SIGINT');
  processObject.emit('SIGTERM');
  assert.equal(controller.signal.aborted, false);
  assert.equal(processObject.listenerCount('SIGINT'), 0);
  assert.equal(processObject.listenerCount('SIGTERM'), 0);
});

test('provider source-change status is observable without tenant, cursor, or row details', () => {
  const output = formatProductionWorkerObservation('provider-sync', {
    status: 'source_changed', processed: 10, source: 'Google Sheets',
    agencyId: 'private-agency', cursor: 'private-cursor', message: 'private row content',
  });
  assert.deepEqual(JSON.parse(output), {
    component: 'ocs.worker', event: 'worker.provider_sync', status: 'source_changed',
  });
  assert.doesNotMatch(output, /private|Google Sheets|cursor|processed/);
});
