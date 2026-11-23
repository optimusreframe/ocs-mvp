import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { assertOcsLocalDatabasePair, assertOcsTestDatabaseUrl } from './local-config.js';
import { migrationChecksum } from './migration-checksum.js';

const { Client } = pg;

export function migrationSetDifference(appliedNames, expectedNames) {
  const applied = new Set(appliedNames);
  const expected = new Set(expectedNames);
  return {
    missing: [...expected].filter((name) => !applied.has(name)).sort(),
    unexpected: [...applied].filter((name) => !expected.has(name)).sort(),
  };
}

export function sameDatabaseTarget(adminUrl, appUrl) {
  const effectivePort = (url) => url.port || '5432';
  return adminUrl.hostname === appUrl.hostname
    && effectivePort(adminUrl) === effectivePort(appUrl)
    && adminUrl.pathname === appUrl.pathname;
}

export async function assertDatabaseMigrationsCurrent({ adminDatabaseUrl, appDatabaseUrl, migrationDirectory }) {
  const { adminUrl, appUrl } = assertOcsLocalDatabasePair({ adminDatabaseUrl, appDatabaseUrl, allowQa: true });
  await assertMigrationSetCurrent({ adminUrl, appUrl, migrationDirectory });
}

export async function assertIsolatedTestDatabaseMigrationsCurrent({ adminDatabaseUrl, appDatabaseUrl, migrationDirectory }) {
  const adminUrl = assertOcsTestDatabaseUrl(adminDatabaseUrl, 'ocs_admin');
  const appUrl = assertOcsTestDatabaseUrl(appDatabaseUrl, 'ocs_app');
  if (!sameDatabaseTarget(adminUrl, appUrl)) {
    throw new Error('OCS test admin and app URLs must target the same isolated database.');
  }
  await assertMigrationSetCurrent({ adminUrl, appUrl, migrationDirectory });
}

async function assertMigrationSetCurrent({ adminUrl, appUrl, migrationDirectory }) {
  const expectedNames = (await readdir(migrationDirectory))
    .filter((name) => name.endsWith('.sql'))
    .sort();
  const expected = await Promise.all(expectedNames.map(async (name) => ({
    name,
    checksum: migrationChecksum(await readFile(path.join(migrationDirectory, name), 'utf8')),
  })));
  const client = new Client({ connectionString: adminUrl.href, application_name: 'ocs-local-schema-check' });
  let applied;
  try {
    await client.connect();
    applied = (await client.query('SELECT name, checksum FROM schema_migrations ORDER BY name')).rows;
  } catch (error) {
    const reason = error.code === '42P01'
      ? 'schema_migrations is missing; apply the local migrations before starting the API.'
      : `schema version could not be verified (${error.code || 'database error'}).`;
    throw new Error(`OCS local API startup refused: ${reason}`);
  } finally {
    await client.end().catch(() => {});
  }

  const { missing, unexpected } = migrationSetDifference(applied.map((row) => row.name), expectedNames);
  const appliedByName = new Map(applied.map((row) => [row.name, row.checksum]));
  const changed = expected.filter(({ name, checksum }) => appliedByName.get(name) !== checksum).map(({ name }) => name);
  if (missing.length || unexpected.length || changed.length) {
    const details = [
      missing.length ? `pending: ${missing.join(', ')}` : '',
      unexpected.length ? `unknown: ${unexpected.join(', ')}` : '',
      changed.length ? `content changed: ${changed.join(', ')}` : '',
    ].filter(Boolean).join('; ');
    throw new Error(`OCS local API startup refused: database schema does not match this checkout (${details}). Review the target, then run npm run db:migrate.`);
  }
}

export function localMigrationDirectory() {
  return fileURLToPath(new URL('./migrations/', import.meta.url));
}
