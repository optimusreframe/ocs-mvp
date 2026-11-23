import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runRegisteredProductionWorker, installProductionWorkerShutdownHandlers } from '../production-worker-runtime.js';
import { productionPolicyExtractionWorkerRegistry } from './policy-extraction-worker-production-registry.js';
import { formatProductionWorkerObservation } from '../production-worker-observation.js';

const statuses = new Set(['idle', 'succeeded', 'failed', 'retry', 'stopped', 'disabled']);
export function formatProductionPolicyExtractionStatus(result) {
  return `policy extraction worker: ${statuses.has(result?.status) ? result.status : 'unknown'}`;
}

export const runProductionPolicyExtractionWorker = ({ env = process.env, registry = productionPolicyExtractionWorkerRegistry, signal, onResult = () => {}, tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys } = {}) =>
  runRegisteredProductionWorker({ workerKind: 'policy-extraction', env, registry, signal, onResult, tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys });

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const shutdown = installProductionWorkerShutdownHandlers();
  try {
    const result = await runProductionPolicyExtractionWorker({
      signal: shutdown.controller.signal,
      onResult: (value) => process.stdout.write(`${formatProductionWorkerObservation('policy-extraction', value)}\n`),
    });
    process.stdout.write(`${formatProductionWorkerObservation('policy-extraction', result)}\n`);
  } catch {
    process.stderr.write('Policy extraction worker did not start or stopped with an operational error; details are withheld.\n');
    process.exitCode = 1;
  } finally {
    shutdown.remove();
  }
}
