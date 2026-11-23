import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { readFile, readdir } from 'node:fs/promises';
import { localQaAdminDatabaseUrl, localQaDatabaseName } from './local-config.js';
import { inspectQaMigrationLedger } from './qa-migration-inspection.js';
import { runLocalOperationSafely } from '../safe-operational-error.js';

const { Client } = pg;
const migrationDirectory = fileURLToPath(new URL('./migrations/', import.meta.url));

async function runInspection() {
  const databaseName = localQaDatabaseName();
  const databaseUrl = localQaAdminDatabaseUrl();
  const client = new Client({ connectionString: databaseUrl, application_name: 'ocs-qa-migration-inspection' });
  let report;
  try {
    await client.connect();
    await client.query('BEGIN READ ONLY');
    try {
      await client.query("SET LOCAL statement_timeout='5s'");
      const ledgerState = (await client.query(`SELECT to_regclass('public.schema_migrations') IS NOT NULL AS "tableExists",
        EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='schema_migrations' AND column_name='checksum') AS "checksumColumnExists"`)).rows[0];
      const ledgerExists = ledgerState?.tableExists === true;
      const checksumColumnExists = ledgerState?.checksumColumnExists === true;
      const appliedRows = ledgerExists
        ? (await client.query(checksumColumnExists
          ? 'SELECT name, checksum FROM schema_migrations ORDER BY name'
          : 'SELECT name, NULL::text AS checksum FROM schema_migrations ORDER BY name')).rows
        : [];
      const names = (await readdir(migrationDirectory)).filter((name) => name.endsWith('.sql')).sort();
      const migrationFiles = await Promise.all(names.map(async (name) => ({
        name,
        sql: await readFile(path.join(migrationDirectory, name), 'utf8'),
      })));
      report = inspectQaMigrationLedger({ databaseName, ledgerExists, checksumColumnExists, appliedRows, migrationFiles });
    } finally {
      await client.query('ROLLBACK').catch(() => {});
    }
  } finally {
    await client.end().catch(() => {});
  }
  process.stdout.write(`${JSON.stringify(report)}\n`);
  if (report.status === 'drift' || report.status === 'source_missing') process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await runLocalOperationSafely('QA migration inspection', runInspection);
}
