import { runRegisteredProductionWorker } from '../production-worker-runtime.js';
import { PRODUCTION_MAINTENANCE_WORKER_KINDS } from '../production-process-catalog.js';
import { safeOperationalErrorCode } from '../safe-operational-error.js';
import { notifyWorkerObserver } from '../worker-observer.js';
import { writeRetentionWorkerObservation } from '../retention-worker-observation.js';
import { productionMaintenanceWorkerRegistries } from './production-maintenance-worker-registry.js';

function invalid() {
  throw new Error('Production maintenance worker kind is invalid or unavailable.');
}

/** Run one statically selected maintenance process with minimized operational events. */
export function runProductionMaintenanceWorkerProcess({
  workerKind, env = process.env, registry, signal,
  onResult = () => {}, onError = () => {},
  stdout = process.stdout, stderr = process.stderr,
  tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys,
} = {}) {
  if (!PRODUCTION_MAINTENANCE_WORKER_KINDS.includes(workerKind)
    || typeof onResult !== 'function' || typeof onError !== 'function') invalid();
  const selectedRegistry = registry ?? productionMaintenanceWorkerRegistries[workerKind];
  const startedAt = performance.now();
  const observe = (stream, event) => {
    try { writeRetentionWorkerObservation(stream, { worker: workerKind, ...event }); } catch {}
  };
  observe(stdout, { status: 'started' });
  return runRegisteredProductionWorker({
    workerKind, env, registry: selectedRegistry, signal,
    onResult: (event) => {
      observe(stdout, { status: event.status, durationMs: event.durationMs });
      notifyWorkerObserver(onResult, event);
    },
    onError: (event) => {
      observe(stderr, { status: 'failed', code: event?.code, durationMs: event?.durationMs });
      notifyWorkerObserver(onError, event);
    },
    tenantDeploymentProvider, runtimeLeaseProvider, trustedTenantManifestPublicKeys,
  }).then((result) => {
    if (result?.status === 'stopped') observe(stdout, {
      status: 'stopped', durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
    });
    return result;
  }).catch((error) => {
    observe(stderr, {
      status: signal?.aborted ? 'stopped' : 'failed',
      code: signal?.aborted ? undefined : safeOperationalErrorCode(error),
      durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
    });
    throw error;
  });
}

/** Worker kind is a closed command selector; it never selects a module or provider. */
export function parseProductionMaintenanceWorkerKind(argv = []) {
  if (!Array.isArray(argv) || argv.length !== 1 || typeof argv[0] !== 'string'
    || !PRODUCTION_MAINTENANCE_WORKER_KINDS.includes(argv[0])) invalid();
  return argv[0];
}
