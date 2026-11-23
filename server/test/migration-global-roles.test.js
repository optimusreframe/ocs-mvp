import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from 'pg';
import { assertOcsTestDatabaseUrl, localAdminDatabaseUrl } from '../db/local-config.js';
import { historicalGlobalRoleRecipe, prepareHistoricalGlobalRole } from '../db/migration-global-roles.js';
import { migrationSqlBody, applyMigrationAtomically, applyMigrationsFromDirectory } from '../db/migration-runner.js';

const client = new Client({ connectionString: assertOcsTestDatabaseUrl(localAdminDatabaseUrl(), 'ocs_admin').href });
await client.connect();
after(() => client.end());
const names = ['405_template_source_bindings.sql', '409_template_source_creation_fences.sql', '463_agency_logo_private_intake.sql', '466_public_agency_logo_projection.sql'];
const sources = await Promise.all(names.map(name => readFile(new URL(`../db/migrations/${name}`, import.meta.url), 'utf8')));
const recipes = sources.map((source, i) => historicalGlobalRoleRecipe(names[i], source, migrationSqlBody(source)));
async function transaction(run) {
  await client.query('BEGIN');
  try { await run(); } finally { await client.query('ROLLBACK'); }
}
const rejected = code => error => error.code === code && !error.message.includes('SCRAM');

test('historical role recipes require exact immutable source before any transaction or DDL', async () => {
  for (let i = 0; i < names.length; i++) {
    const calls = [];
    await assert.rejects(applyMigrationAtomically({ query: async sql => calls.push(sql) }, names[i], sources[i] + '\n'), rejected('OCS_MIGRATION_ROLE_SOURCE_DRIFT'));
    assert.deepEqual(calls, []);
  }
  assert.equal(historicalGlobalRoleRecipe('synthetic_other.sql', 'SELECT 1;', 'SELECT 1;'), null);
  await assert.rejects(prepareHistoricalGlobalRole({ query: () => assert.fail('unissued descriptor must not query') }, { role: 'untrusted' }), rejected('OCS_MIGRATION_ROLE_SOURCE_DRIFT'));
});

test('source pin is checked for unapplied files before ledger creation', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ocs-role-source-pin-'));
  const calls = [];
  try {
    await writeFile(path.join(directory, names[0]), sources[0] + '\n');
    await assert.rejects(applyMigrationsFromDirectory({ query: async sql => { calls.push(sql); return { rows: [{ tableExists: false, checksumColumnExists: false }] }; } }, directory), rejected('OCS_MIGRATION_ROLE_SOURCE_DRIFT'));
    assert.equal(calls.length, 1);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('attested historical roles are reused with exact attributes and cluster-wide catalog locks', async () => {
  await transaction(async () => {
    for (const recipe of recipes) await prepareHistoricalGlobalRole(client, recipe);
    const locks = (await client.query("SELECT relation::regclass::text AS relation,database FROM pg_locks WHERE pid=pg_backend_pid() AND mode='ShareRowExclusiveLock' ORDER BY relation::regclass::text")).rows;
    assert.deepEqual(locks, ['pg_auth_members', 'pg_authid', 'pg_db_role_setting'].map(relation => ({ relation, database: 0 })));
  });
});

test('unmarked compatible roles are not adopted or marked', async () => {
  for (const recipe of recipes) await transaction(async () => {
    await client.query(`COMMENT ON ROLE ${recipe.role} IS NULL`);
    await assert.rejects(prepareHistoricalGlobalRole(client, recipe), rejected('OCS_MIGRATION_ROLE_UNATTESTED'));
    assert.equal((await client.query("SELECT shobj_description(oid,'pg_authid') AS marker FROM pg_roles WHERE rolname=$1", [recipe.role])).rows[0].marker, null);
  });
});

test('hostile role attributes reject without repair or password disclosure', async () => {
  for (const option of ['LOGIN', 'SUPERUSER', 'INHERIT', 'CREATEDB', 'CREATEROLE', 'REPLICATION', 'NOBYPASSRLS', 'CONNECTION LIMIT 2', "PASSWORD 'synthetic-role-probe'", "VALID UNTIL '2099-01-01'"]) {
    await transaction(async () => {
      await client.query(`ALTER ROLE ${recipes[0].role} ${option}`);
      await assert.rejects(prepareHistoricalGlobalRole(client, recipes[0]), rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'));
    });
  }
});

test('incoming and outgoing memberships and per-database settings reject', async () => {
  for (const sql of [
    `GRANT ${recipes[0].role} TO ocs_app`,
    `GRANT ocs_app TO ${recipes[0].role}`,
    `ALTER ROLE ${recipes[0].role} SET statement_timeout='1s'`,
    `ALTER ROLE ${recipes[0].role} IN DATABASE "${new URL(localAdminDatabaseUrl()).pathname.slice(1)}" SET statement_timeout='1s'`,
  ]) await transaction(async () => {
    await client.query(sql);
    await assert.rejects(prepareHistoricalGlobalRole(client, recipes[0]), rejected('OCS_MIGRATION_ROLE_INCOMPATIBLE'));
  });
});

test('reused-role migration failure rolls back ledger and DDL while preserving role identity', async () => {
  const before = (await client.query("SELECT oid,shobj_description(oid,'pg_authid') AS marker FROM pg_roles WHERE rolname=$1", [recipes[0].role])).rows[0];
  const ledger = (await client.query('SELECT name,checksum FROM schema_migrations ORDER BY name')).rows;
  await assert.rejects(applyMigrationAtomically(client, names[0], sources[0]), error => error.code === '42701');
  assert.deepEqual((await client.query('SELECT name,checksum FROM schema_migrations ORDER BY name')).rows, ledger);
  assert.deepEqual((await client.query("SELECT oid,shobj_description(oid,'pg_authid') AS marker FROM pg_roles WHERE rolname=$1", [recipes[0].role])).rows[0], before);
});
