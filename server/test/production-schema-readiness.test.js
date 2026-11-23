import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { migrationChecksum } from '../db/migration-checksum.js';
import { assertProductionDatabaseSchemaCurrent } from '../db/production-schema-readiness.js';

const migrationDirectory = fileURLToPath(new URL('../db/migrations/', import.meta.url));

test('production schema readiness uses the app connection read-only and requires exact migration parity', async () => {
  const expected = (await readdir(migrationDirectory)).filter((name) => name.endsWith('.sql')).sort();
  const rows = await Promise.all(expected.map(async (name) => ({ name, checksum: migrationChecksum(await readFile(path.join(migrationDirectory, name), 'utf8')) })));
  let query;
  const result = await assertProductionDatabaseSchemaCurrent({
    migrationDirectory,
    database: { async query(sql) { query = sql; return { rows }; } },
  });
  assert.deepEqual(result, { status: 'current', migrationCount: expected.length });
  assert.equal(query, 'SELECT name, checksum FROM schema_migrations ORDER BY name');
  await assert.rejects(assertProductionDatabaseSchemaCurrent({
    migrationDirectory,
    database: { async query() { return { rows: rows.slice(0, -1) }; } },
  }), /schema readiness failed/);
  await assert.rejects(assertProductionDatabaseSchemaCurrent({
    migrationDirectory,
    database: { async query() { throw new Error('remote credentials must not be echoed'); } },
  }), (error) => {
    assert.match(error.message, /schema readiness failed/);
    assert.doesNotMatch(error.message, /remote credentials/);
    return true;
  });
});

test('production schema readiness rejects changed migration content under an unchanged filename', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ocs-migration-integrity-'));
  const name = '001_example.sql';
  const changedSql = 'CREATE TABLE changed_after_apply (id uuid PRIMARY KEY);';
  const originalChecksum = createHash('sha256').update('CREATE TABLE original (id uuid PRIMARY KEY);').digest('hex');
  try {
    await writeFile(path.join(directory, name), changedSql, 'utf8');
    await assert.rejects(assertProductionDatabaseSchemaCurrent({
      migrationDirectory: directory,
      database: { async query() { return { rows: [{ name, checksum: originalChecksum }] }; } },
    }), /schema readiness failed/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
