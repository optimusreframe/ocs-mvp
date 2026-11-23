import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import { assertOcsLocalAdminMigrationDatabaseUrl, localAdminDatabaseUrl } from './local-config.js';
import path from 'node:path';
import { runLocalOperationSafely } from '../safe-operational-error.js';

const { Client } = pg;
async function seedLocalFixtures() {
  const allowQa = process.env.OCS_LOCAL_QA === '1';
  const connectionString = assertOcsLocalAdminMigrationDatabaseUrl(localAdminDatabaseUrl(), { allowQa }).href;
  const sql = await readFile(fileURLToPath(new URL('./seed.sql', import.meta.url)), 'utf8');
  const client = new Client({ connectionString, application_name: 'ocs-local-seeder' });
  try {
    await client.connect();
    await client.query(sql);
    process.stdout.write('Synthetic local fixtures are seeded.\n');
  } finally {
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await runLocalOperationSafely('Local fixture seeding', seedLocalFixtures);
}
