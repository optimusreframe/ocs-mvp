import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL,fileURLToPath} from 'node:url';
import pg from 'pg';
import {assertOcsTestDatabaseUrl,localAdminDatabaseUrl} from '../db/local-config.js';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
import {runApiTestBatches} from './api-test-batches.js';
const require=createRequire(import.meta.url);
test('Three real Node coordinators preserve the same synthetic SQL state and verify final cleanup',async t=>{
 const url=assertOcsTestDatabaseUrl(localAdminDatabaseUrl(),'ocs_admin');assert.equal(process.env.OCS_RUNTIME,'local-development');
 const db=new pg.Client({connectionString:url.href});await db.connect();const table='ocs_api_batch_probe_'+randomBytes(6).toString('hex');
 t.after(async()=>{try{await db.query('DROP TABLE IF EXISTS "'+table+'"');}finally{await db.end();}});
 const directory=await mkdtemp(path.join(tmpdir(),'ocs-api-batch-continuity-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 await db.query('CREATE TABLE "'+table+'" (step integer PRIMARY KEY)');
 const guard=new URL('../db/local-config.js',import.meta.url).href,pgModule=pathToFileURL(require.resolve('pg')).href,files=[];
 for(let stage=1;stage<=3;stage++){
  const file=path.join(directory,'stage-'+stage+'.test.js');files.push(file);
  const source=`import test from 'node:test';import assert from 'node:assert/strict';import pg from ${JSON.stringify(pgModule)};import {assertOcsTestDatabaseUrl} from ${JSON.stringify(guard)};
  test('SQL continuity stage ${stage}',async()=>{const url=assertOcsTestDatabaseUrl(process.env.ADMIN_DATABASE_URL,'ocs_admin'),name=process.env.OCS_TEST_BATCH_PROBE_TABLE;assert.match(name,/^ocs_api_batch_probe_[a-f0-9]{12}$/);const db=new pg.Client({connectionString:url.href});await db.connect();try{assert.equal((await db.query('SELECT current_database() AS name')).rows[0].name,url.pathname.slice(1));const rows=(await db.query('SELECT step FROM "'+name+'" ORDER BY step')).rows.map(x=>x.step);assert.deepEqual(rows,${JSON.stringify(stage===1?[]:stage===2?[1]:[1,2])});${stage<3?"await db.query('INSERT INTO \"'+name+'\"(step)VALUES("+stage+")');":''}}finally{await db.end();}});`;
  await writeFile(file,source,{mode:0o600});
 }
 const evidenceDirectory=apiTestEvidenceDirectory(import.meta.url),output=[],sink={write:s=>output.push(s)};
 const environment={...process.env,OCS_TEST_BATCH_PROBE_TABLE:table};delete environment.NODE_TEST_CONTEXT; // Independent coordinators, not a recursive node:test invocation.
 const result=await runApiTestBatches(files,{cwd:fileURLToPath(new URL('../../',import.meta.url)),env:environment,batchSize:1,timeoutMs:30000,evidenceDirectory,stdout:sink,stderr:sink});
 assert.equal(result.exitCode,0,output.join(''));assert.equal(result.complete,true);assert.equal(result.batches.length,3);assert.ok(result.batches.every(x=>x.state==='finished'&&x.summary.tests===1&&x.summary.pass===1));assert.equal(result.aggregate.tests,3);assert.equal(result.aggregate.pass,3);assert.equal(new Set(result.batches.map(x=>x.pid)).size,3);assert.ok(result.batches.every(x=>Number.isSafeInteger(x.pid)&&x.arguments.includes('--test-concurrency=1')&&x.arguments.filter(a=>a.endsWith('.test.js')).length===1));assert.deepEqual((await db.query('SELECT step FROM "'+table+'" ORDER BY step')).rows.map(x=>x.step),[1,2]);
 await db.query('DROP TABLE "'+table+'"');assert.equal((await db.query('SELECT to_regclass($1) AS name',[table])).rows[0].name,null);
 await writeFile(path.join(evidenceDirectory,'sql-continuity-facts.json'),JSON.stringify({actualPostgres:true,actualNodeCoordinators:3,distinctCoordinatorPids:result.batches.map(x=>x.pid),actualCliArgumentsVerified:true,filesExactlyOnceInOrder:true,sameTestDatabaseAcrossCoordinators:true,stages:'insert1/read1-insert2/read1and2',finalProbeTableAbsent:true,notProductRlsOrAuthorityProof:true,productionEvidence:false},null,2),{mode:0o600});
});
