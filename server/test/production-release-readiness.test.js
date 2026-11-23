import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { collectProductionReleaseReadiness, collectProductionReleaseReadinessWithControlPlane, PRODUCTION_HUMAN_DECISION_GATES } from '../production-release-readiness.js';
import { createTenantDeploymentControlPlaneRepository } from '../control-plane/tenant-deployment-repository.js';
import { PRODUCTION_RUNTIME_REQUIRED_ENVIRONMENT_VARIABLES } from '../production-runtime-environment.js';
import { PRODUCTION_WORKER_ENVIRONMENT_SELECTORS, PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS } from '../production-worker-runtime.js';
import { BACKUP_WORKER_ENVIRONMENT_SELECTORS } from '../db/backup-worker-runtime-config.js';
import { qaRetentionWorkerSpecs } from '../db/qa-retention-workers.js';
import { PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS } from '../runtime-lease-policy.js';

const command = new URL('../production-release-readiness.js', import.meta.url);
const TENANT_MAINTENANCE = [
  'idempotency-retention',
  'rate-limit-retention',
  'policy-job-retention',
  'oidc-login-transaction-retention',
  'claim-export-retention',
  'contact-challenge-expiry',
  'backup-restore-session-reconciliation',
];
const workerKindToManifestField = Object.freeze({
  'document-scanner': 'documentScanner', 'policy-extraction': 'policyExtraction', 'claim-export': 'claimExport',
  'portal-delivery': 'portalDelivery', 'automation-schedule': 'automationSchedule', backup: 'backup',
  'provider-sync': 'providerSync',
  'idempotency-retention': 'idempotencyRetention', 'rate-limit-retention': 'rateLimitRetention',
  'policy-job-retention': 'policyJobRetention', 'oidc-login-transaction-retention': 'oidcLoginTransactionRetention',
  'claim-export-retention': 'claimExportRetention', 'contact-challenge-expiry': 'contactChallengeExpiry',
  'backup-restore-session-reconciliation': 'backupRestoreSessionReconciliation',
});
const syntheticallyCompleteProductionEnvironment = () => ({
  ...Object.fromEntries(Object.values(PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS).flatMap(({ ttlMs, heartbeatMs }) => [[ttlMs, '3000'], [heartbeatMs, '500']])),
  OCS_RUNTIME: 'production',
  OCS_AGENCY_ID: '11111111-1111-4111-8111-111111111111',
  OCS_RUNTIME_ID: '31111111-1111-4111-8111-111111111111',
  OCS_DEPLOYMENT_GENERATION: '1',
  OCS_AGENCY_API_RUNTIME_LEASE_TTL_MS: '30000',
  OCS_AGENCY_API_RUNTIME_LEASE_HEARTBEAT_MS: '5000',
  OCS_WORKER_RUNTIME_ID: '51111111-1111-4111-8111-111111111111',
  OCS_BACKUP_WORKER_RUNTIME_ID: 'a1111111-1111-4111-8111-111111111111',
  OCS_RELEASE_ID: 'ocs-2026.11.04+test',
  OCS_TENANT_PUBLIC_ORIGIN: 'https://ocs.example.invalid',
  OCS_RUNTIME_COMPOSITION_ID: 'synthetic-test',
  DATABASE_URL: 'postgres://ocs_app@db.example.invalid/ocs?sslmode=verify-full',
  OCS_PUBLIC_ORIGIN: 'https://ocs.example.invalid',
  OCS_OIDC_ISSUER: 'https://identity.example.invalid',
  OCS_OIDC_CLIENT_ID: 'synthetic-client',
  OCS_OIDC_AUTHORIZATION_ENDPOINT: 'https://identity.example.invalid/authorize',
  OCS_OIDC_TOKEN_ENDPOINT: 'https://identity.example.invalid/token',
  OCS_OIDC_JWKS_URI: 'https://identity.example.invalid/keys',
  OCS_OIDC_REDIRECT_URI: 'https://ocs.example.invalid/v1/auth/oidc/callback',
  OCS_OIDC_REQUIRED_ACR: 'synthetic-mfa',
  OCS_OIDC_REQUIRED_AMR: 'pwd,mfa',
  OCS_SECRET_REF_DATABASE_PASSWORD: 'vault/ocs/db',
  OCS_SECRET_REF_OIDC_COOKIE_KEY_RING: 'vault/ocs/oidc',
  OCS_SECRET_REF_RATE_LIMIT_HMAC_KEY_RING: 'vault/ocs/rate',
  OCS_SECRET_REF_CURSOR_SIGNING_KEY_RING: 'vault/ocs/cursor',
  OCS_SECRET_REF_CONTACT_CHALLENGE_KEY_RING: 'vault/ocs/contact',
  OCS_SECRET_REF_PORTAL_DELIVERY_ENCRYPTION_KEY_RING: 'vault/ocs/portal-delivery/encryption',
  OCS_DOCUMENT_ROOT: '/tmp/ocs-synthetic-production-documents',
  OCS_SCANNER_WORKER_ENABLED: '1',
  OCS_SCANNER_WORKER_COMPOSITION_ID: 'synthetic-scanner',
  OCS_POLICY_EXTRACTION_WORKER_ENABLED: '1',
  OCS_POLICY_EXTRACTION_WORKER_COMPOSITION_ID: 'synthetic-policy',
  OCS_CLAIM_EXPORT_WORKER_ENABLED: '1',
  OCS_CLAIM_EXPORT_WORKER_COMPOSITION_ID: 'synthetic-export',
  OCS_PORTAL_DELIVERY_WORKER_ENABLED: '1',
  OCS_PORTAL_DELIVERY_WORKER_COMPOSITION_ID: 'synthetic-portal',
  OCS_AUTOMATION_SCHEDULE_WORKER_ENABLED: '1',
  OCS_AUTOMATION_SCHEDULE_WORKER_COMPOSITION_ID: 'synthetic-automation-schedule',
  OCS_PROVIDER_SYNC_WORKER_ENABLED: '1',
  OCS_PROVIDER_SYNC_WORKER_COMPOSITION_ID: 'synthetic-provider-sync',
  OCS_BACKUP_WORKER_ENABLED: '1',
  OCS_BACKUP_WORKER_COMPOSITION_ID: 'synthetic-backup',
  OCS_IDEMPOTENCY_RETENTION_WORKER_ENABLED: '1',
  OCS_IDEMPOTENCY_RETENTION_WORKER_COMPOSITION_ID: 'synthetic-idempotency-retention',
  OCS_RATE_LIMIT_RETENTION_WORKER_ENABLED: '1',
  OCS_RATE_LIMIT_RETENTION_WORKER_COMPOSITION_ID: 'synthetic-rate-limit-retention',
  OCS_POLICY_JOB_RETENTION_WORKER_ENABLED: '1',
  OCS_POLICY_JOB_RETENTION_WORKER_COMPOSITION_ID: 'synthetic-policy-job-retention',
  OCS_OIDC_LOGIN_TRANSACTION_RETENTION_WORKER_ENABLED: '1',
  OCS_OIDC_LOGIN_TRANSACTION_RETENTION_WORKER_COMPOSITION_ID: 'synthetic-oidc-retention',
  OCS_CLAIM_EXPORT_RETENTION_WORKER_ENABLED: '1',
  OCS_CLAIM_EXPORT_RETENTION_WORKER_COMPOSITION_ID: 'synthetic-claim-export-retention',
  OCS_CONTACT_CHALLENGE_EXPIRY_WORKER_ENABLED: '1',
  OCS_CONTACT_CHALLENGE_EXPIRY_WORKER_COMPOSITION_ID: 'synthetic-contact-challenge-expiry',
  OCS_BACKUP_RESTORE_SESSION_RECONCILIATION_WORKER_ENABLED: '1',
  OCS_BACKUP_RESTORE_SESSION_RECONCILIATION_WORKER_COMPOSITION_ID: 'synthetic-restore-reconciler',
});

function signedActiveManifestFor(env, privateKey) {
  const workers = ['documentScanner','policyExtraction','claimExport','portalDelivery','automationSchedule','providerSync','backup','idempotencyRetention','rateLimitRetention','policyJobRetention','oidcLoginTransactionRetention','claimExportRetention','contactChallengeExpiry','backupRestoreSessionReconciliation'];
  const scannerUpdater = generateKeyPairSync('ed25519');
  return {
    schemaVersion: 6, deploymentId: randomUUID(), agencyId: env.OCS_AGENCY_ID, generation: Number(env.OCS_DEPLOYMENT_GENERATION),
    status: 'active', runtimeId: env.OCS_RUNTIME_ID, publicOrigin: env.OCS_PUBLIC_ORIGIN, releaseId: env.OCS_RELEASE_ID,
    resourceBindings: { database: `db:${randomUUID()}`, objectStorage: `objects:${randomUUID()}`, encryptionKeys: `keys:${randomUUID()}`, workerQueue: `queue:${randomUUID()}`, backups: `backup:${randomUUID()}` },
    workerRuntimeIds: Object.fromEntries(workers.map((name) => [name, randomUUID()])),
    workerLeasePolicies: Object.fromEntries(workers.map((name) => [name, { ttlMs: 3000, heartbeatMs: 500 }])),
    apiRuntimeLeasePolicy: { ttlMs: Number(env.OCS_AGENCY_API_RUNTIME_LEASE_TTL_MS), heartbeatMs: Number(env.OCS_AGENCY_API_RUNTIME_LEASE_HEARTBEAT_MS) },
    scannerSignatureProvenance: { publicKeys: [{ keyId: 'readiness-updater-v1', publicKeyPem: scannerUpdater.publicKey.export({ type: 'spki', format: 'pem' }) }] },
  };
}

function signedManifestInventoryPool(manifest, privateKey, keyId = 'readiness-test', workerLeaseRows = undefined) {
  const payload = Buffer.from(JSON.stringify(manifest));
  const deployment = {
    manifest_payload: payload, manifest_signature: sign(null, payload, privateKey), manifest_key_id: keyId,
    manifest_sha256: createHash('sha256').update(payload).digest(),
  };
  const leaseRows = workerLeaseRows ?? Object.entries(workerKindToManifestField).map(([worker_kind, field]) => ({
    agency_id: manifest.agencyId, deployment_id: manifest.deploymentId, worker_kind,
    worker_runtime_id: manifest.workerRuntimeIds[field], event_type: 'renewed', unexpired: true,
    lease_duration_ms: manifest.workerLeasePolicies[field].ttlMs,
  }));
  return {
    async connect() {
      return {
        async query(sql, values = []) {
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql.startsWith('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')) return { rows: [], rowCount: null };
          if (sql.includes('FROM ocs_control.tenant_deployments ORDER BY agency_id, generation')) return { rows: [deployment], rowCount: 1 };
          if (sql.includes('FROM ocs_control.tenant_deployment_resources')) return { rows: Object.entries(manifest.resourceBindings).map(([resource_kind, resource_id]) => ({ deployment_id: manifest.deploymentId, agency_id: manifest.agencyId, resource_kind, resource_id })), rowCount: 5 };
          if (sql.includes('FROM ocs_control.tenant_deployment_workers')) return { rows: Object.entries(manifest.workerRuntimeIds).map(([worker_kind, runtime_id]) => ({ deployment_id: manifest.deploymentId, worker_kind, runtime_id })), rowCount: Object.keys(manifest.workerRuntimeIds).length };
          if (sql.includes('FROM ocs_control.tenant_runtime_lease_events')) return { rows: leaseRows, rowCount: leaseRows.length };
          throw new Error('Unexpected synthetic readiness query.');
        },
        release() {},
      };
    },
    async query() { return { rows: [], rowCount: 0 }; },
  };
}

test('release readiness reports local blockers and external evidence as unverified without connecting', () => {
  const report = collectProductionReleaseReadiness({ env: {} });
  assert.equal(report.status, 'blocked');
  assert.equal(report.ready, false);
  assert.equal(report.externalConnectionsAttempted, false);
  assert.equal(report.checks.find(({ name }) => name === 'application.configuration').status, 'blocked');
  assert.equal(report.checks.find(({ name }) => name === 'application.configuration').code, 'configuration_missing_or_invalid');
  assert.equal(report.checks.find(({ name }) => name === 'application.static_composition').status, 'blocked');
  assert.equal(report.checks.find(({ name }) => name === 'application.static_composition').code, 'production_configuration_unavailable');
  assert.equal(report.checks.find(({ name }) => name === 'application.resource_readiness_attestation').status, 'blocked');
  const missingLeasePolicy = report.checks.find(({ name }) => name === 'lease.document-scanner');
  assert.equal(missingLeasePolicy?.status, 'blocked');
  assert.equal(missingLeasePolicy?.code, 'runtime_lease_policy_missing_or_invalid');
  assert.deepEqual(missingLeasePolicy?.requirements.environmentVariables, Object.values(PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS['document-scanner']));
  const apiLeasePolicy = report.checks.find(({ name }) => name === 'lease.agency-api');
  assert.equal(apiLeasePolicy?.status, 'blocked');
  assert.equal(apiLeasePolicy?.requirements.dedicatedAgencyApiRuntimeRequired, true);
  assert.equal(Object.hasOwn(apiLeasePolicy?.requirements ?? {}, 'dedicatedAgencyWorkerRequired'), false);
  const backupLeasePolicy = report.checks.find(({ name }) => name === 'lease.backup');
  assert.equal(backupLeasePolicy?.status, 'blocked');
  assert.equal(report.checks.find(({ name }) => name === 'worker.backup')?.requirements.operationScopedHeartbeatAndFencingRequired, true);
  assert.equal(report.checks.find(({ name }) => name === 'application.resource_readiness_attestation').code, 'resource_readiness_authority_not_registered');
  const attestationPolicy = report.checks.find(({ name }) => name === 'application.resource_attestation_policy');
  assert.equal(attestationPolicy?.status, 'blocked');
  assert.equal(attestationPolicy?.code, 'resource_attestation_freshness_policy_not_approved');
  assert.equal(attestationPolicy?.requirements.maxAgeRequiresHumanApproval, true);
  const attestationKeys = report.checks.find(({ name }) => name === 'application.resource_attestation_key_lifecycle');
  assert.equal(attestationKeys?.status, 'blocked');
  assert.equal(attestationKeys?.code, 'per_agency_attestation_key_registry_not_registered');
  assert.equal(attestationKeys?.requirements.dedicatedAgencyKeyCustodyRequired, true);
  const recoveryAuthority = report.checks.find(({ name }) => name === 'application.resource_attestation_recovery_authority');
  assert.equal(recoveryAuthority?.status, 'blocked');
  assert.equal(recoveryAuthority?.code, 'independent_agency_recovery_authority_not_registered');
  assert.equal(recoveryAuthority?.requirements.recoveryAuthorityMustNotDependOnTheCompromisedKey, true);
  assert.equal(report.checks.find(({ name }) => name === 'worker.document-scanner').status, 'blocked');
  assert.equal(report.checks.find(({ name }) => name === 'worker.document-scanner').code, 'worker_configuration_missing_or_invalid');
  assert.equal(report.checks.find(({ name }) => name === 'worker.portal-delivery').status, 'blocked');
  assert.equal(report.checks.find(({ name }) => name === 'worker.automation-schedule').status, 'blocked');
  assert.equal(report.checks.find(({ name }) => name === 'worker.automation-schedule').code, 'worker_configuration_missing_or_invalid');
  assert.equal(report.checks.find(({ name }) => name === 'worker.provider-sync').status, 'blocked');
  const blobRetentionWorker = report.checks.find(({ name }) => name === 'worker.document-blob-retention');
  assert.equal(blobRetentionWorker?.status, 'blocked');
  assert.equal(blobRetentionWorker?.code, 'worker_composition_not_registered');
  assert.deepEqual(blobRetentionWorker?.requirements, {
    signedManifestWorkerIdentityDefined: true,
    dedicatedStaticCompositionRequired: true,
    productionSelectorAndEntrypointNotRegistered: true,
    storageProviderConformanceRequiredBeforeEffects: true,
  });
  const blobRetentionLease = report.checks.find(({ name }) => name === 'lease.document-blob-retention');
  assert.equal(blobRetentionLease?.status, 'blocked');
  assert.equal(blobRetentionLease?.code, 'runtime_lease_policy_not_registered');
  assert.equal(blobRetentionLease?.requirements.signedManifestLeasePolicyMustBeMatched, true);
  assert.equal(blobRetentionLease?.requirements.effectExecutionMustRemainDisabledUntilCompositionIsReviewed, true);
  assert.deepEqual(report.checks.find(({ name }) => name === 'worker.automation-schedule').requirements.environmentVariables, PRODUCTION_WORKER_ENVIRONMENT_SELECTORS['automation-schedule']);
  for (const maintenanceKind of TENANT_MAINTENANCE) {
    const maintenance = report.checks.find(({ name }) => name === `maintenance.${maintenanceKind}`);
    assert.equal(maintenance?.status, 'blocked', maintenanceKind);
    assert.equal(maintenance?.code, 'worker_configuration_missing_or_invalid', maintenanceKind);
    assert.equal(maintenance?.requirements.tenantScopedRuntimeRequired, true, maintenanceKind);
    assert.equal(maintenance?.requirements.authenticatedTenantDeploymentWorkerRequired, true, maintenanceKind);
    assert.equal(maintenance?.requirements.manifestWorkerRuntimeIdRequired, true, maintenanceKind);
    assert.deepEqual(maintenance?.requirements.environmentVariables, PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS[maintenanceKind]);
  }
  assert.equal(report.checks.find(({ name }) => name === 'worker.backup').status, 'blocked');
  assert.equal(report.checks.find(({ name }) => name === 'database.schema_parity').status, 'not_verified');
  const restoreGate = report.checks.find(({ name }) => name === 'tenant_backup_restore');
  assert.equal(restoreGate.status, 'not_verified');
  assert.deepEqual(restoreGate.requirements, {
    oneDedicatedRestoreTargetPerAgencyRequired: true,
    signedDeploymentDatabaseBindingMustMatchRestoreTarget: true,
    temporaryRestoreSessionCleanupReceiptRequired: true,
    crashSafeRestoreSessionLedgerAndReconcilerRequired: true,
    cleanupMustBeIdempotentAcrossLostAcknowledgements: true,
    cancellationAndDecryptedBufferZeroizationMustBeVerified: true,
    realAgencyBackupRestoreRehearsalRequired: true,
  });
  assert.equal(report.checks.find(({ name }) => name === 'runtime_operations').status, 'not_verified',
    'local safe observation hooks do not count as production monitoring or operator review');
  assert.equal(report.checks.find(({ name }) => name === 'deployment_authorization').status, 'not_verified');
  assert.deepEqual(report.checks.find(({ name }) => name === 'application.configuration').requirements.environmentVariables,[...PRODUCTION_RUNTIME_REQUIRED_ENVIRONMENT_VARIABLES]);
  for(const [workerKind,environmentVariables] of Object.entries(PRODUCTION_WORKER_ENVIRONMENT_SELECTORS)){
    assert.deepEqual(report.checks.find(({ name }) => name === `worker.${workerKind}`).requirements.environmentVariables,environmentVariables,workerKind);
  }
  assert.deepEqual(report.checks.find(({ name }) => name === 'worker.backup').requirements.environmentVariables,BACKUP_WORKER_ENVIRONMENT_SELECTORS);
  assert.doesNotMatch(JSON.stringify(report),/example\.invalid|vault\/ocs|synthetic-client/);
  assert.equal(report.externalConnectionsAttempted, false, 'readiness inventory is descriptive and must not connect while auditing telemetry gates');
});

test('production readiness maps human decisions to real checks without treating proposals as approval', () => {
  const report = collectProductionReleaseReadiness({ env: {} });
  const knownChecks = new Set(report.checks.map(({ name }) => name));
  assert.deepEqual(report.humanDecisionGates, PRODUCTION_HUMAN_DECISION_GATES);
  assert.deepEqual(report.humanDecisionGates.map(({ id }) => id), ['D-14', 'D-15', 'D-16', 'D-17', 'D-18', 'D-19']);
  assert.ok(report.humanDecisionGates.find(({ id }) => id === 'D-19')?.readinessChecks.includes('worker.document-blob-retention'));
  for (const decision of report.humanDecisionGates) {
    assert.equal(decision.approvalRequired, true);
    assert.ok(decision.readinessChecks.length > 0, `${decision.id} must identify readiness dependencies`);
    for (const checkName of decision.readinessChecks) assert.ok(knownChecks.has(checkName), `${decision.id} references unknown readiness check ${checkName}`);
    assert.equal(Object.hasOwn(decision, 'approved'), false, 'a proposal must not imply that the human gate was approved');
  }
  assert.equal(report.ready, false);
  assert.equal(report.externalConnectionsAttempted, false);
});

test('release readiness blocks agency environments without an authenticated dedicated deployment manifest', () => {
  const report = collectProductionReleaseReadiness({ env: syntheticallyCompleteProductionEnvironment() });
  const manifest = report.checks.find(({ name }) => name === 'application.tenant_deployment_manifest');
  assert.equal(manifest?.status, 'blocked');
  assert.equal(manifest?.code, 'control_plane_manifest_not_registered');
  assert.equal(report.checks.find(({ name }) => name === 'application.worker_runtime_leases')?.code, 'worker_runtime_lease_inventory_unavailable');
  assert.deepEqual(manifest?.requirements, {
    versionedPerAgencyManifestRequired: true,
    authenticatedControlPlaneAuthorityRequired: true,
    dedicatedResourceInventoryRequired: true,
  });
  const attestation = report.checks.find(({ name }) => name === 'application.resource_readiness_attestation');
  assert.equal(attestation?.status, 'blocked');
  assert.equal(attestation?.requirements.signedProviderAttestationRequired, true);
  assert.equal(attestation?.requirements.trustedProviderSigningKeysRequired, true);
  assert.equal(report.ready, false);
  assert.equal(report.externalConnectionsAttempted, false);
});

test('release readiness exposes only aggregate dedicated restore-provider coverage and blocks an unregistered inventory', () => {
  const report = collectProductionReleaseReadiness({ env: syntheticallyCompleteProductionEnvironment() });
  const coverage = report.checks.find(({ name }) => name === 'tenant_backup_restore.provider_coverage');
  assert.deepEqual(coverage, {
    name: 'tenant_backup_restore.provider_coverage',
    status: 'blocked', code: 'active_agency_inventory_unavailable',
    activeAgencyCount: null, registeredProviderCount: 0,
    coveredAgencyCount: null, missingProviderCount: null, unexpectedProviderCount: null,
    requirements: {
      dedicatedEnvironmentPerAgency: true,
      authenticatedActiveAgencyInventoryRequired: true,
      exactAgencyToRestoreProviderCoverageRequired: true,
      staleOrUnassignedProviderRegistrationsRejected: true,
      diagnosticsContainAggregateCountsOnly: true,
    },
  });
  assert.equal(report.ready, false);
  assert.equal(report.externalConnectionsAttempted, false);
  assert.doesNotMatch(JSON.stringify(coverage), /agencyId|11111111|synthetic/);
});

test('explicit control-plane readiness reads aggregate coverage while default CLI remains offline', async () => {
  const { privateKey: _privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pool = {
    async connect() {
      return {
        async query(sql) {
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql.startsWith('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')) return { rows: [], rowCount: null };
          if (sql.includes('FROM ocs_control.tenant_deployments ORDER BY agency_id, generation')) return { rows: [], rowCount: 0 };
          throw new Error('Unexpected synthetic control-plane query.');
        },
        release() {},
      };
    },
    async query() { return { rows: [], rowCount: 0 }; },
  };
  const controlPlaneRepository = createTenantDeploymentControlPlaneRepository({
    pool, signManifestBytes: async () => { throw new Error('Not used by read-only readiness.'); },
    trustedPublicKeys: new Map([['readiness-test', publicKey]]), activeSigningKeyId: 'readiness-test',
  });
  const local = collectProductionReleaseReadiness({ env: {} });
  assert.equal(local.externalConnectionsAttempted, false);
  const report = await collectProductionReleaseReadinessWithControlPlane({ env: {}, controlPlaneRepository });
  const coverage = report.checks.find(({ name }) => name === 'tenant_backup_restore.provider_coverage');
  assert.equal(coverage?.status, 'blocked');
  assert.equal(coverage?.code, 'dedicated_provider_coverage_incomplete');
  assert.equal(coverage?.activeAgencyCount, 0);
  assert.equal(coverage?.registeredProviderCount, 0);
  assert.equal(report.ready, false);
  assert.equal(report.externalConnectionsAttempted, true);
  assert.doesNotMatch(JSON.stringify(coverage), /agencyId|privateKey|readiness-test/);

  const rejected = await collectProductionReleaseReadinessWithControlPlane({ env: {}, controlPlaneRepository: { async readActiveDeploymentInventory() { throw new Error('not branded'); } } });
  assert.equal(rejected.externalConnectionsAttempted, false, 'an unbranded repository is rejected before any read attempt');
});

test('read-only release readiness binds the signed active manifest to the configured agency runtime generation origin release and lease policy', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const keyId = 'readiness-test';
  const env = syntheticallyCompleteProductionEnvironment();
  const makeRepository = (manifest, workerLeaseRows = undefined) => createTenantDeploymentControlPlaneRepository({
    pool: signedManifestInventoryPool(manifest, privateKey, keyId, workerLeaseRows),
    signManifestBytes: async () => { throw new Error('Read-only readiness must not sign or mutate.'); },
    trustedPublicKeys: new Map([[keyId, publicKey]]), activeSigningKeyId: keyId,
  });
  const manifest = signedActiveManifestFor(env, privateKey);
  const matching = await collectProductionReleaseReadinessWithControlPlane({ env, controlPlaneRepository: makeRepository(manifest) });
  assert.deepEqual(matching.humanDecisionGates, PRODUCTION_HUMAN_DECISION_GATES,
    'enriching the readiness report from a signed inventory must preserve human approval gates');
  const manifestCheck = matching.checks.find(({ name }) => name === 'application.tenant_deployment_manifest');
  assert.deepEqual(manifestCheck, {
    name: 'application.tenant_deployment_manifest', status: 'passed', code: 'active_manifest_matches_runtime',
    requirements: {
      versionedPerAgencyManifestRequired: true,
      authenticatedControlPlaneAuthorityRequired: true,
      dedicatedResourceInventoryRequired: true,
      agencyRuntimeGenerationReleaseOriginAndLeasePolicyMustMatch: true,
      signedInventoryVerifiedReadOnly: true,
    },
  });
  assert.equal(matching.externalConnectionsAttempted, true);
  assert.deepEqual(matching.checks.find(({ name }) => name === 'application.worker_runtime_leases'), {
    name: 'application.worker_runtime_leases', status: 'passed', code: 'all_expected_workers_have_current_leases',
    expectedWorkerCount: 14, matchedWorkerCount: 14, missingWorkerCount: 0, mismatchedWorkerCount: 0,
    inactiveLeaseCount: 0, expiredLeaseCount: 0, deploymentMismatchCount: 0, leaseDurationMismatchCount: 0,
    unexpectedActiveLeaseCount: 0,
    requirements: { everyExpectedWorkerMustHoldCurrentControlPlaneLease: true, activeSignedDeploymentWorkerIdsAndLeasePoliciesAreTheExpectedSource: true, inventoryDiagnosticsContainAggregateCountsOnly: true },
  });
  assert.equal(matching.ready, false, 'a matching manifest does not satisfy separate provider, worker, schema, restore, operations, or release approval gates');
  assert.doesNotMatch(JSON.stringify(manifestCheck), /11111111|31111111|ocs\.example|database|privateKey|readiness-test/);

  const mismatches = [
    ['generation', { ...env, OCS_DEPLOYMENT_GENERATION: '2' }],
    ['runtime identity', { ...env, OCS_RUNTIME_ID: randomUUID() }],
    ['release identity', { ...env, OCS_RELEASE_ID: 'ocs-other-release' }],
    ['API lease policy', { ...env, OCS_AGENCY_API_RUNTIME_LEASE_TTL_MS: '60000' }],
  ];
  for (const [label, mismatchedEnv] of mismatches) {
    const result = await collectProductionReleaseReadinessWithControlPlane({ env: mismatchedEnv, controlPlaneRepository: makeRepository(manifest) });
    const check = result.checks.find(({ name }) => name === 'application.tenant_deployment_manifest');
    assert.equal(check?.status, 'blocked', `${label} mismatch must block`);
    assert.equal(check?.code, 'active_manifest_not_found_or_runtime_mismatch');
  }

  const originManifest = { ...manifest, publicOrigin: 'https://different.example.invalid' };
  const originMismatch = await collectProductionReleaseReadinessWithControlPlane({ env, controlPlaneRepository: makeRepository(originManifest) });
  assert.equal(originMismatch.checks.find(({ name }) => name === 'application.tenant_deployment_manifest')?.status, 'blocked');

  const matchingRows = Object.entries(workerKindToManifestField).map(([worker_kind, field]) => ({
    agency_id: manifest.agencyId, deployment_id: manifest.deploymentId, worker_kind,
    worker_runtime_id: manifest.workerRuntimeIds[field], event_type: 'renewed', unexpired: true,
    lease_duration_ms: manifest.workerLeasePolicies[field].ttlMs,
  }));
  const mismatchCases = [
    ['missing worker', (rows) => rows.slice(1), { missingWorkerCount: 1 }],
    ['expired lease', (rows) => [{ ...rows[0], unexpired: false }, ...rows.slice(1)], { mismatchedWorkerCount: 1, expiredLeaseCount: 1 }],
    ['lease for another deployment', (rows) => [{ ...rows[0], deployment_id: randomUUID() }, ...rows.slice(1)], { mismatchedWorkerCount: 1, deploymentMismatchCount: 1, unexpectedActiveLeaseCount: 1 }],
    ['lease policy duration', (rows) => [{ ...rows[0], lease_duration_ms: rows[0].lease_duration_ms + 1000 }, ...rows.slice(1)], { mismatchedWorkerCount: 1, leaseDurationMismatchCount: 1, unexpectedActiveLeaseCount: 1 }],
    ['unregistered active runtime', (rows) => [...rows, { ...rows[0], worker_runtime_id: randomUUID() }], { unexpectedActiveLeaseCount: 1 }],
    ['released lease', (rows) => [{ ...rows[0], event_type: 'revoked' }, ...rows.slice(1)], { mismatchedWorkerCount: 1, inactiveLeaseCount: 1 }],
  ];
  for (const [label, mutate, expectedCounts] of mismatchCases) {
    const result = await collectProductionReleaseReadinessWithControlPlane({ env, controlPlaneRepository: makeRepository(manifest, mutate(matchingRows)) });
    const check = result.checks.find(({ name }) => name === 'application.worker_runtime_leases');
    assert.equal(check?.status, 'blocked', `${label} mismatch must block`);
    for (const [key, value] of Object.entries(expectedCounts)) assert.equal(check?.[key], value, `${label}: ${key}`);
    assert.equal(check?.matchedWorkerCount + check?.missingWorkerCount + check?.mismatchedWorkerCount, check?.expectedWorkerCount,
      `${label}: every expected worker is classified exactly once`);
    assert.equal(check?.mismatchedWorkerCount,
      check?.inactiveLeaseCount + check?.expiredLeaseCount + check?.deploymentMismatchCount + check?.leaseDurationMismatchCount,
      `${label}: mismatch reasons are mutually exclusive and exhaustive`);
    assert.doesNotMatch(JSON.stringify(check), /11111111|worker_runtime_id|runtimeId/);
  }
});

test('schema v7 retention identity is included in signed lease coverage while its unregistered process gates stay blocked', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const keyId = 'readiness-v7-test';
  const env = syntheticallyCompleteProductionEnvironment();
  const base = signedActiveManifestFor(env, privateKey);
  const manifest = {
    ...base,
    schemaVersion: 7,
    workerRuntimeIds: { ...base.workerRuntimeIds, documentBlobRetention: randomUUID() },
    workerLeasePolicies: { ...base.workerLeasePolicies, documentBlobRetention: { ttlMs: 3000, heartbeatMs: 500 } },
  };
  const manifestFields = { ...workerKindToManifestField, 'document-blob-retention': 'documentBlobRetention' };
  const leaseRows = Object.entries(manifestFields).map(([worker_kind, field]) => ({
    agency_id: manifest.agencyId,
    deployment_id: manifest.deploymentId,
    worker_kind,
    worker_runtime_id: manifest.workerRuntimeIds[field],
    event_type: 'renewed',
    unexpired: true,
    lease_duration_ms: manifest.workerLeasePolicies[field].ttlMs,
  }));
  const makeRepository = (rows) => createTenantDeploymentControlPlaneRepository({
    pool: signedManifestInventoryPool(manifest, privateKey, keyId, rows),
    signManifestBytes: async () => { throw new Error('Read-only readiness must not sign or mutate.'); },
    trustedPublicKeys: new Map([[keyId, publicKey]]),
    activeSigningKeyId: keyId,
  });

  const report = await collectProductionReleaseReadinessWithControlPlane({ env, controlPlaneRepository: makeRepository(leaseRows) });
  const workerCoverage = report.checks.find(({ name }) => name === 'application.worker_runtime_leases');
  assert.deepEqual({
    status: workerCoverage?.status,
    expected: workerCoverage?.expectedWorkerCount,
    matched: workerCoverage?.matchedWorkerCount,
    missing: workerCoverage?.missingWorkerCount,
    mismatched: workerCoverage?.mismatchedWorkerCount,
  }, { status: 'passed', expected: 15, matched: 15, missing: 0, mismatched: 0 });
  assert.equal(report.checks.find(({ name }) => name === 'application.tenant_deployment_manifest')?.status, 'passed');
  assert.equal(report.checks.find(({ name }) => name === 'worker.document-blob-retention')?.code, 'worker_composition_not_registered');
  assert.equal(report.checks.find(({ name }) => name === 'lease.document-blob-retention')?.code, 'runtime_lease_policy_not_registered');
  assert.equal(report.ready, false, 'valid signed lease coverage does not imply a reviewed provider composition or runtime policy');
  assert.equal(report.externalConnectionsAttempted, true, 'this test reads only its synthetic in-memory PostgreSQL adapter');
  assert.doesNotMatch(JSON.stringify(workerCoverage), /11111111|documentBlobRetention|worker_runtime_id|runtimeId/);

  const negativeCases = [
    ['missing retention lease', leaseRows.filter(({ worker_kind }) => worker_kind !== 'document-blob-retention'), { missingWorkerCount: 1 }],
    ['expired retention lease', leaseRows.map((row) => row.worker_kind === 'document-blob-retention' ? { ...row, unexpired: false } : row), { expiredLeaseCount: 1, mismatchedWorkerCount: 1 }],
    ['duration mismatch', leaseRows.map((row) => row.worker_kind === 'document-blob-retention' ? { ...row, lease_duration_ms: row.lease_duration_ms + 100 } : row), { leaseDurationMismatchCount: 1, mismatchedWorkerCount: 1 }],
    ['runtime ID mismatch', leaseRows.map((row) => row.worker_kind === 'document-blob-retention' ? { ...row, worker_runtime_id: randomUUID() } : row), { missingWorkerCount: 1, unexpectedActiveLeaseCount: 1 }],
  ];
  for (const [label, rows, expected] of negativeCases) {
    const candidate = await collectProductionReleaseReadinessWithControlPlane({ env, controlPlaneRepository: makeRepository(rows) });
    const coverage = candidate.checks.find(({ name }) => name === 'application.worker_runtime_leases');
    assert.equal(coverage?.status, 'blocked', `${label} must block signed v7 lease coverage`);
    for (const [field, value] of Object.entries(expected)) assert.equal(coverage?.[field], value, `${label}: ${field}`);
    assert.equal(coverage?.matchedWorkerCount + coverage?.missingWorkerCount + coverage?.mismatchedWorkerCount, 15,
      `${label}: all 15 signed v7 worker identities are classified`);
    assert.doesNotMatch(JSON.stringify(coverage), /11111111|documentBlobRetention|worker_runtime_id|runtimeId/);
  }
});

test('release readiness inventories every local QA retention process as a missing tenant runtime', () => {
  const localQaEnv = {
    OCS_QA_ENABLE_RETENTION: '1',
    OCS_POLICY_JOB_RETENTION_MS: String(120 * 24 * 60 * 60 * 1000),
    OCS_OIDC_LOGIN_TRANSACTION_RETENTION_MS: String(60 * 60 * 1000),
    ADMIN_DATABASE_URL: `postgres://ocs_admin:synthetic@127.0.0.1:${process.env.OCS_LOCAL_DB_PORT ?? '55432'}/ocs_qa`,
  };
  const qaProcessNames = qaRetentionWorkerSpecs({ env: localQaEnv }).map(({ script }) => path.basename(script));
  assert.deepEqual(qaProcessNames, [
    'idempotency-retention-worker.js',
    'rate-limit-retention-worker.js',
    'policy-extraction-job-retention-worker.js',
    'oidc-login-transaction-retention-worker.js',
    'claim-export-retention-worker.js',
  ]);
  const qaMaintenanceProcesses = new Map([
    ['idempotency-retention', 'idempotency-retention-worker.js'],
    ['rate-limit-retention', 'rate-limit-retention-worker.js'],
    ['policy-job-retention', 'policy-extraction-job-retention-worker.js'],
    ['oidc-login-transaction-retention', 'oidc-login-transaction-retention-worker.js'],
    ['claim-export-retention', 'claim-export-retention-worker.js'],
  ]);
  for (const [maintenanceKind, filename] of qaMaintenanceProcesses) {
    assert.equal(qaProcessNames.includes(filename), true, maintenanceKind);
    const check = collectProductionReleaseReadiness({ env: {} }).checks.find(({ name }) => name === `maintenance.${maintenanceKind}`);
    assert.equal(check?.status, 'blocked', maintenanceKind);
      assert.equal(check?.requirements.tenantScopedRuntimeRequired, true, maintenanceKind);
  }
  const contactChallengeSource = readFileSync(new URL('../db/expire-contact-challenges.js', import.meta.url), 'utf8');
  assert.match(contactChallengeSource, /OCS_RUNTIME !== 'local-development'/);
  assert.equal(collectProductionReleaseReadiness({ env: {} }).checks.find(({ name }) => name === 'maintenance.contact-challenge-expiry')?.status, 'blocked');
});

test('release readiness command emits no configured secret values and exits closed', () => {
  const marker = 'synthetic-secret-must-not-appear';
  const child = spawnSync(process.execPath, [command.pathname], {
    encoding: 'utf8',
    env: { ...process.env, OCS_RUNTIME: 'production', OCS_SECRET_REF_DATABASE_PASSWORD: marker },
  });
  assert.equal(child.status, 1);
  assert.match(child.stdout, /"status":"blocked"/);
  assert.match(child.stdout, /"externalConnectionsAttempted":false/);
  assert.doesNotMatch(child.stdout + child.stderr, new RegExp(marker));
  assert.doesNotMatch(child.stdout + child.stderr, /postgres:\/\/|https:\/\//);
});

test('synthetically complete selectors still report every empty static composition as blocked', () => {
  const report = collectProductionReleaseReadiness({ env: syntheticallyCompleteProductionEnvironment() });
  const blockedNames = [
    'application.static_composition',
    'worker.document-scanner',
    'worker.policy-extraction',
    'worker.claim-export',
    'worker.portal-delivery',
    'worker.automation-schedule',
    ...TENANT_MAINTENANCE.map((kind) => `maintenance.${kind}`),
    'worker.backup',
  ];

  assert.equal(report.ready, false);
  assert.equal(report.status, 'blocked');
  assert.equal(report.externalConnectionsAttempted, false);
  assert.equal(report.checks.find(({ name }) => name === 'application.configuration').status, 'passed');
  for (const workerKind of Object.keys(PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS)) {
    assert.equal(report.checks.find(({ name }) => name === `lease.${workerKind}`)?.status, 'passed', workerKind);
  }
  assert.equal(report.checks.find(({ name }) => name === 'lease.agency-api')?.requirements.dedicatedAgencyApiRuntimeRequired, true);
  for (const name of blockedNames) {
    assert.equal(report.checks.find(({ name: checkName }) => checkName === name)?.status, 'blocked', name);
  }
  assert.equal(report.checks.find(({ name }) => name === 'application.static_composition').code, 'static_composition_unregistered');
  for (const name of blockedNames.filter((value) => value.startsWith('worker.'))) {
    if (name === 'worker.automation-schedule') {
      assert.equal(report.checks.find(({ name: checkName }) => checkName === name)?.code, 'worker_composition_unregistered', name);
      assert.deepEqual(report.checks.find(({ name: checkName }) => checkName === name)?.requirements.environmentVariables, PRODUCTION_WORKER_ENVIRONMENT_SELECTORS['automation-schedule']);
      continue;
    }
    if (name.startsWith('maintenance.')) {
      assert.equal(report.checks.find(({ name: checkName }) => checkName === name)?.code, 'production_composition_not_registered', name);
      assert.equal(report.checks.find(({ name: checkName }) => checkName === name)?.requirements.tenantScopedRuntimeRequired, true, name);
      assert.equal(report.checks.find(({ name: checkName }) => checkName === name)?.requirements.manifestWorkerRuntimeIdRequired, true, name);
      assert.deepEqual(report.checks.find(({ name: checkName }) => checkName === name)?.requirements.environmentVariables, PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS[name.slice('maintenance.'.length)]);
      continue;
    }
    assert.equal(report.checks.find(({ name: checkName }) => checkName === name)?.code, 'worker_composition_unregistered', name);
    assert.equal(report.checks.find(({ name: checkName }) => checkName === name)?.requirements.staticRegistrationRequired,true,name);
  }
  assert.equal(report.checks.find(({ name }) => name === 'application.static_composition')?.requirements.staticRegistrationRequired,true);
  assert.ok(report.checks.filter(({ status }) => status === 'not_verified').length > 0);
  assert.doesNotMatch(JSON.stringify(report), /db\.example\.invalid|identity\.example\.invalid|vault\/ocs|synthetic-client/);
});

test('lease readiness rejects heartbeat schedules without enough time to recover before TTL', () => {
  const env = syntheticallyCompleteProductionEnvironment();
  const selector = PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS['document-scanner'];
  env[selector.ttlMs] = '900';
  env[selector.heartbeatMs] = '301';
  const check = collectProductionReleaseReadiness({ env }).checks.find(({ name }) => name === 'lease.document-scanner');
  assert.equal(check?.status, 'blocked');
  assert.equal(check?.code, 'runtime_lease_policy_missing_or_invalid');
  assert.equal(check?.requirements.heartbeatMustBeAtMostOneThirdOfTtl, true);
});

test('readiness distinguishes a malformed runtime selector without reflecting it', () => {
  const marker = '../synthetic-provider-path';
  const env = { ...syntheticallyCompleteProductionEnvironment(), OCS_RUNTIME_COMPOSITION_ID: marker };
  const report = collectProductionReleaseReadiness({ env });
  const composition = report.checks.find(({ name }) => name === 'application.static_composition');
  assert.equal(composition?.status, 'blocked');
  assert.equal(composition?.code, 'runtime_selector_missing_or_invalid');
  assert.doesNotMatch(JSON.stringify(report), /synthetic-provider-path|db\.example\.invalid|identity\.example\.invalid|vault\/ocs/);
  assert.equal(report.externalConnectionsAttempted, false);
});
