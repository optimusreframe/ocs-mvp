import { createProductionWorkerRegistry } from '../production-worker-runtime.js';

// Production remains closed until durable Gmail/Vonage authentication, tenant
// database identity, provider readiness and shutdown behavior are composed.
export const productionPortalDeliveryWorkerRegistry = createProductionWorkerRegistry({
  workerKind: 'portal-delivery',
  factories: {},
});
