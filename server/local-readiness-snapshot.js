import { collectProductionReleaseReadiness } from './production-release-readiness.js';

/** Return a safe, offline-only readiness view for the loopback development UI. */
export function collectLocalReadinessSnapshot({
  collect = collectProductionReleaseReadiness,
  now = () => new Date(),
} = {}) {
  const report = collect({ env: {} });
  if (!report || report.externalConnectionsAttempted !== false || !Array.isArray(report.checks)
    || !Array.isArray(report.humanDecisionGates)) {
    throw new Error('Offline readiness collector returned an invalid or connected report.');
  }
  const checks = report.checks.map(({ name, status, code }) => {
    if (typeof name !== 'string' || typeof code !== 'string'
      || !['passed', 'blocked', 'not_verified'].includes(status)) {
      throw new Error('Offline readiness collector returned an invalid check.');
    }
    return Object.freeze({ name, status, code });
  });
  const humanDecisionGates = report.humanDecisionGates.map(({ id, topic }) => {
    if (typeof id !== 'string' || typeof topic !== 'string') {
      throw new Error('Offline readiness collector returned an invalid human gate.');
    }
    return Object.freeze({ id, topic });
  });
  const capturedAt = now().toISOString();
  return Object.freeze({
    capturedAt,
    source: 'local_offline_checker',
    status: report.status,
    ready: report.ready === true,
    externalConnectionsAttempted: false,
    checks: Object.freeze(checks),
    humanDecisionGates: Object.freeze(humanDecisionGates),
  });
}
