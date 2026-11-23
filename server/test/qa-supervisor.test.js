import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { qaRetentionWorkerSpecs } from '../db/qa-retention-workers.js';

test('QA supervisor retention specs are opt-in and locked to the explicit QA database', () => {
  const packageJson=JSON.parse(readFileSync(new URL('../../package.json',import.meta.url),'utf8'));
  for(const command of ['dev:qa','dev:api:qa','dev:api'])assert.equal(packageJson.scripts[command],'OCS_QA_ENABLE_RETENTION=0 node server/db/start-qa-api.js',`${command} must explicitly disable destructive retention workers even if the shell inherited opt-in`);
  assert.match(packageJson.scripts['dev:qa:retention'],/^OCS_QA_ENABLE_RETENTION=1 /,'retention workers use a separate explicit QA command');
  const database = `postgres://ocs_admin:synthetic@127.0.0.1:${process.env.OCS_LOCAL_DB_PORT ?? '55432'}/ocs_qa`;
  const defaultEnv = { ADMIN_DATABASE_URL: database, OCS_QA_ENABLE_RETENTION: '0', OCS_LOCAL_DOCUMENT_ROOT: '/tmp/ocs-qa-private' };
  assert.deepEqual(qaRetentionWorkerSpecs({ env: defaultEnv }), [], 'no retention worker starts by default');
  assert.throws(() => qaRetentionWorkerSpecs({ env: { ...defaultEnv, OCS_QA_ENABLE_RETENTION: '1', ADMIN_DATABASE_URL: database.replace('/ocs_qa', '/ocs_local') } }), /explicit local ocs_qa/);
  assert.throws(() => qaRetentionWorkerSpecs({ env: { ...defaultEnv, OCS_QA_ENABLE_RETENTION: '1', ADMIN_DATABASE_URL: 'postgres://ocs_admin:synthetic@database.example:55432/ocs_qa' } }), /loopback hosts/);
  assert.throws(() => qaRetentionWorkerSpecs({ env: { ...defaultEnv, OCS_QA_ENABLE_RETENTION: '1', ADMIN_DATABASE_URL: 'postgres://ocs_admin:synthetic@127.0.0.1:5432/ocs_qa' } }), /ocs_qa database/);
  assert.throws(() => qaRetentionWorkerSpecs({ env: { ...defaultEnv, OCS_QA_ENABLE_RETENTION: '1', ADMIN_DATABASE_URL: database.replace('ocs_admin', 'ocs_app') } }), /as ocs_admin/);
  assert.throws(() => qaRetentionWorkerSpecs({ env: { ...defaultEnv, OCS_QA_ENABLE_RETENTION: '1', ADMIN_DATABASE_URL: 'not-a-database-url' } }), /Invalid URL/);
  assert.throws(() => qaRetentionWorkerSpecs({ env: { ...defaultEnv, OCS_QA_ENABLE_RETENTION: '1' } }), /explicit OCS_POLICY_JOB_RETENTION_MS/);
  const policyRetention = String(120 * 24 * 60 * 60 * 1000);
  assert.throws(() => qaRetentionWorkerSpecs({ env: { ...defaultEnv, OCS_QA_ENABLE_RETENTION: '1', OCS_POLICY_JOB_RETENTION_MS: policyRetention } }), /explicit OCS_OIDC_LOGIN_TRANSACTION_RETENTION_MS/);
  const workers = qaRetentionWorkerSpecs({ env: { ...defaultEnv, OCS_QA_ENABLE_RETENTION: '1', OCS_POLICY_JOB_RETENTION_MS: policyRetention, OCS_OIDC_LOGIN_TRANSACTION_RETENTION_MS: String(60 * 60 * 1000) } });
  assert.equal(workers.length, 5);
  assert.deepEqual(workers.map((worker) => path.basename(worker.script)), [
    'idempotency-retention-worker.js', 'rate-limit-retention-worker.js',
    'policy-extraction-job-retention-worker.js', 'oidc-login-transaction-retention-worker.js', 'claim-export-retention-worker.js',
  ]);
  for (const worker of workers) {
    assert.equal(worker.env.OCS_LOCAL_QA, '1');
    assert.equal(new URL(worker.env.ADMIN_DATABASE_URL).pathname, '/ocs_qa');
  }
  assert.equal(workers[3].env.OCS_OIDC_LOGIN_TRANSACTION_RETENTION_INTERVAL_MS, '3600000');
  assert.equal(workers[4].env.OCS_LOCAL_DOCUMENT_ROOT, '/tmp/ocs-qa-private');
  assert.equal(workers[4].env.OCS_CLAIM_EXPORT_RETENTION_INTERVAL_MS, '3600000');
  assert.ok(Object.isFrozen(workers));
  const isolatedDatabase='ocs_qa_wave1';
  const isolatedWorkers=qaRetentionWorkerSpecs({env:{...defaultEnv,OCS_LOCAL_QA_DATABASE:isolatedDatabase,OCS_QA_ENABLE_RETENTION:'1',OCS_POLICY_JOB_RETENTION_MS:policyRetention,OCS_OIDC_LOGIN_TRANSACTION_RETENTION_MS:String(60*60*1000),ADMIN_DATABASE_URL:new URL(`/${isolatedDatabase}`,database).href}});
  assert.ok(isolatedWorkers.every(worker=>new URL(worker.env.ADMIN_DATABASE_URL).pathname===`/${isolatedDatabase}`));
});

test('QA preparation is loopback-only, uses synthetic fixtures, and never drops or truncates the selected database', () => {
  const prepare = readFileSync(new URL('../db/prepare-qa.js', import.meta.url), 'utf8');
  assert.match(prepare, /assertOcsLocalDatabaseUrl\(localAdminDatabaseUrl\(\), 'ocs_admin'\)/,
    'the maintenance connection is restricted to the local project database');
  assert.match(prepare, /assertLoopbackDatabaseUrl\(localQaAdminDatabaseUrl\(\{ env: environment \}\)\)/);
  assert.match(prepare, /qaAdminUrl\.pathname !== `\/\$\{qaDatabaseName\}` \|\| qaAppUrl\.pathname !== `\/\$\{qaDatabaseName\}`/,
    'admin and app credentials must target the exact selected QA database');
  assert.match(prepare, /CREATE DATABASE/);
  assert.match(prepare, /Refusing to prepare an existing local QA database/);
  assert.doesNotMatch(prepare, /pg_stat_activity/, 'existing QA databases are rejected without relying on session visibility');
  assert.doesNotMatch(prepare, /\bDROP\s+DATABASE\b|\bTRUNCATE\b/i,
    'preparation never destroys an existing QA database');
  assert.match(prepare, /OCS_LOCAL_QA: '1'/);
  assert.match(prepare, /\['synthetic fixtures', new URL\('\.\/seed\.js'/,
    'only synthetic demo fixtures are seeded into the isolated QA database');
});
