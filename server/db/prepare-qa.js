import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import path from 'node:path';
import { runLocalOperationSafely } from '../safe-operational-error.js';
import {
  assertLoopbackDatabaseUrl,
  assertOcsLocalDatabaseUrl,
  localAdminDatabaseUrl,
  localQaDatabaseName,
  localQaAdminDatabaseUrl,
  localQaAppDatabaseUrl,
} from './local-config.js';

const { Client } = pg;
function writeOutput(value) {
  process.stdout.write(value);
}

const defaultRunChild = async (script, { cwd, env }) => {
  const child = spawn(process.execPath, [script], { cwd, env, stdio: 'inherit' });
  const exitCode = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve(signal ? 1 : code ?? 1));
  });
  if (exitCode !== 0) throw new Error(`Local QA child process failed with exit code ${exitCode}.`);
};

export async function prepareLocalQa({ env: environment = process.env, ClientClass = Client, runChild = defaultRunChild, write = writeOutput } = {}) {
  const qaDatabaseName = localQaDatabaseName(environment);
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const maintenanceUrl = new URL(assertOcsLocalDatabaseUrl(localAdminDatabaseUrl(), 'ocs_admin'));
  maintenanceUrl.pathname = '/postgres';
  const qaAdminUrl = new URL(assertLoopbackDatabaseUrl(localQaAdminDatabaseUrl({ env: environment })));
  const qaAppUrl = new URL(assertLoopbackDatabaseUrl(localQaAppDatabaseUrl({ env: environment })));

  if (qaAdminUrl.pathname !== `/${qaDatabaseName}` || qaAppUrl.pathname !== `/${qaDatabaseName}`) {
    throw new Error('QA database target must match the explicitly selected local QA database.');
  }

  const admin = new ClientClass({ connectionString: maintenanceUrl.href, application_name: 'ocs-local-qa-prepare' });
  try {
    await admin.connect();
    const existing = await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [qaDatabaseName]);
    if (!existing.rowCount) {
      await admin.query(`CREATE DATABASE "${qaDatabaseName}"`);
      write(`Created isolated local QA database ${qaDatabaseName}.\n`);
    } else {
      throw new Error('Refusing to prepare an existing local QA database; choose a fresh isolated target. This command never migrates or seeds an existing database.');
    }
  } finally {
    await admin.end().catch(() => {});
  }

  const childEnv = {
    ...environment,
    ADMIN_DATABASE_URL: qaAdminUrl.href,
    DATABASE_URL: qaAppUrl.href,
    OCS_LOCAL_QA: '1',
  };

  for (const [label, script] of [
    ['migrations', new URL('./migrate.js', import.meta.url)],
    ['synthetic fixtures', new URL('./seed.js', import.meta.url)],
  ]) {
    try {
      await runChild(fileURLToPath(script), { cwd: root, env: childEnv });
    } catch {
      throw new Error(`Local QA ${label} failed.`);
    }
  }

  write('QA runtime ready at loopback only; fixtures are synthetic and external services are disabled.\n');
  return Object.freeze({ databaseName: qaDatabaseName, externalConnections: false });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await runLocalOperationSafely('QA preparation', prepareLocalQa);
}
