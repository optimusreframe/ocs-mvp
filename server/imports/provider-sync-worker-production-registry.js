import { createProductionWorkerRegistry } from '../production-worker-runtime.js';

/** Kept empty until a reviewed provider, tenant stage sink, and runtime composition exist. */
export const productionProviderSyncWorkerRegistry = createProductionWorkerRegistry({ workerKind: 'provider-sync' });
