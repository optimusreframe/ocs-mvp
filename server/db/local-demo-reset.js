import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import { assertOcsLocalDatabasePair, localAdminDatabaseUrl, localAppDatabaseUrl, localQaDatabaseUrl } from './local-config.js';
import { runLocalOperationSafely } from '../safe-operational-error.js';

const { Client } = pg;
export const LOCAL_DEMO_DATABASE = 'ocs_qa_demo';
export const LOCAL_DEMO_DATABASE_MARKER = 'ocs-local-synthetic-demo-fixtures-v1';
export const LOCAL_DEMO_RESET_CONFIRMATION = '--confirm-reset-ocs-qa-demo';

export function localDemoResetContext({ env = process.env, args = process.argv.slice(2) } = {}) {
  if (env.OCS_RUNTIME !== 'local-development') throw new Error('Demo database reset requires OCS_RUNTIME=local-development.');
  if (env.OCS_LOCAL_QA !== '1' || env.OCS_LOCAL_QA_DATABASE !== LOCAL_DEMO_DATABASE) {
    throw new Error(`Demo database reset requires OCS_LOCAL_QA=1 and OCS_LOCAL_QA_DATABASE=${LOCAL_DEMO_DATABASE}.`);
  }
  if (!Array.isArray(args) || !args.includes(LOCAL_DEMO_RESET_CONFIRMATION)) {
    throw new Error(`Pass ${LOCAL_DEMO_RESET_CONFIRMATION} to confirm the local fixture reset.`);
  }
  const targetEnv = { ...env, OCS_LOCAL_QA_DATABASE: LOCAL_DEMO_DATABASE };
  const adminUrl = localQaDatabaseUrl(env.ADMIN_DATABASE_URL ?? localAdminDatabaseUrl(), 'ocs_admin', { env: targetEnv });
  const appUrl = localQaDatabaseUrl(env.DATABASE_URL ?? localAppDatabaseUrl(), 'ocs_app', { env: targetEnv });
  const pair = assertOcsLocalDatabasePair({ adminDatabaseUrl: adminUrl, appDatabaseUrl: appUrl, allowQa: true, qaDatabaseName: LOCAL_DEMO_DATABASE });
  const maintenanceUrl = new URL(pair.adminUrl);
  maintenanceUrl.pathname = '/postgres';
  return Object.freeze({ databaseName: LOCAL_DEMO_DATABASE, adminUrl: pair.adminUrl, appUrl: pair.appUrl, maintenanceUrl });
}

async function runChild(script, { cwd, env }) {
  const child = spawn(process.execPath, [script], { cwd, env, stdio: 'inherit' });
  const exitCode = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve(signal ? 1 : code ?? 1));
  });
  if (exitCode !== 0) throw new Error(`Local demo ${path.basename(script)} failed with exit code ${exitCode}.`);
}

export async function resetLocalDemoDatabase({ env = process.env, args = process.argv.slice(2), ClientClass = Client, run = runChild } = {}) {
  const context = localDemoResetContext({ env, args });
  const maintenance = new ClientClass({ connectionString: context.maintenanceUrl.href, application_name: 'ocs-local-demo-reset' });
  let exists = false;
  try {
    await maintenance.connect();
    const catalog = await maintenance.query(
      "SELECT shobj_description(oid, 'pg_database') AS marker FROM pg_database WHERE datname=$1",
      [context.databaseName],
    );
    exists = catalog.rowCount > 0;
    if (exists) {
      if (catalog.rows[0]?.marker !== LOCAL_DEMO_DATABASE_MARKER) {
        throw new Error('Refusing to reset an unmarked database; only the OCS local demo fixture database can be reset.');
      }
      const sessions = await maintenance.query('SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname=$1', [context.databaseName]);
      if (sessions.rows[0]?.count !== 0) throw new Error('Stop the isolated demo API and all demo DB sessions before resetting its fixtures.');
      await maintenance.query(`DROP DATABASE "${context.databaseName}"`);
    }
    await maintenance.query(`CREATE DATABASE "${context.databaseName}"`);
    await maintenance.query(`COMMENT ON DATABASE "${context.databaseName}" IS '${LOCAL_DEMO_DATABASE_MARKER}'`);
  } finally {
    await maintenance.end().catch(() => {});
  }

  const root = fileURLToPath(new URL('../../', import.meta.url));
  const childEnv = {
    ...env,
    OCS_RUNTIME: 'local-development',
    OCS_LOCAL_QA: '1',
    OCS_LOCAL_QA_DATABASE: context.databaseName,
    ADMIN_DATABASE_URL: context.adminUrl.href,
    DATABASE_URL: context.appUrl.href,
  };
  await run(fileURLToPath(new URL('./migrate.js', import.meta.url)), { cwd: root, env: childEnv });
  await run(fileURLToPath(new URL('./seed.js', import.meta.url)), { cwd: root, env: childEnv });
  process.stdout.write(`Synthetic OCS demo fixtures are ready in ${context.databaseName}. The shared ocs_local database was not touched.\n`);
  return Object.freeze({ databaseName: context.databaseName, createdFresh: !exists, externalConnections: false });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await runLocalOperationSafely('Local demo fixture reset', resetLocalDemoDatabase);
}
