import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { installProductionWorkerShutdownHandlers } from '../production-worker-runtime.js';
import { parseProductionMaintenanceWorkerKind, runProductionMaintenanceWorkerProcess } from './production-maintenance-worker-process.js';

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  let workerKind;
  try { workerKind = parseProductionMaintenanceWorkerKind(process.argv.slice(2)); }
  catch {
    process.stderr.write('Maintenance worker kind is invalid. Select one configured production maintenance process.\n');
    process.exitCode = 64;
  }
  if (workerKind) {
    const shutdown = installProductionWorkerShutdownHandlers();
    try {
      await runProductionMaintenanceWorkerProcess({ workerKind, signal: shutdown.controller.signal });
      process.stdout.write('Production maintenance worker stopped cleanly.\n');
    } catch {
      process.stderr.write('Production maintenance worker did not start or stopped with an operational error; details are withheld.\n');
      process.exitCode = 1;
    } finally {
      shutdown.remove();
    }
  }
}
