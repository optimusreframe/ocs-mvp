import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { assertLoopbackDatabaseUrl, localAdminDatabaseUrl } from './local-config.js';

const { Client } = pg;
const migrationDir = fileURLToPath(new URL('./migrations/', import.meta.url));
const connectionString = localAdminDatabaseUrl();
assertLoopbackDatabaseUrl(connectionString);

const client = new Client({ connectionString, application_name: 'ocs-local-migrator' });
await client.connect();
try {
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const applied = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((row) => row.name));
  const files = (await readdir(migrationDir)).filter((name) => name.endsWith('.sql')).sort();
  for (const name of files) {
    if (applied.has(name)) continue;
    const sql = await readFile(path.join(migrationDir, name), 'utf8');
    await client.query(sql);
    await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
    process.stdout.write(`applied ${name}\n`);
  }
  process.stdout.write('Local migrations are current.\n');
} finally {
  await client.end();
}
