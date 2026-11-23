import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { buildApp } from '../app.js';
import { assertOcsLocalDatabasePair, assertOcsTestDatabaseUrl, localAdminDatabaseUrl, localAppDatabaseUrl } from '../db/local-config.js';
import { applyMigrationAtomically } from '../db/migration-runner.js';
import { formatSafeOperationalFailure } from '../safe-operational-error.js';

process.env.OCS_RUNTIME = 'local-development';

const { Client, Pool } = pg;
const migrationDirectory = fileURLToPath(new URL('../db/migrations/', import.meta.url));
const dbName = `ocs_test_${process.pid}_${randomBytes(5).toString('hex')}`;
const port = Number(process.env.OCS_CUSTOMER360_FIXTURE_PORT || 4181);
const source = assertOcsLocalDatabasePair({
  adminDatabaseUrl: localAdminDatabaseUrl(),
  appDatabaseUrl: localAppDatabaseUrl(),
});
const adminSource = new Client({ connectionString: source.adminUrl.href, application_name: 'ocs-customer360-browser-fixture-admin' });
const testAdminUrl = new URL(source.adminUrl.href);
testAdminUrl.pathname = `/${dbName}`;
const testAppUrl = new URL(source.appUrl.href);
testAppUrl.pathname = `/${dbName}`;
assertOcsTestDatabaseUrl(testAdminUrl.href, 'ocs_admin');
assertOcsTestDatabaseUrl(testAppUrl.href, 'ocs_app');

let databaseCreated = false;
let api;
let pool;
let fixtureDocumentRoot;
let finishShutdown;
const shutdownRequested = new Promise((resolve) => { finishShutdown = resolve; });

async function waitForShutdown() {
  process.once('SIGINT', finishShutdown);
  process.once('SIGTERM', finishShutdown);
  await shutdownRequested;
}

try {
  await adminSource.connect();
  await adminSource.query(`CREATE DATABASE "${dbName}"`);
  databaseCreated = true;

  const migrationClient = new Client({ connectionString: testAdminUrl.href, application_name: 'ocs-customer360-browser-fixture-migrate' });
  try {
    await migrationClient.connect();
    await migrationClient.query('CREATE TABLE schema_migrations (name text PRIMARY KEY, checksum text, applied_at timestamptz NOT NULL DEFAULT now())');
    const migrationNames = (await readdir(migrationDirectory)).filter((name) => name.endsWith('.sql')).sort();
    for (const name of migrationNames) {
      const sql = await readFile(path.join(migrationDirectory, name), 'utf8');
      await applyMigrationAtomically(migrationClient, name, sql);
    }
    await migrationClient.query(await readFile(new URL('../db/seed.sql', import.meta.url), 'utf8'));
    // Disposable browser-only fixture: expose channels on this fictitious client so the OTP UI can be exercised.
    // The shared seed stays unverified; these fixed demo fingerprints are never sent to delivery providers.
    await migrationClient.query(`UPDATE clients SET
      email_verification_status='verified',email_verified_at='2026-01-01T00:00:00Z',email_verified_fingerprint=decode(repeat('1',64),'hex'),email_verification_key_id='local-demo-v1',
      phone_verification_status='verified',phone_verified_at='2026-01-01T00:00:00Z',phone_verified_fingerprint=decode(repeat('2',64),'hex'),phone_verification_key_id='local-demo-v1'
      WHERE agency_id='11111111-1111-4111-8111-111111111111' AND id='21111111-1111-4111-8111-111111111111'`);
    await migrationClient.query(`UPDATE agency_role_capabilities
      SET capabilities=array_remove(capabilities,'claims.read'),version=version+1,updated_at=now()
      WHERE agency_id='11111111-1111-4111-8111-111111111111' AND role='adjuster' AND 'notes.read'=ANY(capabilities)`);
  } finally {
    await migrationClient.end();
  }

  fixtureDocumentRoot = await mkdtemp(path.join(os.tmpdir(), 'ocs-customer360-browser-fixture-'));
  pool = new Pool({ connectionString: testAppUrl.href, max: 3, application_name: 'ocs-customer360-browser-fixture-api' });
  api = await buildApp({ pool, documentRoot: fixtureDocumentRoot, globalRateLimitMax: 10000 });
  if (process.env.OCS_BROWSER_FIXTURE_TRACE_PORTAL === '1') {
    api.addHook('onResponse', async (request, reply) => {
      if (!request.url.startsWith('/v1/portal/') && !request.url.startsWith('/v1/auth/portal/')) return;
      process.stdout.write(`Portal fixture trace ${JSON.stringify({ method: request.method, path: request.url.split('?')[0], status: reply.statusCode,
        sessionCookiePresent: typeof request.headers.cookie === 'string' && request.headers.cookie.includes('__Host-ocs_portal_session='),
        sessionResolved: Boolean(request.portalSessionHash && request.portalIdentity) })}.\n`);
    });
  }
  api.post('/__test/shutdown', async (_request, reply) => {
    setTimeout(finishShutdown, 50);
    return reply.code(202).send({ status: 'stopping' });
  });
  const claimId = '61111111-1111-4111-8111-111111111111';
  const suffix = randomBytes(4).toString('hex').toUpperCase();
  const note = await api.inject({
    method: 'POST',
    url: `/v1/claims/${claimId}/notes`,
    headers: { 'x-ocs-demo-actor': 'admin-a', 'idempotency-key': randomUUID() },
    payload: { title: `Fixture local ${suffix}`, body: `Nota sintética temporal para verificar Cliente 360 → Notas → Claim (${suffix}).` },
  });
  if (note.statusCode !== 201) throw new Error(`Synthetic browser note setup failed with HTTP ${note.statusCode}.`);
  const noteId = note.json().id;
  await api.listen({ host: '127.0.0.1', port });
  process.stdout.write(`Temporary browser fixture ready at http://127.0.0.1:${port}; database=${dbName}; claim=${claimId}; note=${noteId}.\n`);
  process.stdout.write(`Use only with the isolated Vite proxy. Stop cleanly with POST http://127.0.0.1:${port}/__test/shutdown and header x-ocs-demo-actor: admin-a so the temporary database is removed.\n`);
  await waitForShutdown();
} catch (error) {
  process.stderr.write(formatSafeOperationalFailure('Customer 360 browser fixture', error));
  process.exitCode = 1;
} finally {
  if (api) await api.close().catch(() => {});
  if (pool) await pool.end().catch(() => {});
  if (fixtureDocumentRoot) await rm(fixtureDocumentRoot, { recursive: true, force: true }).catch(() => {});
  if (databaseCreated) {
    await adminSource.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()', [dbName]).catch(() => {});
    await adminSource.query(`DROP DATABASE "${dbName}"`).catch((error) => {
      process.stderr.write(formatSafeOperationalFailure('Customer 360 fixture cleanup', error));
      process.exitCode = 1;
    });
  }
  await adminSource.end().catch(() => {});
  process.stdout.write(`Temporary browser fixture ${dbName} closed.\n`);
}
