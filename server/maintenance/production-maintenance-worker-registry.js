import { createProductionWorkerRegistry } from '../production-worker-runtime.js';
import { PRODUCTION_MAINTENANCE_WORKER_KINDS } from '../production-process-catalog.js';

/** Composition factories stay empty until each worker has a reviewed tenant-scoped production adapter. */
export const productionMaintenanceWorkerRegistries = Object.freeze(Object.fromEntries(
  PRODUCTION_MAINTENANCE_WORKER_KINDS.map((workerKind) => [workerKind, createProductionWorkerRegistry({ workerKind })]),
));
