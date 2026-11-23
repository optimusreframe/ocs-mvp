import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { assertOcsLocalAdminMigrationDatabaseUrl, localAdminDatabaseUrl } from './local-config.js';
import { applyMigrationsFromDirectory } from './migration-runner.js';
import { runLocalOperationSafely } from '../safe-operational-error.js';

const { Client } = pg;
async function runLocalMigrations() {
  const migrationDir = fileURLToPath(new URL('./migrations/', import.meta.url));
  const allowQa = process.env.OCS_LOCAL_QA === '1';
  const connectionString = assertOcsLocalAdminMigrationDatabaseUrl(localAdminDatabaseUrl(), { allowQa }).href;
  const client = new Client({ connectionString, application_name: 'ocs-local-migrator' });
  try {
    await client.connect();
    await client.query("SELECT pg_advisory_lock(hashtextextended('ocs:schema-migrations',0))");
    try {
      const summary = await applyMigrationsFromDirectory(client, migrationDir, { onApplied: (name) => process.stdout.write(`applied ${name}\n`) });
      if (summary.backfilledCount) process.stdout.write(`backfilled ${summary.backfilledCount} legacy migration checksum(s)\n`);
      process.stdout.write('Local migrations are current.\n');
    } finally {
      await client.query("SELECT pg_advisory_unlock(hashtextextended('ocs:schema-migrations',0))").catch(() => {});
    }
  }
  finally {
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await runLocalOperationSafely('Local migrations', runLocalMigrations);
}
