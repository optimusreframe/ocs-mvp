import test from 'node:test';
import { createHash } from 'node:crypto';
import { reviewMigrationInventory } from './reviewed-migration-inventory.js';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { applyMigrationAtomically, applyMigrationsFromDirectory, migrationSqlBody } from '../db/migration-runner.js';
import { migrationChecksum } from '../db/migration-checksum.js';

const migrationDirectory = fileURLToPath(new URL('../db/migrations/', import.meta.url));

test('migration inventory preserves reviewed unused versions and shared prefixes with pinned history',async()=>{
  const files=(await readdir(migrationDirectory)).filter(name=>name.endsWith('.sql')).sort();
  const entries=await Promise.all(files.map(async name=>({name,sha256:createHash('sha256').update(await readFile(path.join(migrationDirectory,name))).digest('hex')})));
  const review=reviewMigrationInventory(entries);assert.equal(review.files,files.length);
});

test('migration SQL preserves bodies with and without file-level transaction wrappers', () => {
  assert.equal(migrationSqlBody('BEGIN;\nALTER TABLE clients ADD COLUMN example text;\nCOMMIT;'), '\nALTER TABLE clients ADD COLUMN example text;\n');
  assert.equal(migrationSqlBody('ALTER TABLE documents ADD COLUMN example text;'), 'ALTER TABLE documents ADD COLUMN example text;');
  assert.equal(migrationSqlBody('BEGIN;\nDO $$ BEGIN PERFORM 1; END $$;\nCOMMIT;'), '\nDO $$ BEGIN PERFORM 1; END $$;\n');
});

test('migration wrapper must be balanced before the migrator opens its transaction', async () => {
  assert.throws(() => migrationSqlBody('BEGIN; ALTER TABLE clients ADD COLUMN example text;'), /both BEGIN and COMMIT/);
  assert.throws(() => migrationSqlBody('COMMIT;'), /both BEGIN and COMMIT/);
  assert.throws(() => migrationSqlBody('BEGIN; COMMIT;'), /cannot be empty/);
  const calls = [];
  await assert.rejects(() => applyMigrationAtomically({ query: async (sql) => calls.push(sql) }, '080_bad.sql', 'BEGIN; ALTER TABLE clients ADD COLUMN example text;'));
  assert.deepEqual(calls, []);
});

test('every checked-in migration has a valid wrapper shape for the atomic runner', async () => {
  const files = (await readdir(migrationDirectory)).filter((name) => name.endsWith('.sql')).sort();
  assert.ok(files.length > 0, 'migration corpus should not be empty');

  for (const name of files) {
    const sql = await readFile(path.join(migrationDirectory, name), 'utf8');
    let body;
    assert.doesNotThrow(() => { body = migrationSqlBody(sql); }, `${name} should be accepted by the atomic runner`);
    assert.doesNotMatch(body, /^\s*(?:BEGIN|COMMIT|ROLLBACK)\s*;/im, `${name} must not manage a nested transaction`);
  }
});

test('schema changes and the migration marker commit in one transaction', async () => {
  const calls = [];
  const client = { query: async (sql, values) => { calls.push({ sql, values }); return { rows: [] }; } };
  await applyMigrationAtomically(client, '080_example.sql', 'BEGIN;\nALTER TABLE clients ADD COLUMN example text;\nCOMMIT;');
  assert.deepEqual(calls, [
    { sql: 'BEGIN', values: undefined },
    { sql: '\nALTER TABLE clients ADD COLUMN example text;\n', values: undefined },
    { sql: 'INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', values: ['080_example.sql', migrationChecksum('BEGIN;\nALTER TABLE clients ADD COLUMN example text;\nCOMMIT;')] },
    { sql: 'COMMIT', values: undefined },
  ]);
});

test('migration failure rolls back schema changes and marker together', async () => {
  const calls = [];
  const failure = new Error('synthetic migration failure');
  const client = { query: async (sql) => { calls.push(sql); if (sql.startsWith('ALTER')) throw failure; return { rows: [] }; } };
  await assert.rejects(() => applyMigrationAtomically(client, '080_example.sql', 'ALTER TABLE clients ADD COLUMN example text;'), failure);
  assert.deepEqual(calls, ['BEGIN', 'ALTER TABLE clients ADD COLUMN example text;', 'ROLLBACK']);
});

test('migrator upgrades a legacy ledger and backfills its existing migration checksum', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ocs-legacy-migration-ledger-'));
  const name = '001_legacy.sql';
  const sql = 'CREATE TABLE synthetic_legacy_probe (id integer PRIMARY KEY);';
  const calls = [];
  const client = {
    async query(query, values) {
      calls.push({ query, values });
      if (query.includes("to_regclass('public.schema_migrations')")) return { rows: [{ tableExists: true, checksumColumnExists: false }] };
      if (query.startsWith('SELECT name, checksum FROM schema_migrations')) return { rows: [{ name, checksum: null }] };
      if (query.startsWith('SELECT name, NULL::text AS checksum FROM schema_migrations')) return { rows: [{ name, checksum: null }] };
      return { rows: [] };
    },
  };
  try {
    await writeFile(path.join(directory, name), sql, 'utf8');
    const summary = await applyMigrationsFromDirectory(client, directory);
    assert.deepEqual(summary, { appliedCount: 0, backfilledCount: 1, migrationCount: 1 });
    assert.ok(calls.some(({ query }) => query.includes('ADD COLUMN IF NOT EXISTS checksum')));
    assert.ok(calls.some(({ query, values }) => query.startsWith('UPDATE schema_migrations SET checksum') && values[0] === name && values[1] === migrationChecksum(sql)));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('migrator rejects drift before applying a migration already marked with a different checksum', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ocs-drifted-migration-ledger-'));
  const name = '001_drifted.sql';
  const sql = 'CREATE TABLE synthetic_drift_probe (id integer PRIMARY KEY);';
  const calls = [];
  const client = {
    async query(query) {
      calls.push(query);
      if (query.includes("to_regclass('public.schema_migrations')")) return { rows: [{ tableExists: true, checksumColumnExists: true }] };
      if (query.startsWith('SELECT name, checksum FROM schema_migrations')) return { rows: [{ name, checksum: '0'.repeat(64) }] };
      return { rows: [] };
    },
  };
  try {
    await writeFile(path.join(directory, name), sql, 'utf8');
    await assert.rejects(applyMigrationsFromDirectory(client, directory), (error) => {
      assert.equal(error.code, 'OCS_MIGRATION_DRIFT');
      assert.match(error.message, /content changed after application/);
      return true;
    });
    assert.equal(calls.includes('BEGIN'), false);
    assert.equal(calls.some((query) => query.startsWith('CREATE TABLE IF NOT EXISTS schema_migrations')), false, 'drift must fail before ledger DDL');
    assert.equal(calls.some((query) => query.startsWith('ALTER TABLE schema_migrations')), false, 'drift must not add or change ledger columns');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('migrator rejects a missing applied migration instead of silently accepting a non-parity schema', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ocs-missing-applied-migration-'));
  const calls = [];
  const client = {
    async query(query) {
      calls.push(query);
      if (query.includes("to_regclass('public.schema_migrations')")) return { rows: [{ tableExists: true, checksumColumnExists: true }] };
      if (query.startsWith('SELECT name, checksum FROM schema_migrations')) return { rows: [{ name: '001_removed.sql', checksum: 'a'.repeat(64) }] };
      return { rows: [] };
    },
  };
  try {
    await writeFile(path.join(directory, '002_next.sql'), 'CREATE TABLE synthetic_next_probe (id integer PRIMARY KEY);', 'utf8');
    await assert.rejects(applyMigrationsFromDirectory(client, directory), /Restore the applied migration file and add a new forward migration; schema rollback is not supported/);
    assert.equal(calls.some((query) => query === 'BEGIN'), false, 'the migrator must stop before applying any forward changes');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('migrator preflights every recorded checksum before applying a newly added earlier migration', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ocs-migration-preflight-order-'));
  const calls = [];
  const client = {
    async query(query) {
      calls.push(query);
      if (query.includes("to_regclass('public.schema_migrations')")) return { rows: [{ tableExists: true, checksumColumnExists: true }] };
      if (query.startsWith('SELECT name, checksum FROM schema_migrations')) return { rows: [{ name: '002_existing.sql', checksum: '0'.repeat(64) }] };
      return { rows: [] };
    },
  };
  try {
    await writeFile(path.join(directory, '001_new.sql'), 'CREATE TABLE synthetic_new_probe (id integer PRIMARY KEY);', 'utf8');
    await writeFile(path.join(directory, '002_existing.sql'), 'CREATE TABLE synthetic_existing_probe (id integer PRIMARY KEY);', 'utf8');
    await assert.rejects(applyMigrationsFromDirectory(client, directory), /content changed after application/);
    assert.equal(calls.some((query) => query === 'BEGIN'), false, 'checksum drift must be caught before applying the earlier new file');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
