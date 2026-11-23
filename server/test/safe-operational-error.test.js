import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { formatSafeOperationalFailure, isDatabaseUnavailableError, runLocalOperationSafely, safeOperationalErrorCode } from '../safe-operational-error.js';

test('operational diagnostics retain bounded error codes but never message content', () => {
  const canary = 'SYNTHETIC-PRIVATE-CANARY';
  for (const code of ['OCS_MIGRATION_ROLE_SOURCE_DRIFT', 'OCS_MIGRATION_ROLE_INCOMPATIBLE', 'OCS_MIGRATION_ROLE_UNATTESTED']) {
    assert.equal(formatSafeOperationalFailure('Local migrations', Object.assign(new Error(canary), { code })), `Local migrations failed [code=${code}].\n`);
  }
  const code = safeOperationalErrorCode(Object.assign(new Error(`failure contains ${canary}`), { code: '23505' }));
  assert.equal(code, '23505');
  assert.equal(code.includes(canary), false);
  assert.equal(safeOperationalErrorCode(Object.assign(new Error(canary), { code: `23505 ${canary}` })), 'UNSPECIFIED');
  assert.equal(safeOperationalErrorCode(Object.assign(new Error(canary), { code: 'PRIVATE_CUSTOMER_NAME' })), 'UNSPECIFIED', 'unknown codes matching the old uppercase pattern are not emitted');
  assert.equal(safeOperationalErrorCode(new Error(canary)), 'UNSPECIFIED');
  assert.equal(safeOperationalErrorCode(Object.assign(new Error('duplicate key'), { code: '23505' })), '23505');
  assert.equal(safeOperationalErrorCode(Object.assign(new Error('missing executable'), { code: 'ENOENT' })), 'ENOENT');
  assert.equal(safeOperationalErrorCode(Object.assign(new Error('migration content changed after application: 244_private.sql'), { code: 'OCS_MIGRATION_DRIFT' })), 'OCS_MIGRATION_DRIFT');
  assert.equal(safeOperationalErrorCode(Object.assign(new Error('applied migration source is missing'), { code: 'OCS_MIGRATION_SOURCE_MISSING' })), 'OCS_MIGRATION_SOURCE_MISSING');
});

test('database connection failures are distinguished from application errors by code only', () => {
  for (const code of ['ECONNREFUSED','ECONNRESET','08001','08006','53300','57P03']) {
    assert.equal(isDatabaseUnavailableError(Object.assign(new Error('synthetic outage'), { code })), true);
  }
  for (const code of ['23505','23514','42501','UNSPECIFIED']) {
    assert.equal(isDatabaseUnavailableError(Object.assign(new Error('synthetic failure'), { code })), false);
  }
  assert.equal(isDatabaseUnavailableError(new Error('database unavailable')), false, 'message text is never inspected');
});

test('local CLI failures emit one bounded line and set a failure status', async () => {
  const canary='synthetic password=secret path=/private/customer';
  const output=[];
  const processObject={stderr:{write:(value)=>output.push(value)},exitCode:0};
  assert.equal(formatSafeOperationalFailure('Policy job cleanup',Object.assign(new Error(canary),{code:'ECONNREFUSED'})),'Policy job cleanup failed [code=ECONNREFUSED].\n');
  assert.equal(formatSafeOperationalFailure('Local migrations',Object.assign(new Error('private migration source detail'),{code:'OCS_MIGRATION_DRIFT'})),'Local migrations failed [code=OCS_MIGRATION_DRIFT].\n');
  assert.equal(formatSafeOperationalFailure('worker\n'+canary,new Error(canary)),'Local operation failed [code=UNSPECIFIED].\n');
  const success=await runLocalOperationSafely('Storage reconciliation',async()=>{},processObject);
  assert.equal(success,true);
  assert.equal(processObject.exitCode,0);
  const completed=await runLocalOperationSafely('Policy job cleanup',async()=>{throw Object.assign(new Error(canary),{code:'OTHER_PRIVATE_CODE'})},processObject);
  assert.equal(completed,false);
  assert.equal(processObject.exitCode,1);
  assert.deepEqual(output,['Policy job cleanup failed [code=UNSPECIFIED].\n']);
  assert.equal(output.join('').includes(canary),false);
});

test('maintenance CLI entry points fail closed without printing startup stacks', () => {
  const commands=[
    ['server/db/idempotency-retention-worker.js','Idempotency retention worker'],
    ['server/db/rate-limit-retention-worker.js','Rate-limit retention worker'],
    ['server/db/policy-extraction-job-retention-worker.js','Policy job retention worker'],
    ['server/documents/policy-extraction-worker.js','Policy extraction worker'],
    ['server/exports/claim-export-worker.js','Claim export worker'],
    ['server/exports/claim-export-retention-worker.js','Claim export retention worker'],
    ['server/db/bootstrap-first-platform-operator.js','First operator bootstrap'],
    ['server/db/configure-local-scanner-role.js','Scanner role setup'],
    ['server/db/configure-local-policy-worker-role.js','Policy worker role setup'],
    ['server/db/configure-local-claim-export-worker-role.js','Claim export role setup'],
    ['server/db/migrate.js','Local migrations'],
    ['server/db/seed.js','Local fixture seeding'],
    ['server/db/prepare-qa.js','QA preparation'],
    ['server/db/purge-expired-idempotency.js','Idempotency cleanup'],
    ['server/db/purge-expired-policy-extraction-jobs.js','Policy job cleanup'],
    ['server/exports/purge-expired-claim-export-jobs.js','Claim export job cleanup'],
  ];
  for(const [script,label] of commands){
    const child=spawnSync(process.execPath,[path.resolve(script)],{cwd:process.cwd(),encoding:'utf8',timeout:5_000,env:{PATH:process.env.PATH??'',HOME:process.env.HOME??'',OCS_RUNTIME:'production',ADMIN_DATABASE_URL:'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_unrelated',DATABASE_URL:'postgres://ocs_app:synthetic@127.0.0.1:55432/ocs_unrelated'}});
    assert.equal(child.status,1,`${script}: ${child.stdout}${child.stderr}`);
    assert.equal(child.stdout,'',`${script} must not announce a worker before startup validation`);
    assert.equal(child.stderr,`${label} failed [code=UNSPECIFIED].\n`,`${script} must not expose a startup stack`);
  }
});
