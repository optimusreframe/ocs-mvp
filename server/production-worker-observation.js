const WORKER_EVENTS = Object.freeze({
  'document-scanner': 'worker.document_scanner',
  'policy-extraction': 'worker.policy_extraction',
  'claim-export': 'worker.claim_export',
  'portal-delivery': 'worker.portal_delivery',
  'automation-schedule': 'worker.automation_schedule',
  'provider-sync': 'worker.provider_sync',
});

const SAFE_STATUSES = new Set([
  'clean', 'rejected', 'unavailable', 'idle', 'lease_lost', 'interrupted', 'stopped', 'disabled',
  'succeeded', 'queued', 'failed', 'ready', 'retry', 'review_required', 'delivered',
  'accepted', 'created', 'cancelled', 'expired', 'completed', 'running', 'source_changed', 'unknown',
]);

/** JSONL worker observation. Tenant-specific processed counts never enter the default process log. */
export function formatProductionWorkerObservation(worker, result) {
  if (!Object.hasOwn(WORKER_EVENTS, worker)) throw new TypeError('Production worker kind is invalid.');
  const observation = {
    component: 'ocs.worker',
    event: WORKER_EVENTS[worker],
    status: SAFE_STATUSES.has(result?.status) ? result.status : 'unknown',
  };
  const durationMs = result?.durationMs;
  if (Number.isSafeInteger(durationMs) && durationMs >= 0 && durationMs <= 86_400_000) observation.durationMs = durationMs;
  return JSON.stringify(observation);
}
