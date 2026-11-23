import {
  BACKUP_WORKER_ENVIRONMENT_SELECTORS,
  assertBackupWorkerCompositionRegistered,
  parseBackupWorkerRuntimeConfig,
} from './backup-worker-runtime-config.js';
import { productionBackupWorkerRegistry } from './backup-worker-production-registry.js';

let config;
try { config = parseBackupWorkerRuntimeConfig(process.env); }
catch {
  process.stderr.write(`Backup worker configuration preflight failed. Required variable names: ${BACKUP_WORKER_ENVIRONMENT_SELECTORS.join(', ')}. Values are not printed; no provider, database, or secret service was contacted.\n`);
  process.exitCode = 1;
}
if (config) {
  try {
    assertBackupWorkerCompositionRegistered({ config, registry: productionBackupWorkerRegistry });
    process.stdout.write('Backup worker configuration and static composition registration passed. No factory was invoked and no provider, database, or secret service was contacted.\n');
  } catch {
    process.stderr.write(`Backup worker preflight failed: static composition is not registered; production remains disabled until a reviewed static factory is added. Required variable names: ${BACKUP_WORKER_ENVIRONMENT_SELECTORS.join(', ')}. Values are not printed.\n`);
    process.exitCode = 1;
  }
}
