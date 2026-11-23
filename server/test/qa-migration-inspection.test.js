import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectQaMigrationLedger } from '../db/qa-migration-inspection.js';
import { migrationChecksum } from '../db/migration-checksum.js';

const migrationFiles = [
  { name: '001_core.sql', sql: 'CREATE TABLE synthetic_core (id uuid PRIMARY KEY);' },
  { name: '002_next.sql', sql: 'ALTER TABLE synthetic_core ADD COLUMN demo text;' },
];

test('QA migration inspector reports drift by migration name and abbreviated fingerprints only', () => {
  const report = inspectQaMigrationLedger({
    databaseName: 'ocs_qa', ledgerExists: true, checksumColumnExists: true,
    appliedRows: [
      { name: '001_core.sql', checksum: '0'.repeat(64) },
      { name: '002_next.sql', checksum: migrationChecksum(migrationFiles[1].sql) },
    ],
    migrationFiles,
  });
  assert.equal(report.status, 'drift');
  assert.deepEqual(report.counts, { applied: 2, source: 2, pending: 0, issues: 1 });
  assert.deepEqual(report.issues, [{
    name: '001_core.sql', status: 'drift', recordedChecksumPrefix: '000000000000',
    worktreeChecksumPrefix: migrationChecksum(migrationFiles[0].sql).slice(0, 12),
  }]);
  assert.equal(JSON.stringify(report).includes(migrationFiles[0].sql), false);
  assert.equal(JSON.stringify(report).includes('0'.repeat(64)), false);
  assert.equal(report.readOnly, true);
});

test('QA migration inspector separates absent ledger, pending sources, and legacy unknown checksums', () => {
  const empty = inspectQaMigrationLedger({ databaseName: 'ocs_qa_fullstack', ledgerExists: false, checksumColumnExists: false, migrationFiles });
  assert.equal(empty.status, 'empty');
  assert.deepEqual(empty.pending, ['001_core.sql', '002_next.sql']);
  const legacy = inspectQaMigrationLedger({
    databaseName: 'ocs_qa_fullstack', ledgerExists: true, checksumColumnExists: false,
    appliedRows: [{ name: '001_core.sql', checksum: null }], migrationFiles,
  });
  assert.equal(legacy.status, 'legacy_unverified');
  assert.deepEqual(legacy.pending, ['002_next.sql']);
  assert.equal(legacy.issues[0].status, 'checksum_unverified');
  assert.equal(legacy.issues[0].recordedChecksumPrefix, null);
});

test('QA migration inspector detects missing applied sources and refuses malformed inventories', () => {
  const report = inspectQaMigrationLedger({
    databaseName: 'ocs_qa_fullstack', ledgerExists: true, checksumColumnExists: true,
    appliedRows: [{ name: '003_removed.sql', checksum: 'a'.repeat(64) }], migrationFiles,
  });
  assert.equal(report.status, 'source_missing');
  assert.deepEqual(report.issues.map(({ name, status }) => ({ name, status })), [{ name: '003_removed.sql', status: 'source_missing' }]);
  assert.throws(() => inspectQaMigrationLedger({ databaseName: 'production', ledgerExists: false, checksumColumnExists: false }), /input is invalid/);
  assert.throws(() => inspectQaMigrationLedger({ databaseName: 'ocs_qa', ledgerExists: false, checksumColumnExists: false, appliedRows: [{ name: '001_core.sql', checksum: null }] }), /cannot contain applied rows/);
  assert.throws(() => inspectQaMigrationLedger({ databaseName: 'ocs_qa', ledgerExists: true, checksumColumnExists: true, appliedRows: [{ name: '../secrets.sql', checksum: null }] }), /ledger rows are invalid/);
});

test('QA migration CLI uses a bounded read-only transaction and emits no SQL or customer data', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../db/inspect-qa-migrations.js', import.meta.url), 'utf8');
  assert.match(source, /BEGIN READ ONLY/);
  assert.match(source, /ROLLBACK/);
  assert.match(source, /statement_timeout='5s'/);
  assert.match(source, /localQaAdminDatabaseUrl/);
  assert.match(source, /JSON\.stringify\(report\)/);
  assert.doesNotMatch(source, /INSERT INTO|UPDATE\s+schema_migrations|DELETE FROM|ALTER TABLE|CREATE TABLE/);
});
