import { parseProductionRuntimeConfig } from './production-runtime-config.js';
import {
  parseProductionCompositionSelection,
  resolveProductionRuntime,
} from './production-runtime-registry.js';
import { listenWithProductionShutdownHandlers } from './production-shutdown.js';
import { productionRuntimeRegistry } from './production-runtime-static-registry.js';

try {
  const config = parseProductionRuntimeConfig(process.env);
  const selection = parseProductionCompositionSelection(process.env);
  const prepared = await resolveProductionRuntime({ selection, config, registry: productionRuntimeRegistry });
  await listenWithProductionShutdownHandlers({
    app: prepared.app,
    host: config.host,
    port: config.port,
    close: () => prepared.close(),
    runtimeLease: prepared.runtimeLease,
    runtimeLeaseProvider: prepared.runtimeLeaseProvider,
    heartbeatIntervalMs: prepared.runtimeLeaseHeartbeatIntervalMs,
    initialRemainingLeaseMs: prepared.runtimeLeaseInitialRemainingMs,
    onLeaseRenewed: (lease) => prepared.advanceRuntimeLease(lease),
    onLeaseLost: () => {
      process.exitCode = 1;
      process.stderr.write('OCS production API stopped because its agency runtime lease was lost.\n');
    },
    onError: () => {
      process.exitCode = 1;
      process.stderr.write('OCS production API shutdown did not complete cleanly.\n');
    },
    onListening: () => process.stdout.write(`OCS production API listening on ${config.host}:${config.port}.\n`),
  });
} catch {
  process.stderr.write('OCS production API did not start. Verify approved runtime configuration and static composition; values are not printed.\n');
  process.exit(1);
}

