/** Dedicated synthetic worker and fixed-seed browser scenarios only; never loaded by application entrypoints. */
import assert from 'node:assert/strict';import path from 'node:path';import {createHash} from 'node:crypto';import {execFileSync} from 'node:child_process';import {fileURLToPath,pathToFileURL} from 'node:url';import {writeFileSync} from 'node:fs';
import {apiTestEvidenceDirectory} from './api-test-evidence.js';
export const DEDICATED_FAMILY_TEST_FILES=Object.freeze([
 'document-family-checkpoint-renewal-http.test.js','document-family-checkpoint.test.js','document-family-control-plane.test.js','document-family-execute-phases.test.js',
 'document-family-job-candidate.test.js','document-family-job-supervised-run.test.js','document-family-partial-recovery.test.js','document-family-process-crash.test.js','portal-login-browser-http.test.js','portal-production-browser-postgres.test.js','staff-agency-logo-production-browser-postgres.test.js','staff-home-production-browser-postgres.test.js','staff-mitigation-directory-production-browser-postgres.test.js','staff-mitigation-partner-writer-production-browser-postgres.test.js','staff-mitigation-share-production-browser-postgres.test.js','staff-mitigation-request-production-browser-postgres.test.js','mitigation-session-production-postgres.test.js','mitigation-portal-production-browser-postgres.test.js','mitigation-request-create-production-browser-postgres.test.js','mitigation-renewed-recovery-production-browser-postgres.test.js','mitigation-document-production-browser-postgres.test.js','staff-mitigation-document-production-browser-postgres.test.js','staff-finance-mirror-production-browser-postgres.test.js','staff-finance-annotation-production-browser-postgres.test.js','staff-import-center-production-browser-postgres.test.js','staff-import-preview-production-browser-postgres.test.js','staff-import-draft-production-browser-postgres.test.js',
  'staff-import-batch-review-production-browser-postgres.test.js'
]);
const urlKeys=['ADMIN_DATABASE_URL','DATABASE_URL','SCANNER_DATABASE_URL','OCS_POLICY_WORKER_TEST_DATABASE_URL','OCS_CLAIM_EXPORT_WORKER_TEST_DATABASE_URL','OCS_AUTOMATION_SCHEDULE_WORKER_TEST_DATABASE_URL','OCS_DOCUMENT_BLOB_RETENTION_WORKER_TEST_DATABASE_URL'];
export function dedicatedFamilyDatabaseName(base,filename){
 assert.match(base,/^ocs_test_\d+_[a-f0-9]{10}$/);assert.ok(DEDICATED_FAMILY_TEST_FILES.includes(filename));
 const value=base.replace(/_[a-f0-9]{10}$/, '_'+createHash('sha256').update(base+'/'+filename).digest('hex').slice(0,10));assert.notEqual(value,base);return value;
}
export function dedicatedFamilyDatabasePlan({environment,filename}){
 const name=path.basename(filename??'');if(!DEDICATED_FAMILY_TEST_FILES.includes(name)||!environment.OCS_API_TEST_TEMPLATE_DATABASE_NAME)return null;
 assert.equal(environment.OCS_RUNTIME,'local-development');const base=environment.OCS_API_TEST_BASE_DATABASE_NAME;assert.match(base,/^ocs_test_\d+_[a-f0-9]{10}$/);
 const templateName=environment.OCS_API_TEST_TEMPLATE_DATABASE_NAME;assert.equal(templateName,base+'_family_template');const databaseName=dedicatedFamilyDatabaseName(base,name);assert.ok(databaseName.length<=63);
 const admin=new URL(environment.ADMIN_DATABASE_URL);assert.equal(admin.username,'ocs_admin');assert.ok(['127.0.0.1','localhost','[::1]'].includes(admin.hostname));assert.ok(['postgres:','postgresql:'].includes(admin.protocol));
 const mapped={};for(const key of urlKeys){const url=new URL(environment[key]);assert.equal(url.protocol,admin.protocol);assert.equal(url.hostname,admin.hostname);assert.equal(url.port,admin.port);assert.equal(url.pathname,'/'+base);url.pathname='/'+databaseName;mapped[key]=url.href;}
 return Object.freeze({filename:name,templateName,databaseName,environment:Object.freeze(mapped)});
}
const copyDatabase=(_plan,environment)=>execFileSync(process.execPath,[fileURLToPath(new URL('./family-dedicated-test-database-copy.js',import.meta.url))],{cwd:fileURLToPath(new URL('../../',import.meta.url)),env:environment,stdio:['ignore','pipe','pipe']});
export function installDedicatedFamilyDatabase({environment,filename,copy=copyDatabase}){
 const plan=dedicatedFamilyDatabasePlan({environment,filename});if(!plan)return null;
 try{copy(plan,{...environment,OCS_API_TEST_COPY_FILENAME:plan.filename});}catch{throw new Error('Dedicated synthetic worker database setup failed.');}
 Object.assign(environment,plan.environment);return plan;
}
// Synchronous completion is deliberate: this first import must finish before
// any fixture module constructs its PostgreSQL pools from process.env.
const installed=installDedicatedFamilyDatabase({environment:process.env,filename:process.argv[1]});
if(installed){const root=apiTestEvidenceDirectory(pathToFileURL(path.resolve(process.argv[1])).href);writeFileSync(path.join(root,'dedicated-database.json'),JSON.stringify({file:installed.filename,databaseName:installed.databaseName,templateName:installed.templateName,copiedFromPristineSuiteBeforeTests:true,allSevenFixtureUrlsRemapped:true,productionEvidence:false},null,2),{mode:0o600});}
