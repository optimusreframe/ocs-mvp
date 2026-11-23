import { readFile, readdir, rm, mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { buildApp } from '../app.js';
import { assertOcsLocalDatabasePair, assertOcsTestDatabaseUrl, localAdminDatabaseUrl, localAppDatabaseUrl } from '../db/local-config.js';
import { applyMigrationAtomically } from '../db/migration-runner.js';
import { formatSafeOperationalFailure } from '../safe-operational-error.js';

process.env.OCS_RUNTIME = 'local-development';

const { Client, Pool } = pg;
const migrationDirectory = fileURLToPath(new URL('../db/migrations/', import.meta.url));
const dbName = `ocs_test_${process.pid}_${randomBytes(5).toString('hex')}`;
const port = 4181;
const source = assertOcsLocalDatabasePair({
  adminDatabaseUrl: localAdminDatabaseUrl(),
  appDatabaseUrl: localAppDatabaseUrl(),
});
const adminSource = new Client({ connectionString: source.adminUrl.href, application_name: 'ocs-reports-browser-fixture-admin' });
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

  const migrationClient = new Client({ connectionString: testAdminUrl.href, application_name: 'ocs-reports-browser-fixture-migrate' });
  try {
    await migrationClient.connect();
    await migrationClient.query('CREATE TABLE schema_migrations (name text PRIMARY KEY, checksum text, applied_at timestamptz NOT NULL DEFAULT now())');
    const migrationNames = (await readdir(migrationDirectory)).filter((name) => name.endsWith('.sql')).sort();
    for (const name of migrationNames) {
      const sql = await readFile(path.join(migrationDirectory, name), 'utf8');
      await applyMigrationAtomically(migrationClient, name, sql);
    }
    await migrationClient.query(await readFile(new URL('../db/seed.sql', import.meta.url), 'utf8'));
    await migrationClient.query(`
      INSERT INTO claim_exports (
        id, agency_id, created_by, claim_ids, storage_key, content_sha256,
        byte_size, row_count, status, expires_at, created_at
      )
      SELECT
        gen_random_uuid(),
        '11111111-1111-4111-8111-111111111111'::uuid,
        '81111111-1111-4111-8111-111111111111'::uuid,
        ARRAY['61111111-1111-4111-8111-111111111111'::uuid],
        'reports-browser-fixture/' || gen_random_uuid()::text || '.csv',
        repeat('a', 64), 1, 1, 'revoked',
        now() + interval '1 hour' + (n * interval '1 second'),
        now() + (n * interval '1 second')
      FROM generate_series(1, 105) AS n
    `);
  } finally {
    await migrationClient.end();
  }

  fixtureDocumentRoot = await mkdtemp(path.join(os.tmpdir(), 'ocs-reports-browser-fixture-'));
  pool = new Pool({ connectionString: testAppUrl.href, max: 3, application_name: 'ocs-reports-browser-fixture-api' });
  api = await buildApp({ pool, documentRoot: fixtureDocumentRoot, globalRateLimitMax: 10000 });
  api.post('/__test/shutdown', async (_request, reply) => {
    setTimeout(finishShutdown, 50);
    return reply.code(202).send({ status: 'stopping' });
  });
  await api.listen({ host: '127.0.0.1', port });
  process.stdout.write(`Temporary Reports fixture ready at http://127.0.0.1:${port}; database=${dbName}; revokedExports=105; no export bytes exist.\n`);
  process.stdout.write('Use only with the isolated Vite proxy. Stop with POST http://127.0.0.1:4181/__test/shutdown; the temporary database and document root are removed on close.\n');
  await waitForShutdown();
} catch (error) {
  process.stderr.write(formatSafeOperationalFailure('Reports browser fixture', error));
  process.exitCode = 1;
} finally {
  if (api) await api.close().catch(() => {});
  if (pool) await pool.end().catch(() => {});
  if (fixtureDocumentRoot) await rm(fixtureDocumentRoot, { recursive: true, force: true }).catch(() => {});
  if (databaseCreated) {
    await adminSource.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()', [dbName]).catch(() => {});
    await adminSource.query(`DROP DATABASE "${dbName}"`).catch((error) => {
      process.stderr.write(formatSafeOperationalFailure('Reports fixture cleanup', error));
      process.exitCode = 1;
    });
  }
  await adminSource.end().catch(() => {});
  process.stdout.write(`Temporary Reports fixture ${dbName} closed.\n`);
}
