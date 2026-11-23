import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runRegisteredProductionWorker, installProductionWorkerShutdownHandlers } from '../production-worker-runtime.js';
import { productionClaimExportWorkerRegistry } from './claim-export-worker-production-registry.js';
import { formatProductionWorkerObservation } from '../production-worker-observation.js';

const statuses = new Set(['idle', 'ready', 'failed', 'retry', 'lease_lost', 'stopped']);
export function formatProductionClaimExportStatus(result) {
  return `claim export worker: ${statuses.has(result?.status) ? result.status : 'unknown'}`;
}

export const runProductionClaimExportWorker = ({ env = process.env, registry = productionClaimExportWorkerRegistry, signal, onResult = () => {}, tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys } = {}) =>
  runRegisteredProductionWorker({ workerKind: 'claim-export', env, registry, signal, onResult, tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys });

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const shutdown = installProductionWorkerShutdownHandlers();
  try {
    const result = await runProductionClaimExportWorker({
      signal: shutdown.controller.signal,
      onResult: (value) => process.stdout.write(`${formatProductionWorkerObservation('claim-export', value)}\n`),
    });
    process.stdout.write(`${formatProductionWorkerObservation('claim-export', result)}\n`);
  } catch {
    process.stderr.write('Claim export worker did not start or stopped with an operational error; details are withheld.\n');
    process.exitCode = 1;
  } finally {
    shutdown.remove();
  }
}
