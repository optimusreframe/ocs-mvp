import { createBackupRestoreTargetProviderRegistry } from './backup-restore-target-provider-registry.js';

// Per-agency providers remain unregistered until infrastructure, key custody, and operations are approved.
export const productionBackupRestoreTargetProviderRegistry = createBackupRestoreTargetProviderRegistry({});
