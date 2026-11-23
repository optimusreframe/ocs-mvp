import { createProductionWorkerRegistry } from '../production-worker-runtime.js';

// Keep the production registry empty until provider, workload identity, storage,
// source authorization, budgets, and human-review boundaries are approved.
export const productionPolicyExtractionWorkerRegistry = createProductionWorkerRegistry({
  workerKind: 'policy-extraction',
  factories: {},
});
