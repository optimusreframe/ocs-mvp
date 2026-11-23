import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRODUCTION_API_PROCESS_KIND,
  PRODUCTION_APPLICATION_WORKER_KINDS,
  PRODUCTION_BACKUP_WORKER_KIND,
  PRODUCTION_LEASED_PROCESS_KINDS,
  PRODUCTION_MAINTENANCE_WORKER_KINDS,
} from './production-process-catalog.js';
import { PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS } from './runtime-lease-policy.js';
import {
  assertProductionWorkerRegistered,
  parseProductionWorkerConfig,
  PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS,
  PRODUCTION_WORKER_ENVIRONMENT_SELECTORS,
} from './production-worker-runtime.js';
import { productionMaintenanceWorkerRegistries } from './maintenance/production-maintenance-worker-registry.js';
import { productionAutomationScheduleWorkerRegistry } from './automation/automation-schedule-worker-production-registry.js';
import { productionClaimExportWorkerRegistry } from './exports/claim-export-worker-production-registry.js';
import { productionDocumentScannerWorkerRegistry } from './documents/scanner-worker-production-registry.js';
import { productionPolicyExtractionWorkerRegistry } from './documents/policy-extraction-worker-production-registry.js';
import { productionPortalDeliveryWorkerRegistry } from './notifications/portal-delivery-worker-production-registry.js';
import { productionProviderSyncWorkerRegistry } from './imports/provider-sync-worker-production-registry.js';
import {
  assertBackupWorkerCompositionRegistered,
  BACKUP_WORKER_ENVIRONMENT_SELECTORS,
  parseBackupWorkerRuntimeConfig,
} from './db/backup-worker-runtime-config.js';
import { productionBackupWorkerRegistry } from './db/backup-worker-production-registry.js';

const applicationRegistries = Object.freeze({
  'document-scanner': productionDocumentScannerWorkerRegistry,
  'policy-extraction': productionPolicyExtractionWorkerRegistry,
  'claim-export': productionClaimExportWorkerRegistry,
  'portal-delivery': productionPortalDeliveryWorkerRegistry,
  'automation-schedule': productionAutomationScheduleWorkerRegistry,
  'provider-sync': productionProviderSyncWorkerRegistry,
});

const fixedUuid = '11111111-1111-4111-8111-111111111111';

test('one process catalog covers every API, worker, maintenance, and lease policy kind exactly once', () => {
  assert.equal(PRODUCTION_API_PROCESS_KIND, 'agency-api');
  assert.equal(PRODUCTION_BACKUP_WORKER_KIND, 'backup');
  assert.equal(new Set(PRODUCTION_LEASED_PROCESS_KINDS).size, PRODUCTION_LEASED_PROCESS_KINDS.length);
  assert.deepEqual(Object.keys(PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS).sort(), [...PRODUCTION_LEASED_PROCESS_KINDS].sort());
  assert.deepEqual(Object.keys(PRODUCTION_WORKER_ENVIRONMENT_SELECTORS).sort(), [...PRODUCTION_APPLICATION_WORKER_KINDS].sort());
  assert.deepEqual(Object.keys(PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS).sort(), [...PRODUCTION_MAINTENANCE_WORKER_KINDS].sort());
  assert.ok(PRODUCTION_MAINTENANCE_WORKER_KINDS.every((kind) => PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS[kind]));
  assert.ok(PRODUCTION_APPLICATION_WORKER_KINDS.every((kind) => PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS[kind]));
  assert.ok(BACKUP_WORKER_ENVIRONMENT_SELECTORS.includes('OCS_BACKUP_WORKER_ENABLED'));
  assert.ok(BACKUP_WORKER_ENVIRONMENT_SELECTORS.includes('OCS_BACKUP_WORKER_COMPOSITION_ID'));
  assert.ok(PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS[PRODUCTION_API_PROCESS_KIND]);
});

test('all 14 worker composition registries have exact catalog coverage and remain closed without reviewed providers', () => {
  assert.deepEqual(Object.keys(applicationRegistries).sort(), [...PRODUCTION_APPLICATION_WORKER_KINDS].sort());
  for (const workerKind of PRODUCTION_APPLICATION_WORKER_KINDS) {
    const [enabledKey, compositionKey] = PRODUCTION_WORKER_ENVIRONMENT_SELECTORS[workerKind].slice(-2);
    const config = parseProductionWorkerConfig({
      workerKind,
      env: {
        OCS_RUNTIME: 'production', OCS_AGENCY_ID: fixedUuid, OCS_WORKER_RUNTIME_ID: fixedUuid,
        OCS_RELEASE_ID: 'catalog-test', OCS_TENANT_PUBLIC_ORIGIN: 'https://agency.example.test',
        [enabledKey]: '1', [compositionKey]: 'ocs-test-v1',
      },
    });
    assert.throws(() => assertProductionWorkerRegistered({ config, registry: applicationRegistries[workerKind] }), /invalid or unavailable/);
  }

  assert.deepEqual(Object.keys(productionMaintenanceWorkerRegistries).sort(), [...PRODUCTION_MAINTENANCE_WORKER_KINDS].sort());
  for (const workerKind of PRODUCTION_MAINTENANCE_WORKER_KINDS) {
    assert.equal(productionMaintenanceWorkerRegistries[workerKind].workerKind, workerKind);
    const [enabledKey, compositionKey] = PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS[workerKind].slice(-2);
    const config = parseProductionWorkerConfig({
      workerKind,
      env: {
        OCS_RUNTIME: 'production', OCS_AGENCY_ID: fixedUuid, OCS_WORKER_RUNTIME_ID: fixedUuid,
        OCS_RELEASE_ID: 'catalog-test', OCS_TENANT_PUBLIC_ORIGIN: 'https://agency.example.test',
        [enabledKey]: '1', [compositionKey]: 'ocs-maintenance-v1',
      },
    });
    assert.throws(() => assertProductionWorkerRegistered({ config, registry: productionMaintenanceWorkerRegistries[workerKind] }), /invalid or unavailable/);
  }

  const backupLease = PRODUCTION_RUNTIME_LEASE_POLICY_ENVIRONMENT_SELECTORS[PRODUCTION_BACKUP_WORKER_KIND];
  const backupConfig = parseBackupWorkerRuntimeConfig({
    OCS_RUNTIME: 'production', OCS_AGENCY_ID: fixedUuid, OCS_BACKUP_WORKER_RUNTIME_ID: fixedUuid,
    OCS_RELEASE_ID: 'catalog-test', OCS_TENANT_PUBLIC_ORIGIN: 'https://agency.example.test',
    OCS_BACKUP_WORKER_ENABLED: '1', OCS_BACKUP_WORKER_COMPOSITION_ID: 'ocs-backup-v1',
    [backupLease.ttlMs]: '900', [backupLease.heartbeatMs]: '200',
  });
  assert.equal(productionBackupWorkerRegistry.kind, 'ocs-backup-static-composition-registry');
  assert.throws(() => assertBackupWorkerCompositionRegistered({ config: backupConfig, registry: productionBackupWorkerRegistry }), /invalid or unavailable/);
});
