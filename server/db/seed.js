import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { assertLoopbackDatabaseUrl, localAdminDatabaseUrl } from './local-config.js';

const { Client } = pg;
const connectionString = localAdminDatabaseUrl();
assertLoopbackDatabaseUrl(connectionString);
const sql = await readFile(fileURLToPath(new URL('./seed.sql', import.meta.url)), 'utf8');
const client = new Client({ connectionString, application_name: 'ocs-local-seeder' });
await client.connect();
try {
  await client.query(sql);
  process.stdout.write('Synthetic local fixtures are seeded.\n');
} finally {
  await client.end();
}
