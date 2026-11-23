import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { migrationChecksum } from './migration-checksum.js';
import { localMigrationDirectory, migrationSetDifference } from './schema-check.js';

function unavailable() {
  throw new Error('Production database schema readiness failed; apply the reviewed migrations before starting OCS.');
}

/** Read-only schema gate usable by the least-privileged application connection. */
export async function assertProductionDatabaseSchemaCurrent({ database, migrationDirectory = localMigrationDirectory() } = {}) {
  if (!database || typeof database.query !== 'function' || typeof migrationDirectory !== 'string' || !migrationDirectory) unavailable();
  let expected;
  let applied;
  try {
    const names = (await readdir(migrationDirectory)).filter((name) => name.endsWith('.sql')).sort();
    expected = await Promise.all(names.map(async (name) => ({ name, checksum: migrationChecksum(await readFile(path.join(migrationDirectory, name), 'utf8')) })));
    const result = await database.query('SELECT name, checksum FROM schema_migrations ORDER BY name');
    if (!Array.isArray(result.rows) || result.rows.some((row) => typeof row.name !== 'string' || !row.name.endsWith('.sql') || typeof row.checksum !== 'string')) unavailable();
    applied = result.rows;
  } catch {
    unavailable();
  }
  const { missing, unexpected } = migrationSetDifference(applied.map((row) => row.name), expected.map((row) => row.name));
  const appliedByName = new Map(applied.map((row) => [row.name, row.checksum]));
  if (missing.length || unexpected.length || expected.some(({ name, checksum }) => appliedByName.get(name) !== checksum)) unavailable();
  return Object.freeze({ status: 'current', migrationCount: expected.length });
}
