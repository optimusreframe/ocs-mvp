import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const rehearsalPath = fileURLToPath(new URL('../db/backup-rehearsal.js', import.meta.url));

test('backup rehearsal refuses non-local runtime before touching Docker or a database', () => {
  const result = spawnSync(process.execPath, [rehearsalPath], {
    encoding: 'utf8',
    timeout: 3000,
    env: { ...process.env, OCS_RUNTIME: 'production' },
  });
  assert.equal(result.error, undefined, result.error?.message);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /only runs in OCS_RUNTIME=local-development/);
  assert.doesNotMatch(result.stderr, /ECONNREFUSED|ENOENT|verified local Docker context/);
});

test('backup rehearsal obtains PostgreSQL only through its disposable-cluster adapter', async () => {
  const source = await readFile(rehearsalPath, 'utf8');
  assert.match(source, /startDisposablePostgresCluster/);
  assert.match(source, /buildDisposablePostgresPgCommand/);
  assert.doesNotMatch(source, /localAdminDatabaseUrl|localQaAdminDatabaseUrl|composeFile|ocs-local-backup-rehearsal/);
});

test('backup rehearsal prepares and reviews through canonical administrative entry points without raw migration replay', async () => {
  const source = await readFile(rehearsalPath, 'utf8');
  assert.match(source, /from '\.\/administrative-schema\.js'/);
  assert.match(source, /prepareAdministrativeSchema\(\{ pool: preparationPool, schema: 'tenant' \}\)/);
  assert.match(source, /reviewCanonicalRehearsalDatabase\(verificationPool\)/);
  assert.doesNotMatch(source, /database\.query\(sql\)|INSERT INTO schema_migrations|CREATE TABLE schema_migrations|migrationChecksum/);
  assert.match(source, /freshClusterRestore: true/);
  assert.match(source, /productionEvidence: false/);
});

test('restore uses a separate cluster and credentials with canonical unseeded role bootstrap', async () => {
  const source = await readFile(rehearsalPath, 'utf8');
  assert.match(source, /assert\.notEqual\(restoreCluster\.containerName, cluster\.containerName\)/);
  assert.match(source, /role => !role\.present/);
  assert.match(source, /seededBusinessData: false/);
  assert.match(source, /dropDatabase\(bootstrapName, restoreAdmin\)/);
  assert.match(source, /cluster: restoreCluster, adminPassword: restoreAdminPassword/);
  assert.match(source, /tableRowCounts\(restoreName, restoreAdminUrl\)/);
  assert.doesNotMatch(source, /pg_dumpall|SELECT\s+rolpassword/i);
});
