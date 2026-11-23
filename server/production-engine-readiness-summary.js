import { pathToFileURL } from 'node:url';
import { collectProductionReleaseReadiness } from './production-release-readiness.js';
import { summarizeProductionReadinessEngines } from './production-readiness-engine-summary.js';

export function collectProductionEngineReadinessSummary({ env = process.env } = {}) {
  return summarizeProductionReadinessEngines(collectProductionReleaseReadiness({ env }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = collectProductionEngineReadinessSummary();
  process.stdout.write(`${JSON.stringify(report)}\n`);
  if (report.status !== 'ready') process.exitCode = 1;
}
