import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  installProductionWorkerShutdownHandlers,
  runRegisteredProductionWorker,
} from '../production-worker-runtime.js';
import { productionDocumentScannerWorkerRegistry } from './scanner-worker-production-registry.js';
import { formatProductionWorkerObservation } from '../production-worker-observation.js';

const safeStatuses = new Set(['clean', 'rejected', 'unavailable', 'idle', 'lease_lost', 'interrupted', 'stopped', 'disabled', 'failed', 'accepted']);

export function formatScannerWorkerStatus(result) {
  const status = safeStatuses.has(result?.status) ? result.status : 'unknown';
  return `document scanner worker: ${status}`;
}

export const runProductionDocumentScannerWorker = ({ env = process.env, registry = productionDocumentScannerWorkerRegistry, signal, onResult = () => {}, tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys } = {}) =>
  runRegisteredProductionWorker({ workerKind: 'document-scanner', env, registry, signal, onResult, tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys });

export const installDocumentScannerWorkerShutdownHandlers = installProductionWorkerShutdownHandlers;

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const shutdown = installDocumentScannerWorkerShutdownHandlers();
  try {
    const result = await runProductionDocumentScannerWorker({
      signal: shutdown.controller.signal,
      onResult: (value) => process.stdout.write(`${formatProductionWorkerObservation('document-scanner', value)}\n`),
    });
    process.stdout.write(`${formatProductionWorkerObservation('document-scanner', result)}\n`);
  } catch {
    process.stderr.write('Document scanner worker did not start or stopped with an operational error; details are withheld.\n');
    process.exitCode = 1;
  } finally {
    shutdown.remove();
  }
}
