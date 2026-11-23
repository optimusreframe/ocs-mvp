import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const runbook = await readFile(path.join(root, 'OCS_SCHEDULER_MIGRATION_RUNBOOK.md'), 'utf8');
const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const migrator = await readFile(path.join(root, 'server/db/migrate.js'), 'utf8');
const worker = await readFile(path.join(root, 'server/automation/automation-schedule-worker.js'), 'utf8');
const readiness = await readFile(path.join(root, 'server/db/production-schema-readiness.js'), 'utf8');
const productionRegistry = await readFile(path.join(root, 'server/production-runtime-static-registry.js'), 'utf8');

test('local scheduler and migration runbook matches executable boundaries and keeps production gates explicit', () => {
  assert.match(runbook, /npm run check:release-readiness/);
  assert.match(runbook, /debe salir `blocked` con código 1/);
  assert.match(runbook, /npm run db:backup:rehearsal/);
  assert.match(runbook, /npm run db:migrate/);
  assert.match(runbook, /No es una herramienta de migración de producción/);
  assert.match(runbook, /backup real cifrado/);
  assert.match(runbook, /worker heartbeat real \(hoy no existe\)/);
  assert.match(runbook, /No correr SQL inverso ni alterar `schema_migrations` manualmente/);
  assert.match(runbook, /Nunca ejecutar `npm run start:production`/);
  assert.match(packageJson.scripts['db:backup:rehearsal'], /^OCS_RUNTIME=local-development node server\/db\/backup-rehearsal\.js$/);
  assert.match(packageJson.scripts['db:migrate'], /^node server\/db\/migrate\.js$/);
  assert.match(packageJson.scripts['dev:automation-schedule-worker'], /^OCS_RUNTIME=local-development node server\/automation\/automation-schedule-worker\.js$/);
  assert.match(migrator, /assertOcsLocalAdminMigrationDatabaseUrl/);
  assert.match(worker, /env\.OCS_RUNTIME!=='local-development'/);
  assert.match(readiness, /missing\.length \|\| unexpected\.length/);
  assert.match(readiness, /expected\.some\(\(\{ name, checksum \}\) => appliedByName\.get\(name\) !== checksum\)/);
  assert.match(productionRegistry, /createProductionRuntimeRegistry\(\{\}\)/);
});
