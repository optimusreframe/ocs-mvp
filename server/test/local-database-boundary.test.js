import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('../../',import.meta.url));
const inheritedEnvironment=Object.fromEntries(Object.entries(process.env).filter(([key])=>key!=='NODE_TEST_CONTEXT'));
const scripts=[
  ['API startup','server/index.js'],
  ['database migrator','server/db/migrate.js'],
  ['fixture seeder','server/db/seed.js'],
  ['API test runner','server/test/run-api-tests.js'],
];

for(const [label,script] of scripts){
  test(`${label} refuses an unrelated loopback database before connecting`,()=>{
    const target='postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_unrelated';
    const result=spawnSync(process.execPath,[script],{
      cwd:root,
      encoding:'utf8',
      timeout:3000,
      env:{...process.env,OCS_RUNTIME:'local-development',ADMIN_DATABASE_URL:target,DATABASE_URL:target},
    });
    assert.equal(result.error,undefined,result.error?.message);
    assert.notEqual(result.status,0);
    if(script==='server/db/migrate.js')assert.equal(result.stderr,'Local migrations failed [code=UNSPECIFIED].\n');
    else if(script==='server/db/seed.js')assert.equal(result.stderr,'Local fixture seeding failed [code=UNSPECIFIED].\n');
    else assert.match(result.stderr,/OCS accepts only its loopback/);
    assert.doesNotMatch(result.stderr,/ocs_unrelated|stack|node_modules/);
    assert.doesNotMatch(result.stderr,/ECONNREFUSED|ENOTFOUND|ETIMEDOUT/);
  });
}

test('API test runner sanitizes preparation and cleanup failures',()=>{
  for(const script of [
    'run-api-tests.js',
    'start-claims-browser-fixture.js',
    'start-customer360-browser-fixture.js',
    'start-reports-pagination-browser-fixture.js',
    'policy-extraction-worker-sigterm-child.js',
  ]){
    const source=readFileSync(new URL(`./${script}`,import.meta.url),'utf8');
    assert.doesNotMatch(source,/error\.message/ ,`${script} must not log raw exception messages`);
    assert.doesNotMatch(source,/error\.stack/ ,`${script} must not log raw exception stacks`);
    if(script!=='policy-extraction-worker-sigterm-child.js')assert.match(source,/formatSafeOperationalFailure/,`${script} uses bounded operational diagnostics`);
  }
});

test('claim export retention worker refuses production mode before opening a database',()=>{
  const result=spawnSync(process.execPath,['server/exports/claim-export-retention-worker.js'],{
    cwd:root,encoding:'utf8',timeout:3000,
    env:{...inheritedEnvironment,OCS_RUNTIME:'production',ADMIN_DATABASE_URL:'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local',OCS_LOCAL_DOCUMENT_ROOT:'/tmp/ocs-test-boundary-fixtures'},
  });
  assert.equal(result.error,undefined,result.error?.message);
  assert.notEqual(result.status,0);
  assert.equal(result.stderr,'Claim export retention worker failed [code=UNSPECIFIED].\n');
  assert.doesNotMatch(result.stderr,/ECONNREFUSED|ENOTFOUND|ETIMEDOUT/);
});

test('contact challenge expiry worker refuses production mode before opening a database',()=>{
  const result=spawnSync(process.execPath,['server/db/expire-contact-challenges.js'],{
    cwd:root,encoding:'utf8',timeout:3000,
    env:{...inheritedEnvironment,OCS_RUNTIME:'production',ADMIN_DATABASE_URL:'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local'},
  });
  assert.equal(result.error,undefined,result.error?.message);
  assert.notEqual(result.status,0);
  assert.equal(result.stdout,'');
  assert.equal(result.stderr,'Contact challenge expiry failed [code=UNSPECIFIED].\n');
  assert.doesNotMatch(result.stderr,/ECONNREFUSED|ENOTFOUND|ETIMEDOUT/);
});

test('contact key preflight refuses production mode before opening a database',()=>{
  const result=spawnSync(process.execPath,['server/notifications/contact-challenge-key-usage-cli.js'],{
    cwd:root,encoding:'utf8',timeout:3000,
    env:{...inheritedEnvironment,OCS_RUNTIME:'production',ADMIN_DATABASE_URL:'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local',OCS_CONTACT_CHALLENGE_HMAC_KEYRING:'synthetic-config'},
  });
  assert.equal(result.error,undefined,result.error?.message);
  assert.notEqual(result.status,0);assert.equal(result.stdout,'');
  assert.equal(result.stderr,'Contact key preflight failed [code=UNSPECIFIED].\n');
  assert.doesNotMatch(result.stderr,/ECONNREFUSED|ENOTFOUND|ETIMEDOUT/);
});

test('claim export worker rejects a non-OCS database URL before connecting and hides startup details',()=>{
  const result=spawnSync(process.execPath,['server/exports/claim-export-worker.js'],{
    cwd:root,encoding:'utf8',timeout:3000,
    env:{...inheritedEnvironment,OCS_RUNTIME:'local-development',OCS_CLAIM_EXPORT_WORKER_AGENCY_ID:'11111111-1111-4111-8111-111111111111',OCS_LOCAL_DOCUMENT_ROOT:'/tmp/ocs-private-test',OCS_CLAIM_EXPORT_WORKER_DATABASE_URL:'postgres://ocs_claim_export_worker_local:synthetic@127.0.0.1:55432/ocs_unrelated'},
  });
  assert.equal(result.error,undefined,result.error?.message);
  assert.equal(result.status,1);
  assert.equal(result.stdout,'');
  assert.equal(result.stderr,'Claim export worker failed [code=UNSPECIFIED].\n');
  assert.doesNotMatch(result.stderr,/ocs_unrelated|ECONNREFUSED|stack|node_modules/);
});

test('worker-role and first-operator setup CLIs reject unrelated databases before connecting',()=>{
  const target='postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_unrelated';
  const validAgencyId='11111111-1111-4111-8111-111111111111';
  const secret='synthetic-local-secret-value-at-least-32-chars';
  const commands=[
    ['server/db/configure-local-scanner-role.js','Scanner role setup',{OCS_SCANNER_DATABASE_PASSWORD:secret}],
    ['server/db/configure-local-policy-worker-role.js','Policy worker role setup',{OCS_POLICY_WORKER_DATABASE_PASSWORD:secret,OCS_POLICY_WORKER_AGENCY_ID:validAgencyId}],
    ['server/db/configure-local-claim-export-worker-role.js','Claim export role setup',{OCS_CLAIM_EXPORT_WORKER_DATABASE_PASSWORD:secret,OCS_CLAIM_EXPORT_WORKER_AGENCY_ID:validAgencyId}],
    ['server/db/bootstrap-first-platform-operator.js','First operator bootstrap',{OCS_CONFIRM_FIRST_OPERATOR_BOOTSTRAP:'BOOTSTRAP_FIRST_LOCAL_OCS_PLATFORM_OPERATOR',OCS_BOOTSTRAP_PLATFORM_PRINCIPAL_ID:validAgencyId,OCS_BOOTSTRAP_PLATFORM_CAPABILITIES:'platform.operators.manage'}],
  ];
  for(const [script,label,extraEnv] of commands){
    const result=spawnSync(process.execPath,[script],{cwd:root,encoding:'utf8',timeout:3000,env:{...inheritedEnvironment,...extraEnv,OCS_RUNTIME:'local-development',ADMIN_DATABASE_URL:target}});
    assert.equal(result.error,undefined,`${script}: ${result.error?.message}`);
    assert.equal(result.status,1,`${script}: ${result.stdout}${result.stderr}`);
    assert.equal(result.stdout,'');
    assert.equal(result.stderr,`${label} failed [code=UNSPECIFIED].\n`);
    assert.doesNotMatch(result.stderr,/ocs_unrelated|stack|node_modules|ECONNREFUSED/);
  }
});

test('QA preparation binds children to its explicit target and migrator/seeder reject the shared database',()=>{
  const prepare=readFileSync(new URL('../db/prepare-qa.js',import.meta.url),'utf8');
  assert.match(prepare,/OCS_LOCAL_QA:\s*'1'/);
  assert.match(prepare,/const qaDatabaseName = localQaDatabaseName\(environment\)/);
  assert.match(prepare,/qaAdminUrl\.pathname !== `\/\$\{qaDatabaseName\}`/);
  assert.match(prepare,/ADMIN_DATABASE_URL: qaAdminUrl\.href/);
  assert.match(prepare,/DATABASE_URL: qaAppUrl\.href/);
  assert.match(prepare,/Refusing to prepare an existing local QA database/);
  for(const [label,script] of [['database migrator','server/db/migrate.js'],['fixture seeder','server/db/seed.js']]){
    const result=spawnSync(process.execPath,[script],{
      cwd:root,
      encoding:'utf8',
      timeout:3000,
      env:{...process.env,OCS_RUNTIME:'local-development',OCS_LOCAL_QA:'1',ADMIN_DATABASE_URL:'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local'},
    });
    assert.equal(result.error,undefined,`${label}: ${result.error?.message}`);
    assert.notEqual(result.status,0);
    assert.equal(result.stderr,label==='database migrator'?'Local migrations failed [code=UNSPECIFIED].\n':'Local fixture seeding failed [code=UNSPECIFIED].\n');
    assert.doesNotMatch(result.stderr,/ocs_local|stack|node_modules/);
    assert.doesNotMatch(result.stderr,/ECONNREFUSED|ENOTFOUND|ETIMEDOUT/);
  }
});

test('QA preparation rejects another loopback PostgreSQL instance before connecting',()=>{
  const target='postgres://ocs_admin:synthetic@127.0.0.1:5432/ocs_local';
  const result=spawnSync(process.execPath,['server/db/prepare-qa.js'],{
    cwd:root,
    encoding:'utf8',
    timeout:3000,
    env:{...process.env,ADMIN_DATABASE_URL:target,DATABASE_URL:'postgres://ocs_app:synthetic@127.0.0.1:55432/ocs_local'},
  });
  assert.equal(result.error,undefined,result.error?.message);
  assert.equal(result.status,1);
  assert.equal(result.stdout,'');
  assert.equal(result.stderr,'QA preparation failed [code=UNSPECIFIED].\n');
  assert.doesNotMatch(result.stderr,/ocs_local|stack|node_modules/);
  assert.doesNotMatch(result.stderr,/ECONNREFUSED|ENOTFOUND|ETIMEDOUT/);
});

const databaseTests=[
  ['API integration test','server/test/api.test.js'],
  ['scanner worker integration test','server/test/scanner-worker.test.js'],
  ['storage reconciliation integration test','server/test/storage-reconcile-db.test.js'],
];

for(const [label,script] of databaseTests){
  test(`${label} refuses the project demo database before connecting`,()=>{
    const projectDatabase='postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local';
    const result=spawnSync(process.execPath,['--test',script],{
      cwd:root,
      encoding:'utf8',
      timeout:3000,
      env:{
        ...inheritedEnvironment,
        OCS_RUNTIME:'local-development',
        ADMIN_DATABASE_URL:projectDatabase,
        DATABASE_URL:'postgres://ocs_app:synthetic@127.0.0.1:55432/ocs_local',
        SCANNER_DATABASE_URL:'postgres://ocs_scanner:synthetic@127.0.0.1:55432/ocs_local',
        OCS_LOCAL_DOCUMENT_ROOT:'/tmp/ocs-test-boundary-fixtures',
      },
    });
    assert.equal(result.error,undefined,result.error?.message);
    const output=`${result.stdout}${result.stderr}`;
    assert.notEqual(result.status,0);
    assert.match(output,/isolated ocs_test_\*/);
    assert.doesNotMatch(output,/ECONNREFUSED|ENOTFOUND|ETIMEDOUT/);
  });
}
