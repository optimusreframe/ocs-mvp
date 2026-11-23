import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { parse } from 'yaml';

const workflowDirectory = '.github/workflows';
const workflowFiles = (await readdir(workflowDirectory))
  .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
  .sort();
assert.deepEqual(workflowFiles, ['ci.yml', 'pages.yml'],
  'new workflow files require an explicit release-boundary review before CI can pass');

const workflow = parse(await readFile('.github/workflows/ci.yml', 'utf8'));
const packageJson = JSON.parse(await readFile('package.json', 'utf8'));
assert.equal(workflow.name, 'OCS CI', 'the checked workflow must be the OCS CI workflow');
assert.deepEqual(Object.keys(workflow.on ?? {}).sort(), ['pull_request', 'push'], 'CI runs only on pull requests and pushes');
assert.deepEqual(workflow.on.push.branches, ['main'], 'push CI is limited to main');
assert.deepEqual(workflow.on.pull_request.branches, ['main'], 'pull request CI targets main');
assert.deepEqual(workflow.permissions, { contents: 'read' }, 'CI must use read-only repository permissions');

const steps = workflow.jobs?.verify?.steps;
assert.ok(Array.isArray(steps), 'CI must define a verification job');
const checkout = steps.find((step) => step.name === 'Check out source');
const setupNode = steps.find((step) => step.name === 'Set up Node.js');
assert.equal(checkout?.uses, 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
  'checkout must use the reviewed immutable v7.0.1 action revision');
assert.equal(setupNode?.uses, 'actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1',
  'setup-node must use the reviewed immutable v7.1.0 action revision');
assert.equal(setupNode?.with?.['node-version'], 22, 'CI must keep the supported Node.js project runtime');
const commands = steps.filter((step) => typeof step.run === 'string').map((step) => step.run);
for (const command of [
  'npm run test:domain',
  'npm run test:ui-contracts',
  'npm run test:local-api-contract',
  'npm run test:local-database-boundary',
  'npm run test:publication-guard',
  'npm run test:api-runner',
  'npm run test:exports',
  'npm run test:notifications',
  'npm run test:backup-integrity',
  'npm run test:scanner',
  'npm run test:storage',
  'npm run test:worker-roles',
  'npm run test:automation-schedule-worker',
  'npm run test:policy-extraction-provider',
  'npm run test:production-boundary',
  'npm run test:control-plane-postgres',
  'npm run db:up',
  'npm run test:api',
  'npm run db:backup:rehearsal',
  'npm run build',
  'npm run verify:local-release',
]) {
  assert.ok(commands.includes(command), `CI is missing required command: ${command}`);
}
assert.ok(commands.indexOf('npm run test:backup-integrity') < commands.indexOf('npm run test:scanner'), 'scanner tests must run before PostgreSQL starts');
assert.ok(commands.indexOf('npm run test:scanner') < commands.indexOf('npm run test:storage'), 'scanner tests precede storage tests');
assert.ok(commands.indexOf('npm run test:storage') < commands.indexOf('npm run test:policy-extraction-provider'), 'storage tests precede policy provider tests');
assert.ok(commands.indexOf('npm run test:storage') < commands.indexOf('npm run test:worker-roles'), 'storage tests precede worker role tests');
assert.ok(commands.indexOf('npm run test:worker-roles') < commands.indexOf('npm run test:policy-extraction-provider'), 'worker role tests precede policy provider tests');
assert.ok(commands.indexOf('npm run test:automation-schedule-worker') < commands.indexOf('npm run db:up'), 'scheduled automation worker boundary tests must run without PostgreSQL startup');
assert.ok(commands.indexOf('npm run test:worker-roles') < commands.indexOf('npm run test:automation-schedule-worker'), 'worker ACL contracts precede scheduled automation runtime tests');
assert.ok(commands.indexOf('npm run test:policy-extraction-provider') < commands.indexOf('npm run db:up'), 'provider boundary tests must run before PostgreSQL starts');
assert.ok(commands.indexOf('npm run test:production-boundary') < commands.indexOf('npm run db:up'), 'production runtime boundary tests must run without depending on the API test database');
assert.ok(commands.indexOf('npm run test:local-database-boundary') < commands.indexOf('npm run db:up'), 'local reset and launcher safety tests run before database startup');
assert.ok(commands.indexOf('npm run test:publication-guard') < commands.indexOf('npm run db:up'), 'Markdown publication guard tests run before database startup');
assert.ok(commands.indexOf('npm run test:api-runner') < commands.indexOf('npm run db:up'), 'API test failure formatting runs before database startup');
assert.ok(commands.indexOf('npm run test:control-plane-postgres') < commands.indexOf('npm run db:up'), 'control-plane PostgreSQL smoke uses its own disposable cluster before API database startup');
const databaseStartup = commands.indexOf('npm run db:up');
for (const command of [
  'npm run check:ci-workflow',
  'npm run test:domain',
  'npm run test:ui-contracts',
  'npm run test:local-api-contract',
  'npm run test:local-database-boundary',
  'npm run test:publication-guard',
  'npm run test:api-runner',
  'npm run test:exports',
  'npm run test:notifications',
  'npm run test:backup-integrity',
  'npm run test:scanner',
  'npm run test:storage',
  'npm run test:worker-roles',
  'npm run test:automation-schedule-worker',
  'npm run test:policy-extraction-provider',
  'npm run test:production-boundary',
  'npm run test:control-plane-postgres',
]) {
  assert.ok(commands.indexOf(command) >= 0 && commands.indexOf(command) < databaseStartup,
    `${command} must finish before CI starts PostgreSQL`);
}
assert.ok(commands.indexOf('npm run db:up') < commands.indexOf('npm run test:api'), 'PostgreSQL must start before API tests');
assert.ok(commands.indexOf('npm run test:api') < commands.indexOf('npm run db:backup:rehearsal'), 'API tests must pass before the backup/restore rehearsal');
assert.ok(commands.indexOf('npm run db:backup:rehearsal') < commands.indexOf('npm run build'), 'backup/restore rehearsal must pass before the build gate');
assert.ok(commands.indexOf('npm run build') < commands.indexOf('npm run verify:local-release'), 'CI verifies the release bundle after its publication-guarded build');
assert.equal(commands.at(-1), 'docker compose -f server/docker-compose.yml down', 'CI cleanup must be the last command');
assert.equal(steps.at(-1).if, 'always()', 'the local PostgreSQL container must be stopped even after a failed gate');
const localVerification = packageJson.scripts?.['verify:local'];
assert.equal(typeof localVerification, 'string', 'the local verification pipeline must remain declared');
const localReleaseVerification = packageJson.scripts?.['verify:local-release'];
assert.equal(typeof localReleaseVerification, 'string', 'the local release verification pipeline must remain declared');
assert.ok(localReleaseVerification.includes('npm run build'), 'local release verification must build the production frontend');
assert.ok(localReleaseVerification.includes('npm run test:release-bundle'), 'local release verification must validate its reproducible package manifest');
assert.ok(localReleaseVerification.includes('node scripts/verify-local-release.mjs'), 'local release verification must exercise offline installation and fail-closed startup');
assert.ok(localVerification.startsWith('npm run check:ci-workflow && '), 'local verification must run the workflow boundary contract before other checks');
assert.ok(localVerification.includes('npm run test:local-api-contract'), 'local verification must test the loopback API contract probe without starting or mutating a runtime');
assert.ok(localVerification.includes('npm run test:policy-extraction-provider'), 'local verification must run the offline policy-extraction provider/worker boundary suite');
assert.ok(localVerification.indexOf('npm run test:automation-schedule-worker') < localVerification.indexOf('npm run test:policy-extraction-provider'), 'local verification runs worker composition checks before policy-extraction provider checks');
assert.ok(localVerification.indexOf('npm run test:policy-extraction-provider') < localVerification.indexOf('npm run test:production-boundary'), 'policy-extraction provider checks run before production boundary and PostgreSQL startup');
const localVerificationCommands = localVerification.split('&&').map(command => command.trim());
const localApiTestIndex = localVerificationCommands.indexOf('npm run test:api');
const localBackupRehearsalIndex = localVerificationCommands.indexOf('npm run db:backup:rehearsal');
const localReleaseIndex = localVerificationCommands.indexOf('npm run verify:local-release');
assert.ok(localApiTestIndex >= 0 && localBackupRehearsalIndex > localApiTestIndex && localReleaseIndex > localBackupRehearsalIndex,
  'local verification runs the disposable backup/restore rehearsal after API tests and then verifies the production release bundle');
assert.equal(localVerificationCommands.at(-1), 'npm run verify:local-release', 'local verification must finish with the offline production release preflight');

const serialized = JSON.stringify(workflow);
assert.doesNotMatch(serialized, /deploy-pages|upload-pages-artifact|pages:\s*write|id-token:\s*write|secrets\./i,
  'CI must not deploy Pages, request publishing tokens, or use secrets');

const pagesWorkflow = parse(await readFile('.github/workflows/pages.yml', 'utf8'));
assert.equal(pagesWorkflow.name, 'Deploy OCS demo to GitHub Pages', 'the separately reviewed Pages workflow must remain the demo workflow');
assert.deepEqual(Object.keys(pagesWorkflow.on ?? {}), ['workflow_dispatch'],
  'the demo Pages workflow must stay manual and must not publish on push or pull request');
const pagesSteps = Object.values(pagesWorkflow.jobs ?? {}).flatMap((job) => job.steps ?? []);
assert.ok(pagesSteps.some((step) => step.run === 'node scripts/check-no-markdown-in-git.js'),
  'Pages must reject local development Markdown before building');
assert.ok(pagesSteps.some((step) => step.run === 'npm run build'),
  'Pages must build through the guarded production bundle command');
assert.ok(pagesSteps.some((step) => step.uses === 'actions/upload-pages-artifact@v3'),
  'the demo workflow must publish only its reviewed static Pages artifact');
assert.ok(pagesSteps.some((step) => step.uses === 'actions/deploy-pages@v4'),
  'the demo workflow must use the reviewed GitHub Pages deployment action');

const packageManifest = JSON.parse(await readFile('package.json', 'utf8'));
const offlineBoundary = packageManifest.scripts?.['test:production-boundary'];
assert.equal(typeof offlineBoundary, 'string', 'the production boundary must have an explicit offline test command');
for (const testFile of [
  'server/test/claim-export-schema-domain-contract.test.js',
  'server/rate-limit/postgres-store-contract.test.js',
  'server/rate-limit/keyring.test.js',
  'server/test/rate-limit-retention-worker.test.js',
  'server/test/network-egress-inventory.test.js',
]) {
  assert.ok(offlineBoundary.includes(testFile), `the offline production boundary must include ${testFile}`);
}
assert.ok(!offlineBoundary.includes('server/test/postgres-rate-limit-store.test.js'),
  'database-dependent rate-limit integration tests must not enter the offline boundary before its isolated PostgreSQL step');

console.log('Workflow boundary passed: CI is read-only and non-deploying; Pages remains a separate, manual-only demo release; unreviewed workflow files are rejected.');
