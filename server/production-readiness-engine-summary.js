const ENGINE_RULES = Object.freeze([
  Object.freeze({ engine: 'application_runtime', matches: (name) => name.startsWith('application.') || name === 'identity_provider' }),
  Object.freeze({ engine: 'control_plane_tenants', matches: (name) => name.startsWith('tenant_backup_restore')
    || name === 'database.schema_parity' || name === 'secret_custody' || name === 'deployment_authorization' }),
  Object.freeze({ engine: 'workers_data', matches: (name) => name.startsWith('worker.') || name.startsWith('maintenance.')
    || name.startsWith('lease.') || name === 'private_storage' || name === 'runtime_operations' }),
]);
const STATUSES = new Set(['passed', 'blocked', 'not_verified']);

function invalid() {
  throw new Error('Production readiness summary input is invalid.');
}

function engineStatus(counts) {
  if (counts.blocked > 0) return 'blocked';
  if (counts.not_verified > 0) return 'not_verified';
  return 'passed';
}

/** Return a tenant-safe, identifier-free readiness summary for the three OCS engines. */
export function summarizeProductionReadinessEngines(report) {
  if (!report || typeof report !== 'object' || !Array.isArray(report.checks)) invalid();
  const counters = new Map(ENGINE_RULES.map(({ engine }) => [engine, { passed: 0, blocked: 0, not_verified: 0 }]));
  const seen = new Set();
  for (const check of report.checks) {
    if (!check || typeof check.name !== 'string' || !STATUSES.has(check.status) || seen.has(check.name)) invalid();
    seen.add(check.name);
    const rule = ENGINE_RULES.find(({ matches }) => matches(check.name));
    if (!rule) invalid();
    counters.get(rule.engine)[check.status] += 1;
  }
  const engines = ENGINE_RULES.map(({ engine }) => {
    const counts = counters.get(engine);
    return Object.freeze({ engine, status: engineStatus(counts), checks: Object.freeze({ ...counts }) });
  });
  const totals = engines.reduce((sum, { checks }) => ({
    passed: sum.passed + checks.passed,
    blocked: sum.blocked + checks.blocked,
    not_verified: sum.not_verified + checks.not_verified,
  }), { passed: 0, blocked: 0, not_verified: 0 });
  return Object.freeze({
    status: engines.every(({ status }) => status === 'passed') ? 'ready' : 'blocked',
    externalConnectionsAttempted: report.externalConnectionsAttempted === true,
    engines: Object.freeze(engines), checks: Object.freeze(totals),
  });
}
