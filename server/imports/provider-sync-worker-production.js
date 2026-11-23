import {
  installProductionWorkerShutdownHandlers,
  runRegisteredProductionWorker,
} from '../production-worker-runtime.js';
import { productionProviderSyncWorkerRegistry } from './provider-sync-worker-production-registry.js';
import { formatProductionWorkerObservation } from '../production-worker-observation.js';

export async function runProductionProviderSyncWorker({ env = process.env, signal, ...options } = {}) {
  return runRegisteredProductionWorker({
    workerKind: 'provider-sync', env, registry: productionProviderSyncWorkerRegistry, signal, ...options,
  });
}

if (import.meta.url === new URL(process.argv[1], 'file:').href) {
  const shutdown = installProductionWorkerShutdownHandlers();
  runProductionProviderSyncWorker({
    signal: shutdown.controller.signal,
    onResult: (value) => process.stdout.write(`${formatProductionWorkerObservation('provider-sync', value)}\n`),
  })
    .then((result) => {
      process.stdout.write(`${formatProductionWorkerObservation('provider-sync', result)}\n`);
      shutdown.remove();
    })
    .catch(() => {
      shutdown.remove();
      process.stderr.write('Production provider-sync worker did not start; no provider composition is registered.\n');
      process.exitCode = 1;
    });
}
