import { createBackupWorkerCompositionRegistry } from './backup-worker-runtime-config.js';

// Production registrations are intentionally empty until storage, key custody,
// lease transaction semantics, source scope, and recovery objectives are approved.
// Add reviewed factories here as static imports; never load a module from env.
export const productionBackupWorkerRegistry = createBackupWorkerCompositionRegistry({});
