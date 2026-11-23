import { createAgencyLogoScanWorker } from '../branding/logo-scan-worker.js';
import { createDocumentProcessingPipeline } from './document-processing-pipeline.js';
import { createTemplateSourceScanWorker } from './template-source-scan-worker.js';
import { createTemplateSourceProfileWorker } from './template-source-profile-worker.js';
import { setTimeout as delay } from 'node:timers/promises';
import { assertProductionAgencyBinding } from '../db/production-agency-binding.js';
import { assertVerifiedTenantWorkerMatches } from '../tenant-deployment-manifest.js';
import { createDocumentScanWorker } from './scan-worker.js';
import { createDocumentScannerWorkerComposition } from './scanner-worker-runtime-config.js';
import { assertTenantPrivateStorageAdapter } from './private-storage.js';
import { assertProductionClamAvScannerMatchesTenantDeployment, isProductionClamAvScanner } from './scanner.js';

function invalid() {
  throw new Error('Production document scanner resources are invalid or unavailable.');
}

/**
 * Compose the scanner only after its pool marker and private storage resource
 * match the authenticated, dedicated agency deployment. Provider selection is
 * intentionally left to a statically imported factory.
 */
export async function createProductionDocumentScannerComposition({
  context,
  database,
  databaseResourceId,
  privateStorageAdapter,
  close,
  scan,
  pollIntervalMs = 1000,
} = {}) {
  if (typeof close !== 'function') invalid();
  let closePromise;
  let closeFinished = false;
  const closeResources = async () => {
    if (closeFinished) return;
    closePromise ??= Promise.resolve().then(close);
    try {
      await closePromise;
      closeFinished = true;
    } finally {
      if (!closeFinished) closePromise = undefined;
    }
  };

  try {
    if (!context || context.runtime !== 'production' || context.workerKind !== 'document-scanner'
      || !database || typeof database.connect !== 'function'
      || !isProductionClamAvScanner(scan)
      || !Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 100 || pollIntervalMs > 60_000) invalid();
    const tenantDeployment = context.tenantDeployment;
    assertVerifiedTenantWorkerMatches({
      verified: tenantDeployment,
      agencyId: context.agencyId,
      publicOrigin: tenantDeployment.manifest.publicOrigin,
      workerKind: context.workerKind,
      workerRuntimeId: context.workerRuntimeId,
      releaseId: context.releaseId,
    });
    assertProductionClamAvScannerMatchesTenantDeployment({ scanner: scan, verifiedTenantDeployment: tenantDeployment });
    const expectedDatabaseResourceId = tenantDeployment.manifest.resourceBindings.database;
    const expectedStorageResourceId = tenantDeployment.manifest.resourceBindings.objectStorage;
    if (databaseResourceId !== expectedDatabaseResourceId) invalid();
    assertTenantPrivateStorageAdapter(privateStorageAdapter, {
      runtime: 'production', expectedResourceId: expectedStorageResourceId,
    });
    await assertProductionAgencyBinding({
      database, agencyId: context.agencyId, databaseResourceId: expectedDatabaseResourceId,
      databaseRole: 'ocs_scanner',
    });

    const resources={pool:database,privateStorageAdapter,agencyId:context.agencyId};
    const worker=createDocumentProcessingPipeline({documentWorker:createDocumentScanWorker({...resources,scan}),sourceScanWorker:createTemplateSourceScanWorker({...resources,scan}),sourceProfileWorker:createTemplateSourceProfileWorker(resources),logoScanWorker:createAgencyLogoScanWorker({...resources,scan})});
    return createDocumentScannerWorkerComposition({
      run: async ({ signal, onResult = () => {} } = {}) => {
        if (!signal || typeof signal.aborted !== 'boolean' || typeof onResult !== 'function') invalid();
        let processed = 0;
        while (!signal.aborted) {
          const result = await worker.processOne({ signal });
          if (signal.aborted || result.status === 'interrupted') break;
          if (result.status !== 'idle') processed += 1;
          try { onResult(Object.freeze({ eventType: result.eventType ?? 'document.scan', status: result.status })); } catch {}
          if (result.status === 'idle' && !signal.aborted) {
            try { await delay(pollIntervalMs, undefined, { signal }); }
            catch (error) { if (error?.name !== 'AbortError') throw error; }
          }
        }
        return Object.freeze({ status: 'stopped', processed });
      },
      close: closeResources,
    });
  } catch {
    try { await closeResources(); } catch {}
    invalid();
  }
}

