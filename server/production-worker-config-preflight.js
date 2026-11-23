import { assertProductionWorkerRegistered, parseProductionWorkerConfig, PRODUCTION_WORKER_ENVIRONMENT_SELECTORS, PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS } from './production-worker-runtime.js';
import { productionDocumentScannerWorkerRegistry } from './documents/scanner-worker-production-registry.js';
import { productionPolicyExtractionWorkerRegistry } from './documents/policy-extraction-worker-production-registry.js';
import { productionClaimExportWorkerRegistry } from './exports/claim-export-worker-production-registry.js';
import { productionPortalDeliveryWorkerRegistry } from './notifications/portal-delivery-worker-production-registry.js';
import { productionAutomationScheduleWorkerRegistry } from './automation/automation-schedule-worker-production-registry.js';
import { productionProviderSyncWorkerRegistry } from './imports/provider-sync-worker-production-registry.js';
import { productionMaintenanceWorkerRegistries } from './maintenance/production-maintenance-worker-registry.js';

const registries = Object.freeze({
  'document-scanner': productionDocumentScannerWorkerRegistry,
  'policy-extraction': productionPolicyExtractionWorkerRegistry,
  'claim-export': productionClaimExportWorkerRegistry,
  'portal-delivery': productionPortalDeliveryWorkerRegistry,
  'automation-schedule': productionAutomationScheduleWorkerRegistry,
  'provider-sync': productionProviderSyncWorkerRegistry,
  ...productionMaintenanceWorkerRegistries,
});
const environmentSelectors = Object.freeze({
  ...PRODUCTION_WORKER_ENVIRONMENT_SELECTORS,
  ...PRODUCTION_MAINTENANCE_WORKER_ENVIRONMENT_SELECTORS,
});
const workerKind = process.argv[2];
const registry = registries[workerKind];
const environmentVariables = environmentSelectors[workerKind];
if (!registry || !environmentVariables) {
  process.stderr.write('Production worker preflight failed. Unsupported worker; no factory or infrastructure was opened.\n');
  process.exitCode = 1;
} else {
  let config;
  try { config = parseProductionWorkerConfig({ env: process.env, workerKind }); }
  catch {
    process.stderr.write(`Production worker configuration preflight failed. Required variable names: ${environmentVariables.join(', ')}. Values are not printed; no infrastructure was opened.\n`);
    process.exitCode = 1;
  }
  if (config) {
    try {
      assertProductionWorkerRegistered({ config, registry });
      process.stdout.write(`Production worker composition registered: ${workerKind}; no factory or infrastructure was opened.\n`);
    } catch {
      process.stderr.write(`Production worker preflight failed: static composition is not registered for ${workerKind}; add a reviewed static factory for the selected composition. Required variable names: ${environmentVariables.join(', ')}. Values are not printed; no factory or infrastructure was opened.\n`);
      process.exitCode = 1;
    }
  }
}
