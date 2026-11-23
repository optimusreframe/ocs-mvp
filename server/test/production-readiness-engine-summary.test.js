import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeProductionReadinessEngines } from '../production-readiness-engine-summary.js';
import { collectProductionEngineReadinessSummary } from '../production-engine-readiness-summary.js';

test('three-engine summary groups every readiness gate into aggregate status counts', () => {
  const summary = summarizeProductionReadinessEngines({
    externalConnectionsAttempted: false,
    checks: [
      { name: 'application.configuration', status: 'passed' },
      { name: 'identity_provider', status: 'not_verified' },
      { name: 'tenant_backup_restore.provider_coverage', status: 'blocked' },
      { name: 'database.schema_parity', status: 'not_verified' },
      { name: 'deployment_authorization', status: 'not_verified' },
      { name: 'worker.document-scanner', status: 'blocked' },
      { name: 'maintenance.backup', status: 'blocked' },
      { name: 'lease.document-scanner', status: 'passed' },
      { name: 'private_storage', status: 'not_verified' },
      { name: 'runtime_operations', status: 'not_verified' },
      { name: 'secret_custody', status: 'not_verified' },
    ],
  });
  assert.deepEqual(summary, {
    status: 'blocked', externalConnectionsAttempted: false,
    engines: [
      { engine: 'application_runtime', status: 'not_verified', checks: { passed: 1, blocked: 0, not_verified: 1 } },
      { engine: 'control_plane_tenants', status: 'blocked', checks: { passed: 0, blocked: 1, not_verified: 3 } },
      { engine: 'workers_data', status: 'blocked', checks: { passed: 1, blocked: 2, not_verified: 2 } },
    ],
    checks: { passed: 2, blocked: 3, not_verified: 6 },
  });
  assert.doesNotMatch(JSON.stringify(summary), /agencyId|deploymentId|tenant-id/);
});

test('three-engine summary rejects duplicate, unknown, or malformed readiness checks', () => {
  assert.throws(() => summarizeProductionReadinessEngines({ checks: [{ name: 'unknown', status: 'blocked' }] }), /summary input is invalid/);
  assert.throws(() => summarizeProductionReadinessEngines({ checks: [
    { name: 'worker.scan', status: 'passed' }, { name: 'worker.scan', status: 'blocked' },
  ] }), /summary input is invalid/);
  assert.throws(() => summarizeProductionReadinessEngines({ checks: [{ name: 'worker.scan', status: 'ready' }] }), /summary input is invalid/);
});

test('local engine readiness command summary stays blocked and does not attempt connections', () => {
  const summary = collectProductionEngineReadinessSummary({ env: {} });
  assert.equal(summary.status, 'blocked');
  assert.equal(summary.externalConnectionsAttempted, false);
  assert.deepEqual(summary.engines.map(({ engine }) => engine), ['application_runtime', 'control_plane_tenants', 'workers_data']);
  assert.ok(summary.engines.every(({ status }) => status !== 'passed'));
});
