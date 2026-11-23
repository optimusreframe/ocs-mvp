import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { installProductionWorkerShutdownHandlers } from '../production-worker-runtime.js';
import { runProductionMaintenanceWorkerProcess } from './production-maintenance-worker-process.js';

const workerKind = 'backup-restore-session-reconciliation';

export function runProductionBackupRestoreSessionReconciliationWorker({
  ...options
} = {}) { return runProductionMaintenanceWorkerProcess({ workerKind, ...options }); }

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const shutdown = installProductionWorkerShutdownHandlers();
  try {
    await runProductionBackupRestoreSessionReconciliationWorker({ signal: shutdown.controller.signal });
    process.stdout.write('Backup restore reconciliation worker stopped cleanly.\n');
  } catch {
    process.stderr.write('Backup restore reconciliation worker did not start or stopped with an operational error; details are withheld.\n');
    process.exitCode = 1;
  } finally {
    shutdown.remove();
  }
}
