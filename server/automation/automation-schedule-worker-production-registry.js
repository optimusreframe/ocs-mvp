import { createProductionWorkerRegistry } from '../production-worker-runtime.js';

// Production remains closed until the scheduler has a reviewed per-agency DB, lease, and shutdown composition.
export const productionAutomationScheduleWorkerRegistry = createProductionWorkerRegistry({
  workerKind: 'automation-schedule',
  factories: {},
});
