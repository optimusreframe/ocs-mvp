import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { getOperationsReadinessView, normalizeOperationsReadinessSnapshot, OPERATIONS_READINESS_SNAPSHOT } from './operations-readiness-demo.js';
import { DEMO_ROUTE_GROUPS, demoRouteAccessDecision } from './demo-route-permissions.js';

test('operations readiness snapshot matches the sanitized offline capture and is fully aggregated', () => {
  assert.equal(OPERATIONS_READINESS_SNAPSHOT.checks.length, 45);
  const view = getOperationsReadinessView();
  assert.deepEqual(view.statusCounts, { passed: 0, blocked: 38, not_verified: 7 });
  assert.equal(OPERATIONS_READINESS_SNAPSHOT.externalConnectionsAttempted, false);
  assert.doesNotMatch(JSON.stringify(OPERATIONS_READINESS_SNAPSHOT), /agencyId|deploymentId|runtimeId|worker_runtime_id|privateKey|[0-9a-f]{8}-[0-9a-f-]{27}/i);
  assert.equal(DEMO_ROUTE_GROUPS.agencyAdmin.includes('readiness'), true);
  assert.equal(demoRouteAccessDecision('readiness', 'Admin'), 'allowed');
  for (const role of ['Adjuster', 'Assistant', 'Accounting', 'Customer', 'Mitigation', 'Superadmin']) {
    assert.equal(demoRouteAccessDecision('readiness', role), 'denied');
  }
});

test('readiness controls filter, search, sort and paginate all gate checks', () => {
  const blocked = getOperationsReadinessView({ filter: 'blocked' });
  assert.equal(blocked.total, 38);
  assert.ok(blocked.checks.every((check) => check.status === 'blocked'));
  const unverified = getOperationsReadinessView({ filter: 'not_verified', query: 'connection' });
  assert.equal(unverified.total, 3);
  assert.ok(unverified.checks.every((check) => check.status === 'not_verified'));
  const firstPage = getOperationsReadinessView({ page: 0 });
  assert.equal(firstPage.checks.length, 10);
  const secondPage = getOperationsReadinessView({ page: 1 });
  assert.equal(secondPage.checks.length, 10);
  assert.notEqual(firstPage.checks[0].name, secondPage.checks[0].name);
  assert.equal(getOperationsReadinessView({ page: 100 }).page, 4);
  assert.equal(getOperationsReadinessView({ filter: 'invalid', sort: 'invalid' }).filter, 'all');
  assert.equal(getOperationsReadinessView({ sort: 'status' }).checks[0].status, 'blocked');
});

test('lease diagnostic remains an isolated synthetic example with internally consistent counts', () => {
  const example = OPERATIONS_READINESS_SNAPSHOT.workerLeaseExample;
  assert.equal(example.matchedWorkerCount + example.missingWorkerCount + example.mismatchedWorkerCount, example.expectedWorkerCount);
  assert.equal(example.mismatchedWorkerCount,
    example.inactiveLeaseCount + example.expiredLeaseCount + example.deploymentMismatchCount + example.leaseDurationMismatchCount);
  assert.doesNotMatch(JSON.stringify(example), /agencyId|deploymentId|runtimeId|workerId/i);
});

test('fresh local snapshots validate their boundary and retain only known decision labels', () => {
  const normalized = normalizeOperationsReadinessSnapshot({
    capturedAt: '2026-11-10T15:00:00.000Z', source: 'local_offline_checker', status: 'blocked', ready: false,
    externalConnectionsAttempted: false,
    checks: [{ name: 'custom.gate', status: 'blocked', code: 'missing_setup', requirements: { private: true } }],
    humanDecisionGates: [{ id: 'D-14', topic: 'global_operator_authority', readinessChecks: ['private'] }],
  });
  assert.equal(normalized.humanDecisionGates[0].title, 'Autoridad global de operadores');
  assert.equal(normalized.humanDecisionGates[0].readinessChecks, undefined);
  assert.deepEqual(getOperationsReadinessView({ snapshot: normalized }).statusCounts, { passed: 0, blocked: 1, not_verified: 0 });
  assert.throws(() => normalizeOperationsReadinessSnapshot({ ...normalized, externalConnectionsAttempted: true }));
  assert.throws(() => normalizeOperationsReadinessSnapshot({ ...normalized, checks: [{ name: 'bad', status: 'connected', code: 'bad' }] }));
});

test('readiness view is linked from agency admin navigation and loads only when opened', () => {
  const shell = readFileSync(new URL('../src/full-demo-screens.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('./full-demo.js', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(shell, /<section id="readiness" class="screen">[\s\S]*?data-operations-readiness-root/);
  assert.match(index, /title="Readiness y operaciones" data-screen="readiness"/);
  assert.match(app, /if\(event\.detail\?\.id==='readiness'\)loadOperationsReadinessDemo\(\)/);
  assert.match(app, /import\('\.\/operations-readiness-demo\.js'\)/);
  assert.match(app, /refreshSnapshot:import\.meta\.env\.DEV\?async\(\)=>\{const response=await fetch\('\/__ocs\/local-readiness'/);
  assert.match(app, /credentials:'same-origin',cache:'no-store'/);
  assert.doesNotMatch(app, /readWorkerLeaseCoverage/);
});
