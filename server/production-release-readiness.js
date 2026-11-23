import { pathToFileURL } from 'node:url';
import { parseProductionRuntimeConfig } from './production-runtime-config.js';
import { assertProductionCompositionRegistered, parseProductionCompositionSelection } from './production-runtime-registry.js';
import { productionRuntimeRegistry } from './production-runtime-static-registry.js';
import { assertProductionWorkerRegistered, parseProductionWorkerConfig } from './production-worker-runtime.js';
import { productionDocumentScannerWorkerRegistry } from './documents/scanner-worker-production-registry.js';
import { productionPolicyExtractionWorkerRegistry } from './documents/policy-extraction-worker-production-registry.js';
import { productionClaimExportWorkerRegistry } from './exports/claim-export-worker-production-registry.js';
import { productionPortalDeliveryWorkerRegistry } from './notifications/portal-delivery-worker-production-registry.js';
import { productionAutomationScheduleWorkerRegistry } from './automation/automation-schedule-worker-production-registry.js';
import { productionProviderSyncWorkerRegistry } from './imports/provider-sync-worker-production-registry.js';
import { assertBackupWorkerCompositionRegistered, parseBackupWorkerRuntimeConfig } from './db/backup-worker-runtime-config.js';
import { productionBackupWorkerRegistry } from './db/backup-worker-production-registry.js';
import { evaluateBackupRestoreTargetProviderCoverage } from './db/backup-restore-target-provider-registry.js';
import { productionBackupRestoreTargetProviderRegistry } from './db/backup-restore-target-production-registry.js';
import { assertTenantDeploymentControlPlaneRepository } from './control-plane/tenant-deployment-repository.js';
import { PRODUCTION_RUNTIME_REQUIRED_ENVIRONMENT_VARIABLES, PRODUCTION_RUNTIME_COMPOSITION_SELECTOR } from './production-runtime-environment.js';
import { PRODUCTION_WORKER_ENVIRONMENT_SELECTORS } from './production-worker-runtime.js';
import { PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS } from './production-worker-runtime.js';
import { productionMaintenanceWorkerRegistries } from './maintenance/production-maintenance-worker-registry.js';
import { BACKUP_WORKER_ENVIRONMENT_SELECTORS } from './db/backup-worker-runtime-config.js';
import { parseProductionRuntimeLeasePolicy, PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS } from './runtime-lease-policy.js';

const WORKERS = Object.freeze([
  ['document-scanner', productionDocumentScannerWorkerRegistry],
  ['policy-extraction', productionPolicyExtractionWorkerRegistry],
  ['claim-export', productionClaimExportWorkerRegistry],
  ['portal-delivery', productionPortalDeliveryWorkerRegistry],
  ['automation-schedule', productionAutomationScheduleWorkerRegistry],
  ['provider-sync', productionProviderSyncWorkerRegistry],
]);
const TENANT_MAINTENANCE = Object.freeze([
  'idempotency-retention',
  'rate-limit-retention',
  'policy-job-retention',
  'oidc-login-transaction-retention',
  'claim-export-retention',
  'contact-challenge-expiry',
  'backup-restore-session-reconciliation',
]);
const EXTERNAL_GATES = Object.freeze([
  ['database.schema_parity', 'database_connection_deliberately_not_attempted'],
  ['identity_provider', 'provider_connection_deliberately_not_attempted'],
  ['secret_custody', 'secret_service_deliberately_not_attempted'],
  ['private_storage', 'storage_connection_deliberately_not_attempted'],
  ['tenant_backup_restore', 'real_data_restore_not_verified', Object.freeze({
    oneDedicatedRestoreTargetPerAgencyRequired: true,
    signedDeploymentDatabaseBindingMustMatchRestoreTarget: true,
    temporaryRestoreSessionCleanupReceiptRequired: true,
    crashSafeRestoreSessionLedgerAndReconcilerRequired: true,
    cleanupMustBeIdempotentAcrossLostAcknowledgements: true,
    cancellationAndDecryptedBufferZeroizationMustBeVerified: true,
    realAgencyBackupRestoreRehearsalRequired: true,
  })],
  ['runtime_operations', 'monitoring_and_operator_review_not_verified'],
  ['deployment_authorization', 'human_release_approval_not_verified'],
]);

// These are human prerequisites, not configuration shortcuts. Each gate name
// refers to one or more checks below so an empty runtime report can explain
// what approval is still needed without inventing values or connecting a
// provider. Approval evidence remains a separate, manually reviewed artifact.
export const PRODUCTION_HUMAN_DECISION_GATES = Object.freeze([
  Object.freeze({ id: 'D-14', topic: 'global_operator_authority', approvalRequired: true, readinessChecks: Object.freeze([
    'application.tenant_deployment_manifest', 'application.worker_runtime_leases', 'application.static_composition', 'deployment_authorization', 'worker.provider-sync',
  ]) }),
  Object.freeze({ id: 'D-15', topic: 'staff_identity_and_step_up', approvalRequired: true, readinessChecks: Object.freeze([
    'identity_provider', 'application.static_composition', 'deployment_authorization',
  ]) }),
  Object.freeze({ id: 'D-16', topic: 'attestation_freshness_and_clock', approvalRequired: true, readinessChecks: Object.freeze([
    'application.resource_readiness_attestation', 'application.resource_attestation_policy', 'application.worker_runtime_leases', 'worker.provider-sync',
  ]) }),
  Object.freeze({ id: 'D-17', topic: 'cloud_jurisdiction_and_resource_isolation', approvalRequired: true, readinessChecks: Object.freeze([
    'application.tenant_deployment_manifest', 'application.resource_readiness_attestation', 'tenant_backup_restore.provider_coverage',
    'application.static_composition', 'database.schema_parity', 'private_storage', 'tenant_backup_restore',
  ]) }),
  Object.freeze({ id: 'D-18', topic: 'continuity_retention_and_on_call', approvalRequired: true, readinessChecks: Object.freeze([
    'tenant_backup_restore.provider_coverage', 'tenant_backup_restore', 'runtime_operations', 'deployment_authorization',
  ]) }),
  Object.freeze({ id: 'D-19', topic: 'service_providers_and_budget', approvalRequired: true, readinessChecks: Object.freeze([
    'application.resource_attestation_key_lifecycle', 'application.resource_attestation_recovery_authority',
    'tenant_backup_restore.provider_coverage', 'worker.document-scanner', 'worker.policy-extraction', 'worker.claim-export',
    'worker.portal-delivery', 'worker.automation-schedule', 'worker.provider-sync', 'worker.document-blob-retention',
    'worker.backup', 'secret_custody', 'private_storage',
  ]) }),
]);

function blocked(name, code, requirements = undefined) {
  return Object.freeze({ name, status: 'blocked', code, ...(requirements ? { requirements } : {}) });
}

function check(name, evaluate, blockedCode = 'validation_failed', requirements = undefined) {
  try {
    evaluate();
    return Object.freeze({ name, status: 'passed', code: 'validated_without_side_effects', ...(requirements ? { requirements } : {}) });
  } catch {
    return blocked(name, blockedCode, requirements);
  }
}

/** Build a credential-safe readiness inventory without contacting external systems. */
export function collectProductionReleaseReadiness({ env = process.env } = {}) {
  const checks = [];
  const config = check('application.configuration', () => parseProductionRuntimeConfig(env), 'configuration_missing_or_invalid', {
    environmentVariables: PRODUCTION_RUNTIME_REQUIRED_ENVIRONMENT_VARIABLES,
  });
  checks.push(config);
  // A per-agency environment also needs a versioned control-plane declaration
  // binding its agency, origin, runtime, release, and exclusive resources. The
  // pure schema contract exists, but no authenticated inventory/provider is
  // registered yet; environment variables alone are not release evidence.
  checks.push(blocked('application.tenant_deployment_manifest', 'control_plane_manifest_not_registered', {
    versionedPerAgencyManifestRequired: true,
    authenticatedControlPlaneAuthorityRequired: true,
    dedicatedResourceInventoryRequired: true,
  }));
  checks.push(blocked('application.worker_runtime_leases', 'worker_runtime_lease_inventory_unavailable', {
    everyExpectedWorkerMustHoldCurrentControlPlaneLease: true,
    activeSignedDeploymentWorkerIdsAndLeasePoliciesAreTheExpectedSource: true,
  }));
  checks.push(blocked('application.resource_readiness_attestation', 'resource_readiness_authority_not_registered', {
    signedProviderAttestationRequired: true,
    exactAgencyDeploymentGenerationAndResourceBindingsRequired: true,
    trustedProviderSigningKeysRequired: true,
    providerConnectionDeliberatelyNotAttempted: true,
  }));
  checks.push(blocked('application.resource_attestation_policy', 'resource_attestation_freshness_policy_not_approved', {
    maxAgeRequiresHumanApproval: true,
    futureEvidenceRejected: true,
    trustedClockRequired: true,
  }));
  checks.push(blocked('application.resource_attestation_key_lifecycle', 'per_agency_attestation_key_registry_not_registered', {
    explicitBootstrapAndDualSignedRotationRequiredPerAgency: true,
    appendOnlyKeyReferenceLedgerRequired: true,
    dedicatedAgencyKeyCustodyRequired: true,
  }));
  checks.push(blocked('application.resource_attestation_recovery_authority', 'independent_agency_recovery_authority_not_registered', {
    independentPerAgencyRecoveryKeysRequired: true,
    compromiseCutoffsMustBeAppendOnlyAndSigned: true,
    recoveryAuthorityMustNotDependOnTheCompromisedKey: true,
  }));
  const restoreCoverage = evaluateBackupRestoreTargetProviderCoverage({ registry: productionBackupRestoreTargetProviderRegistry });
  checks.push(Object.freeze({
    name: 'tenant_backup_restore.provider_coverage',
    ...restoreCoverage,
    requirements: Object.freeze({
      dedicatedEnvironmentPerAgency: true,
      authenticatedActiveAgencyInventoryRequired: true,
      exactAgencyToRestoreProviderCoverageRequired: true,
      staleOrUnassignedProviderRegistrationsRejected: true,
      diagnosticsContainAggregateCountsOnly: true,
    }),
  }));
  if (config.status !== 'passed') {
    checks.push(blocked('application.static_composition', 'production_configuration_unavailable', {
      environmentVariables: Object.freeze([PRODUCTION_RUNTIME_COMPOSITION_SELECTOR]), staticRegistrationRequired: true,
    }));
  } else {
    let selection;
    try {
      selection = parseProductionCompositionSelection(env);
    } catch {
      checks.push(blocked('application.static_composition', 'runtime_selector_missing_or_invalid', {
        environmentVariables: Object.freeze([PRODUCTION_RUNTIME_COMPOSITION_SELECTOR]), staticRegistrationRequired: true,
      }));
    }
    if (selection) checks.push(check('application.static_composition', () => {
      assertProductionCompositionRegistered({ selection, registry: productionRuntimeRegistry });
    }, 'static_composition_unregistered', { staticRegistrationRequired: true }));
  }
  for (const [workerKind, registry] of WORKERS) {
    const environmentVariables = PRODUCTION_WORKER_ENVIRONMENT_SELECTORS[workerKind];
    let worker;
    try {
      worker = parseProductionWorkerConfig({ env, workerKind });
    } catch {
      checks.push(blocked(`worker.${workerKind}`, 'worker_configuration_missing_or_invalid', { environmentVariables }));
    }
    if (worker) checks.push(check(`worker.${workerKind}`, () => {
      assertProductionWorkerRegistered({ config: worker, registry });
    }, 'worker_composition_unregistered', { environmentVariables, staticRegistrationRequired: true }));
  }
  for (const maintenanceKind of TENANT_MAINTENANCE) {
    const environmentVariables = PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS[maintenanceKind];
    let worker;
    try { worker = parseProductionWorkerConfig({ env, workerKind: maintenanceKind }); }
    catch {
      checks.push(blocked(`maintenance.${maintenanceKind}`, 'worker_configuration_missing_or_invalid', {
        tenantScopedRuntimeRequired: true, authenticatedTenantDeploymentWorkerRequired: true,
        manifestWorkerRuntimeIdRequired: true, environmentVariables,
      }));
    }
    if (worker) checks.push(check(`maintenance.${maintenanceKind}`, () => {
      assertProductionWorkerRegistered({ config: worker, registry: productionMaintenanceWorkerRegistries[maintenanceKind] });
    }, 'production_composition_not_registered', {
      tenantScopedRuntimeRequired: true, authenticatedTenantDeploymentWorkerRequired: true,
      manifestWorkerRuntimeIdRequired: true, environmentVariables, staticRegistrationRequired: true,
    }));
  }
  let backupWorker;
  try {
    backupWorker = parseBackupWorkerRuntimeConfig(env);
  } catch {
    checks.push(blocked('worker.backup', 'worker_configuration_missing_or_invalid', {
      environmentVariables: BACKUP_WORKER_ENVIRONMENT_SELECTORS,
      operationScopedHeartbeatAndFencingRequired: true,
    }));
  }
  if (backupWorker) checks.push(check('worker.backup', () => {
    assertBackupWorkerCompositionRegistered({ config: backupWorker, registry: productionBackupWorkerRegistry });
  }, 'worker_composition_unregistered', {
    environmentVariables: BACKUP_WORKER_ENVIRONMENT_SELECTORS,
    operationScopedHeartbeatAndFencingRequired: true,
    staticRegistrationRequired: true,
  }));
  checks.push(blocked('worker.document-blob-retention', 'worker_composition_not_registered', {
    signedManifestWorkerIdentityDefined: true,
    dedicatedStaticCompositionRequired: true,
    productionSelectorAndEntrypointNotRegistered: true,
    storageProviderConformanceRequiredBeforeEffects: true,
  }));
  for (const workerKind of Object.keys(PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS)) {
    const environmentVariables = Object.values(PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS[workerKind]);
    checks.push(check(`lease.${workerKind}`, () => {
      parseProductionRuntimeLeasePolicy({ env, workerKind });
    }, 'runtime_lease_policy_missing_or_invalid', {
      ...(workerKind === 'agency-api'
        ? { dedicatedAgencyApiRuntimeRequired: true }
        : { dedicatedAgencyWorkerRequired: true }),
      environmentVariables,
      ttlRangeMs: Object.freeze({ minimum: 300, maximum: 300_000 }),
      heartbeatMustBeAtMostOneThirdOfTtl: true,
    }));
  }
  checks.push(blocked('lease.document-blob-retention', 'runtime_lease_policy_not_registered', {
    signedManifestLeasePolicyMustBeMatched: true,
    explicitProductionSelectorAndTimingValidationRequired: true,
    heartbeatMustBeAtMostOneThirdOfTtl: true,
    effectExecutionMustRemainDisabledUntilCompositionIsReviewed: true,
  }));
  for (const [name, code, requirements] of EXTERNAL_GATES) checks.push(Object.freeze({ name, status: 'not_verified', code, ...(requirements ? { requirements } : {}) }));
  const ready = checks.every(({ status }) => status === 'passed');
  return Object.freeze({
    status: ready ? 'ready' : 'blocked', ready, externalConnectionsAttempted: false,
    humanDecisionGates: PRODUCTION_HUMAN_DECISION_GATES,
    checks: Object.freeze(checks),
  });
}

/** Explicit opt-in read-only probe using the control plane's durable current worker lease events. */
export async function collectProductionReleaseReadinessWithControlPlane({ env = process.env, controlPlaneRepository } = {}) {
  const report = collectProductionReleaseReadiness({ env });
  let repository;
  try { repository = assertTenantDeploymentControlPlaneRepository(controlPlaneRepository); }
  catch { return report; }
  let runtimeBinding;
  if (report.checks.find(({ name }) => name === 'application.configuration')?.status === 'passed') {
    try {
      const config = parseProductionRuntimeConfig(env);
      runtimeBinding = {
        agencyId: config.agencyId,
        apiRuntimeLeasePolicy: config.apiRuntimeLeasePolicy,
        deploymentGeneration: config.deploymentGeneration,
        publicOrigin: config.publicOrigin,
        releaseId: config.releaseId,
        runtimeId: config.runtimeId,
      };
    } catch {
      runtimeBinding = undefined;
    }
  }
  let inventory;
  try {
    inventory = await repository.readActiveDeploymentInventory({
      backupRestoreTargetProviderRegistry: productionBackupRestoreTargetProviderRegistry,
      includeWorkerLeaseCoverage: true,
      ...(runtimeBinding ? { runtimeBinding } : {}),
    });
  } catch {
    return Object.freeze({ ...report, externalConnectionsAttempted: true });
  }
  const coverage = inventory?.backupRestoreTargetProviderCoverage;
  if (!coverage || !['passed', 'blocked'].includes(coverage.status)
    || typeof coverage.code !== 'string'
    || !Number.isSafeInteger(coverage.registeredProviderCount)
    || !Number.isSafeInteger(coverage.activeAgencyCount)) {
    return Object.freeze({ ...report, externalConnectionsAttempted: true });
  }
  const workerLeases = inventory?.workerLeaseCoverage;
  if (!workerLeases || !['passed', 'blocked'].includes(workerLeases.status)
    || typeof workerLeases.code !== 'string'
    || !['expectedWorkerCount', 'matchedWorkerCount', 'missingWorkerCount', 'mismatchedWorkerCount',
      'inactiveLeaseCount', 'expiredLeaseCount', 'deploymentMismatchCount', 'leaseDurationMismatchCount', 'unexpectedActiveLeaseCount']
      .every((key) => Number.isSafeInteger(workerLeases[key]) && workerLeases[key] >= 0)) {
    return Object.freeze({ ...report, externalConnectionsAttempted: true });
  }
  const checks = report.checks.map((item) => {
    if (item.name === 'application.tenant_deployment_manifest' && runtimeBinding) {
      const verified = inventory.runtimeBindingStatus === 'verified';
      return Object.freeze({
        name: item.name,
        status: verified ? 'passed' : 'blocked',
        code: verified ? 'active_manifest_matches_runtime' : 'active_manifest_not_found_or_runtime_mismatch',
        requirements: Object.freeze({
          ...item.requirements,
          agencyRuntimeGenerationReleaseOriginAndLeasePolicyMustMatch: true,
          signedInventoryVerifiedReadOnly: true,
        }),
      });
    }
    if (item.name === 'application.worker_runtime_leases') {
      return Object.freeze({
        name: item.name,
        ...workerLeases,
        requirements: Object.freeze({ ...item.requirements, inventoryDiagnosticsContainAggregateCountsOnly: true }),
      });
    }
    if (item.name === 'tenant_backup_restore.provider_coverage') return Object.freeze({
      name: item.name, ...coverage,
      requirements: Object.freeze({
        ...item.requirements,
        activeAgencyInventoryVerified: true,
        inventoryDiagnosticsContainAggregateCountsOnly: true,
      }),
    });
    return item;
  });
  const ready = checks.every(({ status }) => status === 'passed');
  return Object.freeze({
    status: ready ? 'ready' : 'blocked', ready,
    externalConnectionsAttempted: true,
    humanDecisionGates: report.humanDecisionGates,
    checks: Object.freeze(checks),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = collectProductionReleaseReadiness();
  process.stdout.write(`${JSON.stringify(report)}\n`);
  if (!report.ready) process.exitCode = 1;
}
