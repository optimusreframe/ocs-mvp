import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const migrations = new URL('../db/migrations/', import.meta.url);
const artifactSql = readFileSync(new URL('117_claim_exports.sql', migrations), 'utf8');
const jobsSql = readFileSync(new URL('154_claim_export_jobs.sql', migrations), 'utf8');
const finishSql = readFileSync(new URL('158_claim_export_job_finish.sql', migrations), 'utf8');
const domain = readFileSync(fileURLToPath(new URL('../../packages/ocs-domain/src/claim-export-jobs.js', import.meta.url)), 'utf8');
const app = readFileSync(fileURLToPath(new URL('../app.js', import.meta.url)), 'utf8');

function quotedValues(source) {
  return [...source.matchAll(/'([a-z_]+)'/g)].map((match) => match[1]);
}

test('claim export artifact status constraint matches the API artifact lifecycle', () => {
  const statuses = artifactSql.match(/status text NOT NULL CHECK \(status IN \(([^)]*)\)\)/)?.[1];
  assert.ok(statuses, 'claim_exports declares a closed artifact status set');
  const sqlStatuses = quotedValues(statuses);
  assert.deepEqual(sqlStatuses, ['ready', 'revoked', 'expired']);
  assert.match(app, /CASE WHEN e\.status='ready' AND e\.expires_at<=now\(\) THEN 'expired'/,
    'the export listing derives expiry without mutating the artifact');
  assert.match(app, /status='expired'[\s\S]*?status='revoked'/,
    'the artifact routes only transition ready artifacts into reviewed terminal states');
  assert.match(app, /artifact\.status='ready' AND artifact\.expires_at>now\(\)/,
    'job reads expose a download artifact only while ready and unexpired');
  assert.match(artifactSql, /ENABLE ROW LEVEL SECURITY[\s\S]*?FORCE ROW LEVEL SECURITY[\s\S]*?USING \(agency_id=app_current_agency\(\)\)/,
    'the export artifact remains tenant scoped at the database boundary');
});

test('claim export job status and failure code sets match the domain validator', () => {
  const statuses = jobsSql.match(/status text NOT NULL DEFAULT 'queued'\s+CHECK \(status IN \(([^)]*)\)\)/)?.[1];
  const failures = finishSql.match(/ADD CONSTRAINT claim_export_jobs_failure_code_check\s+CHECK \(failure_code IN \(([^)]*)\)\)/)?.[1];
  assert.ok(statuses, 'claim_export_jobs declares its lifecycle states');
  assert.ok(failures, 'the final failure-code migration declares its complete set');

  const sqlStatuses = quotedValues(statuses);
  const domainStatuses = domain.match(/!\[([^\]]+)\]\.includes\(job\.status\)/)?.[1]?.match(/'([^']+)'/g)?.map((value) => value.slice(1, -1));
  assert.deepEqual(domainStatuses, sqlStatuses);
  const sqlFailures = quotedValues(failures);
  for (const failure of sqlFailures) assert.match(domain, new RegExp(`'${failure}'`), `${failure} must remain recognized by the domain validator`);
  assert.deepEqual(sqlStatuses, ['queued', 'processing', 'ready', 'failed', 'cancelled']);
  assert.deepEqual(sqlFailures, ['storage_unavailable', 'worker_interrupted', 'permission_changed', 'source_changed', 'limit_exceeded', 'no_rows', 'cancelled']);
});
