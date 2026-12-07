import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProductionBundle } from './package-production-bundle.mjs';
import { verifyProductionBundleRuntime } from './verify-production-bundle-runtime.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const bundle = await createProductionBundle({ frontend: 'staff' });
await verifyProductionBundleRuntime(bundle.directory);
// The holder-removal scenario also drives the public Portal in its own signed-in browser context.
const portalBuild = spawnSync('npm', ['run', 'build'], { cwd: root, env: process.env, stdio: 'inherit' });
if (portalBuild.error) throw portalBuild.error;
if (portalBuild.status !== 0) process.exit(portalBuild.status ?? 1);
const portal = await createProductionBundle({ frontend: 'mixed' });
await verifyProductionBundleRuntime(portal.directory);
const browserCases = ['staff-import-lifecycle-production-browser-postgres.test.js', 'staff-manual-claim-production-browser-postgres.test.js', 'staff-workflow-studio-production-browser-postgres.test.js', 'staff-client-onboarding-production-browser-postgres.test.js', 'staff-operational-home-production-browser-postgres.test.js', 'staff-home-parent-tasks-production-browser-postgres.test.js', 'staff-home-activity-source-production-browser-postgres.test.js', 'staff-claim-correction-production-browser-postgres.test.js', 'staff-claim-assignment-production-browser-postgres.test.js', 'staff-portfolio-pagination-production-browser-postgres.test.js', 'staff-claim-policy-link-production-browser-postgres.test.js', 'staff-claim-policy-unlink-production-browser-postgres.test.js', 'staff-claim-holder-addition-production-browser-postgres.test.js', 'staff-claim-holder-removal-production-browser-postgres.test.js', 'portal-request-scope-recovery-production-browser-postgres.test.js', 'staff-client-mortgages-production-browser-postgres.test.js', 'staff-client-policy-carrier-production-browser-postgres.test.js', 'staff-policy-carrier-first-link-production-browser-postgres.test.js', 'staff-daily-client-task-production-browser-postgres.test.js', 'staff-inbox-board-production-browser-postgres.test.js', 'staff-client-context-production-browser-postgres.test.js', 'staff-client-asset-maintenance-production-browser-postgres.test.js', 'staff-client-holder-lifecycle-production-browser-postgres.test.js'];

// Run the browser against the same immutable UI bytes as the verified server package.
const isolated = { ...process.env, OCS_NATIVE_STAFF_ARTIFACT: 'staff', OCS_TEST_FILES: JSON.stringify(browserCases), OCS_NATIVE_STAFF_BUNDLE_ID: bundle.manifest.bundleId, OCS_NATIVE_PORTAL_BUNDLE_ID: portal.manifest.bundleId };
delete isolated.OCS_TEST_FILE;
delete isolated.OCS_TEST_NAME_PATTERN;
for (const args of [
  ['scripts/test-staff-entry-browser.mjs', bundle.directory + '/dist'],
  [process.env.OCS_TEST_PG_BIN ? 'server/test/run-api-tests-native-disposable.mjs' : 'server/test/run-api-tests-disposable.js'],
]) {
  const result = spawnSync(process.execPath, args, { cwd: root, env: isolated, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
// The PG harness injects its local resources into the workspace's API factory.
// Compare its packable server and domain sources with the tested release.
for (const file of bundle.manifest.files) {
  if (!file.path.startsWith('server/') && !file.path.startsWith('packages/')) continue;
  const bytes = await readFile(path.join(root, file.path));
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) {
    throw new Error('Runtime source changed during Staff verification: ' + file.path);
  }
}
console.log('Verified local Staff release ' + bundle.manifest.bundleId + ' and Portal release ' + portal.manifest.bundleId + ' with synthetic sessions.');
