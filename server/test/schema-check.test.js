import assert from 'node:assert/strict';
import test from 'node:test';
import { assertDatabaseMigrationsCurrent, assertIsolatedTestDatabaseMigrationsCurrent, localMigrationDirectory, migrationSetDifference, sameDatabaseTarget } from '../db/schema-check.js';

test('schema gate accepts exactly the migrations in this checkout', () => {
  assert.deepEqual(migrationSetDifference(['001.sql', '002.sql'], ['001.sql', '002.sql']), { missing: [], unexpected: [] });
});

test('schema gate reports pending migrations and unknown database migrations separately', () => {
  assert.deepEqual(migrationSetDifference(['001.sql', 'legacy.sql'], ['001.sql', '002.sql']), {
    missing: ['002.sql'],
    unexpected: ['legacy.sql'],
  });
});

test('schema gate rejects migration drift regardless of database ordering', () => {
  assert.deepEqual(migrationSetDifference(['003.sql', '001.sql'], ['002.sql', '001.sql']), {
    missing: ['002.sql'],
    unexpected: ['003.sql'],
  });
});

test('schema gate compares normalized local database targets, including PostgreSQL default port', () => {
  assert.equal(sameDatabaseTarget(new URL('postgres://admin@127.0.0.1/ocs'), new URL('postgres://app@127.0.0.1:5432/ocs')), true);
  assert.equal(sameDatabaseTarget(new URL('postgres://admin@127.0.0.1/ocs'), new URL('postgres://app@127.0.0.1/ocs_qa')), false);
  assert.equal(sameDatabaseTarget(new URL('postgres://admin@127.0.0.1/ocs'), new URL('postgres://app@127.0.0.1:55432/ocs')), false);
});

test('schema gate verifies a fully migrated loopback database when API test fixtures provide one', { skip: !process.env.ADMIN_DATABASE_URL || !process.env.DATABASE_URL }, async () => {
  await assertIsolatedTestDatabaseMigrationsCurrent({
    adminDatabaseUrl: process.env.ADMIN_DATABASE_URL,
    appDatabaseUrl: process.env.DATABASE_URL,
    migrationDirectory: localMigrationDirectory(),
  });
});

test('test-only schema gate rejects project and unrelated databases before reading migration files', async () => {
  await assert.rejects(assertIsolatedTestDatabaseMigrationsCurrent({
    adminDatabaseUrl: 'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local',
    appDatabaseUrl: 'postgres://ocs_app:synthetic@127.0.0.1:55432/ocs_local',
    migrationDirectory: '/path/that/must/not/be/read',
  }), /isolated ocs_test_\*/);
});

test('schema gate rejects remote database targets before reading migration files or connecting', async () => {
  await assert.rejects(assertDatabaseMigrationsCurrent({
    adminDatabaseUrl: 'postgres://admin@203.0.113.10/ocs',
    appDatabaseUrl: 'postgres://app@203.0.113.10/ocs',
    migrationDirectory: '/path/that/must/not/be/read',
  }), /only to loopback hosts/);
});

test('schema gate rejects unrelated loopback databases before reading migration files or connecting', async () => {
  await assert.rejects(assertDatabaseMigrationsCurrent({
    adminDatabaseUrl: 'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_unrelated',
    appDatabaseUrl: 'postgres://ocs_app:synthetic@127.0.0.1:55432/ocs_unrelated',
    migrationDirectory: '/path/that/must/not/be/read',
  }), /OCS accepts only its loopback/);
});
