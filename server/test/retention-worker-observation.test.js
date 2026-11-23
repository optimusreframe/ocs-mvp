import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { formatRetentionWorkerObservation, writeRetentionWorkerObservation } from '../retention-worker-observation.js';

const root = new URL('../../', import.meta.url);
const read = (relativePath) => readFileSync(new URL(relativePath, root), 'utf8');

test('retention observations expose only bounded operational metadata', () => {
  const line = formatRetentionWorkerObservation({
    worker: 'policy-job-retention', status: 'completed', affectedCount: 4,
    failedCount: 0,
    intervalMs: 3_600_000, retentionMs: 10_368_000_000, durationMs: 27,
    observedAt: '2026-11-08T12:00:00.000Z',
  });
  assert.deepEqual(JSON.parse(line), {
    component: 'ocs.retention', worker: 'policy-job-retention', status: 'completed',
    observedAt: '2026-11-08T12:00:00.000Z',
    durationMs: 27,
  });
  assert.doesNotMatch(line, /agency|tenant|claim|email|object|stack|message|retentionMs|intervalMs|affectedCount|failedCount|10368000000|3600000|\"4\"/i);
});

test('failure observations preserve only an allowlisted code and never an error message', () => {
  const line = formatRetentionWorkerObservation({
    worker: 'idempotency-retention', status: 'failed', code: 'ECONNREFUSED',
    error: new Error('/private/agency/claim details'),
    observedAt: '2026-11-08T12:00:00.000Z',
  });
  assert.deepEqual(JSON.parse(line), {
    component: 'ocs.retention', worker: 'idempotency-retention', status: 'failed',
    observedAt: '2026-11-08T12:00:00.000Z', code: 'ECONNREFUSED',
  });
  assert.doesNotMatch(line, /private|agency|claim|error/i);
  assert.equal(JSON.parse(formatRetentionWorkerObservation({ worker: 'rate-limit-retention', status: 'failed', code: '/tmp/secret' })).code, 'UNSPECIFIED');
  assert.throws(() => formatRetentionWorkerObservation({ worker: 'rate-limit-retention', status: 'completed', durationMs: -1 }), TypeError);
  assert.throws(() => formatRetentionWorkerObservation({ worker: 'rate-limit-retention', status: 'completed', durationMs: 1.5 }), TypeError);
});

test('invalid worker identity, status, timestamps, and counts fail closed', () => {
  for (const details of [
    { worker: 'unknown', status: 'completed' },
    { worker: 'claim-export-retention', status: 'expired' },
    { worker: 'claim-export-retention', status: 'completed', observedAt: 'not-a-date' },
  ]) assert.throws(() => formatRetentionWorkerObservation(details), TypeError);
  const minimized = formatRetentionWorkerObservation({ worker: 'claim-export-retention', status: 'completed', affectedCount: 12345, failedCount: 678, intervalMs: 60000, retentionMs: 86400000, observedAt: '2026-11-08T12:00:00.000Z' });
  assert.doesNotMatch(minimized, /12345|678|60000|86400000|affectedCount|failedCount|intervalMs|retentionMs/);
});

test('writer emits one newline-delimited event to the selected stream', () => {
  let output = '';
  writeRetentionWorkerObservation({ write: (value) => { output += value; } }, {
    worker: 'claim-export-retention', status: 'started', intervalMs: 60_000, retentionMs: 86_400_000,
    observedAt: '2026-11-08T12:00:00.000Z',
  });
  assert.equal(output, '{"component":"ocs.retention","worker":"claim-export-retention","status":"started","observedAt":"2026-11-08T12:00:00.000Z"}\n');
  assert.doesNotMatch(output, /intervalMs|retentionMs|affectedCount|failedCount|86400000|60000/);
});

test('every configured tenant retention process uses the bounded structured observer', () => {
  const sourcePaths = [
    'server/db/idempotency-retention-worker.js',
    'server/db/rate-limit-retention-worker.js',
    'server/db/policy-extraction-job-retention-worker.js',
    'server/db/oidc-login-transaction-retention-worker.js',
    'server/exports/claim-export-retention-worker.js',
    'server/db/expire-contact-challenges.js',
    'server/db/backup-worker-cli.js',
    'server/maintenance/production-maintenance-worker-process.js',
  ];
  for (const sourcePath of sourcePaths) {
    const source = read(sourcePath);
    assert.match(source, /writeRetentionWorkerObservation/ , sourcePath);
    assert.match(source, /status:'failed'|status: 'failed'|status: signal\?\.aborted[^\n]*'failed'/, `${sourcePath} records failures with a safe code`);
    assert.match(source,/performance\.now\(\)/,`${sourcePath} measures each bounded cycle with a monotonic clock`);
    assert.match(source,/durationMs/,`${sourcePath} includes duration in its aggregate observation`);
  }
  assert.match(read('server/maintenance/backup-restore-session-reconciliation-worker-production.js'), /runProductionMaintenanceWorkerProcess/);
  assert.match(read('server/db/qa-retention-workers.js'), /idempotency-retention-worker\.js/);
  assert.match(read('server/production-release-readiness.js'), /'contact-challenge-expiry'/);
});
