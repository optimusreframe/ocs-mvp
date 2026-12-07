import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import path from 'node:path';import {spawnSync} from 'node:child_process';
import {dedicatedFamilyDatabasePlan,installDedicatedFamilyDatabase,registerDedicatedFileCleanup,DEDICATED_FAMILY_TEST_FILES} from './family-dedicated-test-database.js';
const base='ocs_test_123_abcdef0123';
const environment=()=>({OCS_RUNTIME:'local-development',OCS_API_TEST_BASE_DATABASE_NAME:base,OCS_API_TEST_TEMPLATE_DATABASE_NAME:base+'_family_template',ADMIN_DATABASE_URL:'postgres://ocs_admin:synthetic@127.0.0.1:55432/'+base,DATABASE_URL:'postgres://ocs_app:synthetic@127.0.0.1:55432/'+base,SCANNER_DATABASE_URL:'postgres://scanner:synthetic@127.0.0.1:55432/'+base+'?options=-c%20role%3Docs_scanner',OCS_POLICY_WORKER_TEST_DATABASE_URL:'postgres://policy:synthetic@127.0.0.1:55432/'+base,OCS_CLAIM_EXPORT_WORKER_TEST_DATABASE_URL:'postgres://exporter:synthetic@127.0.0.1:55432/'+base,OCS_AUTOMATION_SCHEDULE_WORKER_TEST_DATABASE_URL:'postgres://automation:synthetic@127.0.0.1:55432/'+base,OCS_DOCUMENT_BLOB_RETENTION_WORKER_TEST_DATABASE_URL:'postgres://retention:synthetic@127.0.0.1:55432/'+base});
const file='portal-login-browser-http.test.js';
test('A dedicated plan remaps every explicit fixture URL without changing role, password, host, port or options',()=>{
 const e=environment(),p=dedicatedFamilyDatabasePlan({environment:e,filename:file});assert.equal(DEDICATED_FAMILY_TEST_FILES.length,70);assert.equal(new Set(DEDICATED_FAMILY_TEST_FILES).size,70);
 for(const dedicated of ['staff-client-directory-views-production-browser-postgres.test.js','staff-client-directory-catalog-revalidation-browser-postgres.test.js','staff-client-directory-admin-field-projection-browser-postgres.test.js','staff-template-library-production-browser-postgres.test.js','staff-custom-field-administration-production-browser-postgres.test.js','staff-reports-dedicated-production-browser-postgres.test.js','staff-claim-acroform-document-production-browser-postgres.test.js','staff-team-membership-suspension-production-browser-postgres.test.js','staff-welcome-approval-dedicated-production-browser-postgres.test.js','staff-welcome-template-config-dedicated-production-browser-postgres.test.js','staff-client-mortgage-lifecycle-production-browser-postgres.test.js','staff-agency-branding-dedicated-browser-postgres.test.js','staff-access-policy-scope-visibility-production-browser-postgres.test.js','staff-agency-logo-dedicated-browser-postgres.test.js','staff-role-capabilities-admin-production-browser-postgres.test.js'])assert.ok(DEDICATED_FAMILY_TEST_FILES.includes(dedicated));
 assert.match(p.databaseName,/^ocs_test_\d+_[a-f0-9]{10}$/);assert.notEqual(p.databaseName,base);assert.equal(p.templateName,base+'_family_template');
 for(const [key,value]of Object.entries(p.environment)){const prior=new URL(e[key]),next=new URL(value);assert.equal(next.pathname,'/'+p.databaseName);prior.pathname=next.pathname;assert.equal(next.href,prior.href);}
 assert.equal(new URL(e.DATABASE_URL).pathname,'/'+base);assert.ok(Object.isFrozen(p.environment));
});
test('Only selected dedicated files with an owned local snapshot are redirected',()=>{
 assert.equal(dedicatedFamilyDatabasePlan({environment:environment(),filename:'api.test.js'}),null);
 assert.equal(dedicatedFamilyDatabasePlan({environment:{},filename:file}),null);
 for(const patch of [{OCS_RUNTIME:'production'},{OCS_API_TEST_BASE_DATABASE_NAME:'ocs_local'},{OCS_API_TEST_TEMPLATE_DATABASE_NAME:'foreign'},{DATABASE_URL:'postgres://ocs_app:synthetic@foreign.invalid/'+base},{DATABASE_URL:'postgres://ocs_app:synthetic@127.0.0.1:55432/foreign'}])assert.throws(()=>dedicatedFamilyDatabasePlan({environment:{...environment(),...patch},filename:file}));
});
test('Copy must finish before any URL changes, and failure never publishes a partial remap',()=>{
 const e=environment(),before={...e};let copy=0;const out=installDedicatedFamilyDatabase({environment:e,filename:file,copy:plan=>{copy++;assert.deepEqual(e,before);assert.equal(plan.templateName,base+'_family_template');}});assert.equal(copy,1);assert.equal(new URL(e.DATABASE_URL).pathname,'/'+out.databaseName);
 const failed=environment();assert.throws(()=>installDedicatedFamilyDatabase({environment:failed,filename:file,copy:()=>{throw Error('Synthetic copy failure');}}));assert.deepEqual(failed,environment());
});
test('Synchronous preload completes before a sibling fixture import reads its environment',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'ocs-dedicated-order-'));t.after(()=>rm(root,{recursive:true,force:true}));const module=new URL('./family-dedicated-test-database.js',import.meta.url).href;
 await writeFile(path.join(root,'first.mjs'),`import {installDedicatedFamilyDatabase} from ${JSON.stringify(module)};installDedicatedFamilyDatabase({environment:process.env,filename:${JSON.stringify(file)},copy:()=>{process.env.OCS_SYNTHETIC_COPY_FINISHED='yes';}});`);
 await writeFile(path.join(root,'second.mjs'),`import assert from 'node:assert/strict';assert.equal(process.env.OCS_SYNTHETIC_COPY_FINISHED,'yes');assert.notEqual(new URL(process.env.DATABASE_URL).pathname,'/${base}');`);
 await writeFile(path.join(root,'entry.mjs'),"import './first.mjs';import './second.mjs';");const result=spawnSync(process.execPath,[path.join(root,'entry.mjs')],{encoding:'utf8',timeout:10000,env:{...process.env,...environment()}});assert.equal(result.status,0,result.stderr);
});

test('Production Portal browser gets its own copy distinct from the DEV Portal scenario',()=>{
 const e=environment(),p=dedicatedFamilyDatabasePlan({environment:e,filename:'portal-production-browser-postgres.test.js'});
 assert.ok(p);assert.notEqual(p.databaseName,dedicatedFamilyDatabasePlan({environment:e,filename:file}).databaseName);
 assert.equal(Object.keys(p.environment).length,7);assert.ok(Object.values(p.environment).every(value=>new URL(value).pathname==='/'+p.databaseName));
});

test('Native Admin logo browser is independently cloned from both Native and DEV Portal fixed-seed scenarios',()=>{const e=environment(),files=['staff-agency-logo-production-browser-postgres.test.js','portal-production-browser-postgres.test.js',file],plans=files.map(filename=>dedicatedFamilyDatabasePlan({environment:e,filename}));assert.equal(new Set(plans.map(p=>p.databaseName)).size,3);for(const p of plans){assert.equal(Object.keys(p.environment).length,7);assert.ok(Object.values(p.environment).every(value=>new URL(value).pathname==='/'+p.databaseName));}assert.equal(new URL(e.DATABASE_URL).pathname,'/'+base);});

test('Native Home positive activity is independently cloned from Admin Logo and both Portal scenarios',()=>{const e=environment(),files=['staff-home-production-browser-postgres.test.js','staff-agency-logo-production-browser-postgres.test.js','portal-production-browser-postgres.test.js',file],plans=files.map(filename=>dedicatedFamilyDatabasePlan({environment:e,filename}));assert.equal(new Set(plans.map(p=>p.databaseName)).size,4);for(const p of plans){assert.equal(Object.keys(p.environment).length,7);assert.ok(Object.values(p.environment).every(value=>new URL(value).pathname==='/'+p.databaseName));}assert.equal(new URL(e.DATABASE_URL).pathname,'/'+base);});

test('Native Mitigation directory is cloned independently from Home and Admin',()=>{const e=environment(),files=['staff-mitigation-directory-production-browser-postgres.test.js','staff-home-production-browser-postgres.test.js','staff-agency-logo-production-browser-postgres.test.js'],plans=files.map(filename=>dedicatedFamilyDatabasePlan({environment:e,filename}));assert.equal(new Set(plans.map(p=>p.databaseName)).size,3);assert.ok(plans.every(p=>Object.keys(p.environment).length===7));});

test('A file exit releases only its validated clone using the original suite URLs and records the completed release',()=>{
 const sourceEnvironment=environment(),plan=dedicatedFamilyDatabasePlan({environment:sourceEnvironment,filename:file});
 const records=[];
 let exit,request;
 registerDedicatedFileCleanup({plan,sourceEnvironment,evidenceFile:'receipt',onExit:handler=>{exit=handler;},
   drop:(p,env)=>{assert.equal(p,plan); request=env;},
   write:(name,value)=>{assert.equal(name,'receipt');records.push(JSON.parse(value));}});
 assert.equal(records[0].cleanedAfterFile,false);
 assert.equal(request,undefined);
 exit();
 assert.equal(request.OCS_API_TEST_COPY_ACTION,'drop');
 assert.equal(request.OCS_API_TEST_COPY_FILENAME,file);
 assert.equal(new URL(request.ADMIN_DATABASE_URL).pathname,'/'+base);
 assert.equal(records[1].databaseName,plan.databaseName);
 assert.equal(records[1].cleanedAfterFile,true);
});
test('A failed clone release keeps its original receipt for the suite cleanup',()=>{
 const sourceEnvironment=environment(),plan=dedicatedFamilyDatabasePlan({environment:sourceEnvironment,filename:file});
 const records=[];
 let exit;
 registerDedicatedFileCleanup({plan,sourceEnvironment,evidenceFile:'receipt',onExit:handler=>{exit=handler;},
   drop:()=>{throw Error('Unavailable fixture');},write:(name,value)=>records.push(JSON.parse(value))});
 assert.throws(exit,/Unavailable fixture/);
 assert.deepEqual(records.map(r=>r.cleanedAfterFile),[false]);
});
