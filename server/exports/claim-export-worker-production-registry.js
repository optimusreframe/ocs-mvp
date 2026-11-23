import { createProductionWorkerRegistry } from '../production-worker-runtime.js';

// Keep the production registry empty until workload identity, private storage,
// encryption, artifact retention, and recovery controls are approved.
export const productionClaimExportWorkerRegistry = createProductionWorkerRegistry({
  workerKind: 'claim-export',
  factories: {},
});
