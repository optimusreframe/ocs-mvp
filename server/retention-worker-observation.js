const RETENTION_WORKERS = new Set([
  'idempotency-retention',
  'rate-limit-retention',
  'policy-job-retention',
  'oidc-login-transaction-retention',
  'claim-export-retention',
  'contact-challenge-expiry',
  'backup-retention',
  'backup-restore-session-reconciliation',
]);
const RETENTION_STATUSES = new Set(['started', 'completed', 'failed', 'stopped']);
const SAFE_CODE = /^[A-Z0-9_-]{1,32}$/;

/** Format a bounded retention event. Configured sweep intervals and retention windows stay out of shared process logs. */
export function formatRetentionWorkerObservation({ worker, status, code, durationMs, observedAt = new Date().toISOString() } = {}) {
  if (!RETENTION_WORKERS.has(worker) || !RETENTION_STATUSES.has(status)
      || typeof observedAt !== 'string' || !Number.isFinite(Date.parse(observedAt))) {
    throw new TypeError('Retention worker observation is invalid.');
  }
  const event = { component: 'ocs.retention', worker, status, observedAt: new Date(observedAt).toISOString() };
  if (code !== undefined) event.code = typeof code === 'string' && SAFE_CODE.test(code) ? code : 'UNSPECIFIED';
  if (durationMs !== undefined) {
    if (!Number.isSafeInteger(durationMs) || durationMs < 0) throw new TypeError('Retention worker duration is invalid.');
    event.durationMs = durationMs;
  }
  return `${JSON.stringify(event)}\n`;
}

export function writeRetentionWorkerObservation(stream, details) {
  if (!stream || typeof stream.write !== 'function') throw new TypeError('Retention worker log stream is invalid.');
  stream.write(formatRetentionWorkerObservation(details));
}
