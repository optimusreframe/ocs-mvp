import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { formatApiTestFailure, formatApiTestSuccess } from './api-test-failure-format.js';
import { assertDisposableApiTestRuntime, createDisposableApiTestEnvironment } from './disposable-api-environment.js';

const { Pool } = pg;
const callerEnvironment = { ...process.env };
const image = 'postgres:17-alpine';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const suffix = `${process.pid}-${randomUUID().slice(0, 8)}`;
const network = `ocs-api-tests-net-${suffix}`;
const container = `ocs-api-tests-pg-${suffix}`;
const docker = (args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
async function reserveLoopbackPort(port = 0) {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  const reservedPort = server.address().port;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return reservedPort;
}

let networkCreated = false;
let containerCreated = false;
let database;
let exitCode = 1;
let stage = 'validate local test runtime';

try {
  assertDisposableApiTestRuntime(callerEnvironment);
  // Never pull an image or reuse a project container/database for integration tests.
  stage = 'inspect local PostgreSQL image';
  docker(['image', 'inspect', image]);
  stage = 'create isolated Docker network';
  docker(['network', 'create', network]);
  networkCreated = true;
  stage = 'reserve a loopback-only test port';
  const port = await reserveLoopbackPort();
  stage = 'start disposable PostgreSQL container';
  docker([
    'run', '--detach', '--name', container, '--pull=never', '--network', network,
    '--publish', `127.0.0.1:${port}:5432`, '--tmpfs', '/var/lib/postgresql/data:rw,size=1g',
    '--mount', `type=bind,source=${path.join(root, 'server/db/init')},target=/docker-entrypoint-initdb.d,readonly`,
    '--health-cmd', 'pg_isready -U ocs_admin -d ocs_local', '--health-interval', '1s', '--health-timeout', '1s', '--health-retries', '30',
    '--env', 'POSTGRES_DB=ocs_local', '--env', 'POSTGRES_USER=ocs_admin', '--env', 'POSTGRES_PASSWORD=local-only-ocs-admin', image,
  ]);
  containerCreated = true;
  stage = 'validate loopback-only port binding';
  let published;
  try { published = docker(['port', container, '5432/tcp']); }
  catch {
    const state = docker(['inspect', '--format', '{{.State.Status}} {{.State.ExitCode}}', container]);
    const bindings = docker(['inspect', '--format', '{{json .HostConfig.PortBindings}} {{json .NetworkSettings.Ports}}', container]);
    process.stderr.write(`Disposable PostgreSQL state: ${state}; bindings: ${bindings}.\n`);
    throw new Error('test database port is unavailable');
  }
  const publishedPort = published.match(/^127\.0\.0\.1:(\d+)$/m)?.[1];
  assert.equal(publishedPort, String(port), 'disposable PostgreSQL must publish the reserved port only on loopback');
  stage = 'wait for disposable PostgreSQL';
  const testEnvironment = createDisposableApiTestEnvironment(callerEnvironment, port);
  const adminUrl = testEnvironment.ADMIN_DATABASE_URL;
  database = new Pool({ connectionString: adminUrl, max: 1, connectionTimeoutMillis: 1000 });
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      await database.query('SELECT 1');
      ready = true;
      break;
    } catch {
      await delay(500);
    }
  }
  assert.ok(ready, 'disposable PostgreSQL did not become ready');
  await database.end();
  database = undefined;

  stage = 'run API integration fixture';
  process.stdout.write('API tests use a disposable PostgreSQL 17 database on loopback and tmpfs; existing containers and project databases are untouched.\n');
  const childOutput = execFileSync(process.execPath, [path.join(root, 'server/test/run-api-tests.js')], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 100 * 1024 * 1024,
    env: testEnvironment,
  });
  process.stdout.write(formatApiTestSuccess(childOutput, { verbose: process.env.OCS_API_TEST_VERBOSE === '1' }));
  exitCode = 0;
} catch (error) {
  if (stage === 'run API integration fixture') {
    const childOutput = `${error?.stdout?.toString?.() ?? ''}\n${error?.stderr?.toString?.() ?? ''}`;
    const summary = childOutput.split(/\r?\n/).filter((line) => /^✖ |^not ok |^ℹ (?:tests|pass|fail|skipped) /.test(line) || /^API test evidence: /.test(line));
    if (summary.length) process.stderr.write(`${summary.join('\n')}\n`);
    else process.stderr.write('API test child exited without a recognized failure summary.\n');
    const failureOutput = process.env.OCS_API_TEST_VERBOSE === '1' ? childOutput : formatApiTestFailure(childOutput);
    if (failureOutput) process.stderr.write(`API test failure details (bounded excerpt):\n${failureOutput}\n`);
  }
  process.stderr.write(`Disposable API test environment failed during: ${stage}.\n`);
  exitCode = 1;
} finally {
  await database?.end().catch(() => {});
  if (containerCreated) {
    try { docker(['rm', '--force', container]); }
    catch { exitCode = 1; }
  }
  if (networkCreated) {
    try { docker(['network', 'rm', network]); }
    catch { exitCode = 1; }
  }
}

process.exitCode = exitCode;
