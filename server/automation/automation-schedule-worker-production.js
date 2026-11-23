import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { installProductionWorkerShutdownHandlers, runRegisteredProductionWorker } from '../production-worker-runtime.js';
import { productionAutomationScheduleWorkerRegistry } from './automation-schedule-worker-production-registry.js';
import { formatProductionWorkerObservation } from '../production-worker-observation.js';

export const runProductionAutomationScheduleWorker = ({
  env = process.env,
  registry = productionAutomationScheduleWorkerRegistry,
  signal,
  onResult = () => {},
  tenantDeploymentProvider,
  runtimeLeaseProvider,
  trustedTenantManifestPublicKeys,
} = {}) => runRegisteredProductionWorker({
  workerKind: 'automation-schedule', env, registry, signal, onResult,
  tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys,
});

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const shutdown = installProductionWorkerShutdownHandlers();
  try {
    const result = await runProductionAutomationScheduleWorker({
      signal: shutdown.controller.signal,
      onResult: (value) => process.stdout.write(`${formatProductionWorkerObservation('automation-schedule', value)}\n`),
    });
    process.stdout.write(`${formatProductionWorkerObservation('automation-schedule', result)}\n`);
  } catch {
    process.stderr.write('Automation schedule worker did not start or stopped with an operational error; details are withheld.\n');
    process.exitCode = 1;
  } finally {
    shutdown.remove();
  }
}
