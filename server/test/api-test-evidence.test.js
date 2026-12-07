import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createApiTestEvidenceRun,apiTestEvidenceDirectory} from './api-test-evidence.js';

test('Each evidence invocation and test file has a distinct destination even for identical filenames',async t=>{
 const base=await mkdtemp(path.join(tmpdir(),'ocs-evidence-isolation-'));t.after(()=>rm(base,{recursive:true,force:true}));
 const first=createApiTestEvidenceRun({baseDirectory:base}),second=createApiTestEvidenceRun({baseDirectory:base});
 assert.notEqual(first.directory,second.directory);
 const a=apiTestEvidenceDirectory(pathToFileURL('/synthetic/a.test.js').href,{runRoot:first.directory});
 const b=apiTestEvidenceDirectory(pathToFileURL('/synthetic/b.test.js').href,{runRoot:first.directory});
 const again=apiTestEvidenceDirectory(pathToFileURL('/synthetic/a.test.js').href,{runRoot:second.directory});
 await writeFile(path.join(a,'facts.json'),'first-a');await writeFile(path.join(b,'facts.json'),'first-b');await writeFile(path.join(again,'facts.json'),'second-a');
 assert.equal(await readFile(path.join(a,'facts.json'),'utf8'),'first-a');assert.equal(await readFile(path.join(b,'facts.json'),'utf8'),'first-b');assert.equal(await readFile(path.join(again,'facts.json'),'utf8'),'second-a');
 assert.equal(first.environment.OCS_TEST_EVIDENCE_RUN_ROOT,first.directory);assert.ok(Object.isFrozen(first.environment));
 assert.equal(apiTestEvidenceDirectory(pathToFileURL('/synthetic/a.test.js').href,{runRoot:first.directory}),a);
});
test('Evidence names are derived from test module basenames and malformed modules are rejected',async t=>{
 const base=await mkdtemp(path.join(tmpdir(),'ocs-evidence-names-'));t.after(()=>rm(base,{recursive:true,force:true}));
 for(const url of ['https://example.invalid/a.test.js','file:///synthetic/not-a-test.js','file:///synthetic/strange%20name.test.js'])assert.throws(()=>apiTestEvidenceDirectory(url,{runRoot:base}));
 assert.deepEqual(await readdir(base),[]);
});
test('All known API evidence writers use the isolated helper without historical wave destinations',async()=>{
 const files=(await readdir(new URL('./',import.meta.url))).filter(f=>f.endsWith('.test.js'));
 const writers=[];
 for(const file of files){const source=await readFile(new URL(file,import.meta.url),'utf8');if(file==='api-test-evidence.test.js')continue;
  assert.doesNotMatch(source,/tasks\/evidence\/T\d+\//,file);
  if(source.includes('apiTestEvidenceDirectory(')){writers.push(file);assert.match(source,/(?:\bfrom\s*['"]\.\/api-test-evidence\.js['"]|\bimport\(\s*['"]\.\/api-test-evidence\.js['"]\s*\))/,file);}
 }
 // Preserve the converted historical writers while allowing new isolated destinations.
 const historicalWriters=[
  "custom-field-backfill-staff-ui-http.test.js",
  "custom-field-definition-recovery-ui-http.test.js",
  "document-family-checkpoint-renewal-http.test.js",
  "document-family-disposition-plan.test.js",
  "document-family-execute-phases.test.js",
  "document-family-process-crash.test.js",
  "document-processing-pipeline-db.test.js",
  "staff-approval-document-browser-http.test.js",
  "staff-approval-queue-review-http.test.js",
  "staff-automation-catalog-http.test.js",
  "staff-automation-configuration-review-http.test.js",
  "staff-automation-editor-browser-http.test.js",
  "staff-automation-preview-browser-http.test.js",
  "staff-automation-proposal-screen-http.test.js",
  "staff-automation-role-authority-http.test.js",
  "staff-automation-schedule-panel-http.test.js",
  "staff-automation-starter-http.test.js",
  "staff-document-source-browser-http.test.js",
  "staff-signature-packet-browser-http.test.js",
  "staff-signature-packet-sdk-http.test.js",
  "staff-signature-refresh-browser-http.test.js",
  "staff-signature-source-browser-http.test.js"
];
 assert.deepEqual(historicalWriters.filter(file=>!writers.includes(file)),[],'A historical writer lost its isolated evidence destination.');
 const runner=await readFile(new URL('./run-api-tests.js',import.meta.url),'utf8');assert.match(runner,/\.\.\.evidenceRun\.environment/);assert.match(runner,/createApiTestEvidenceRun/);
});
