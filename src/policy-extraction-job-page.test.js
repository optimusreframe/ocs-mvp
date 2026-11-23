import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { appendPolicyExtractionJobPage, findPolicyExtractionJobDraft, validatePolicyExtractionDraftDetail, validatePolicyExtractionJobPage } from './policy-extraction-job-page.js';

const ids={agency:'11111111-1111-4111-8111-111111111111',client:'21111111-1111-4111-8111-111111111111',document:'31111111-1111-4111-8111-111111111111',job:'41111111-1111-4111-8111-111111111111'};
const expected={agencyId:ids.agency,clientId:ids.client,documentId:ids.document};
const job=(overrides={})=>({id:ids.job,...expected,status:'queued',attempts:0,availableAt:'2026-10-25T12:00:00.000Z',draftId:null,engine:null,failureCode:null,createdAt:'2026-10-25T12:00:00.000Z',updatedAt:'2026-10-25T12:00:00.000Z',...overrides});

test('policy extraction job page accepts only the requested agency, client, document and safe projection',()=>{
  const page=validatePolicyExtractionJobPage({items:[job()],nextCursor:null},{...expected,limit:50});
  assert.equal(page.items[0].status,'queued');
  for(const override of [{agencyId:'11111111-1111-4111-8111-222222222222'},{clientId:'21111111-1111-4111-8111-222222222222'},{documentId:'31111111-1111-4111-8111-222222222222'},{sourceContentSha256:'a'.repeat(64)}]){
    assert.throws(()=>validatePolicyExtractionJobPage({items:[job(override)],nextCursor:null},expected),/no es válida|fuera del cliente/);
  }
});

test('policy extraction job page validates statuses, model metadata, dates and cursors',()=>{
  assert.throws(()=>validatePolicyExtractionJobPage({items:[job({status:'unknown'})],nextCursor:null},expected),/fuera del cliente/);
  assert.throws(()=>validatePolicyExtractionJobPage({items:[job({engine:{provider:'other',model:'x',version:'v1'}})],nextCursor:null},expected),/metadatos del motor/);
  assert.throws(()=>validatePolicyExtractionJobPage({items:[job({createdAt:'invalid'})],nextCursor:null},expected),/fuera del cliente/);
  assert.throws(()=>validatePolicyExtractionJobPage({items:[job()],nextCursor:17},expected),/no es válida/);
});

test('policy extraction job page append de-duplicates IDs and preserves newest-first ordering',()=>{
  const older=job({id:'41111111-1111-4111-8111-222222222222',createdAt:'2026-10-24T12:00:00.000Z'});
  const newer=job({createdAt:'2026-10-25T12:00:00.000Z'});
  const merged=appendPolicyExtractionJobPage({items:[newer],nextCursor:'page-2'},{items:[older,newer],nextCursor:null});
  assert.deepEqual(merged.items.map(item=>item.id),[newer.id,older.id]);
  assert.equal(merged.nextCursor,null);
});

test('only a successful job links to its draft in the same agency, client and document',()=>{
  const completed=job({status:'succeeded',draftId:'51111111-1111-4111-8111-111111111111'});
  const draft={id:completed.draftId,...expected,status:'pending_review'};
  assert.equal(findPolicyExtractionJobDraft(completed,[draft]),draft);
  for(const override of [{agencyId:'11111111-1111-4111-8111-222222222222'},{clientId:'21111111-1111-4111-8111-222222222222'},{documentId:'31111111-1111-4111-8111-222222222222'}]){
    assert.equal(findPolicyExtractionJobDraft(completed,[{...draft,...override}]),null);
  }
  assert.equal(findPolicyExtractionJobDraft(job({status:'queued',draftId:completed.draftId}),[draft]),null);
  assert.equal(findPolicyExtractionJobDraft(job({status:'succeeded'}),[draft]),null);
});

test('draft detail must match the successful job scope and contain only validated candidate fields',()=>{
  const draft={id:'51111111-1111-4111-8111-111111111111',agencyId:ids.agency,clientId:ids.client,documentId:ids.document,sourceMethod:'automated',engine:{provider:'openai',model:'demo-model',version:'demo-v1'},candidates:{client:{displayName:{value:'Synthetic Client',confidence:0.94,sourcePage:1}}},acceptedFields:[],reviewNote:null,status:'pending_review',version:2,createdBy:'61111111-1111-4111-8111-111111111111',reviewedBy:null,reviewedAt:null,appliedBy:null,appliedAt:null,createdAt:'2026-10-25T12:00:00.000Z',updatedAt:'2026-10-25T12:01:00.000Z'};
  const scope={...expected,agencyId:ids.agency,draftId:draft.id};
  assert.equal(validatePolicyExtractionDraftDetail(draft,scope),draft);
  const demoDraft={...draft,sourceMethod:'demo_simulation',engine:null};
  assert.equal(validatePolicyExtractionDraftDetail(demoDraft,scope),demoDraft);
  for(const override of [{clientId:'21111111-1111-4111-8111-222222222222'},{documentId:'31111111-1111-4111-8111-222222222222'},{agencyId:'11111111-1111-4111-8111-222222222222'},{id:'51111111-1111-4111-8111-222222222222'},{sourceContentSha256:'a'.repeat(64)},{candidates:{mortgage:{accountNumber:{value:'synthetic',confidence:0.9,sourcePage:1}}}}]){
    assert.throws(()=>validatePolicyExtractionDraftDetail({...draft,...override},scope),/no coincide|no son válidos/);
  }
});

test('policy extraction job tools load only through the customer policy flow and keep tenant checks after the async boundary',async()=>{
  const source=await readFile(new URL('./full-demo.js',import.meta.url),'utf8');
  assert.doesNotMatch(source,/import\s*\{[^}]*\}\s*from\s*['"]\.\/policy-extraction-job-page\.js['"]/);
  assert.match(source,/function loadPolicyExtractionJobPageTools\(\)\{[\s\S]*?import\('\.\/policy-extraction-job-page\.js'\)/);
  const tabLoader=source.slice(source.indexOf('async function loadLocalCustomerTab('),source.indexOf('async function loadLocalCustomerIntakeProgress('));
  assert.match(tabLoader,/const policyTools=tab==='policies'\?await loadPolicyExtractionJobPageTools\(\):null;if\(!isLatest\(\)\)return/);
  assert.match(tabLoader,/policyTools\.validatePolicyExtractionJobPage/);
  const moreLoader=source.slice(source.indexOf('async function loadMoreLocalPolicyDocuments('),source.indexOf('function localPolicyDraftRows('));
  assert.match(moreLoader,/const policyTools=await loadPolicyExtractionJobPageTools\(\);if\(!isCurrent\(\)\)return/);
  assert.match(moreLoader,/policyTools\.validatePolicyExtractionJobPage/);
  const jobLoader=source.slice(source.indexOf('async function loadLocalPolicyExtractionJobs('),source.indexOf('async function loadLocalPolicyExtractionDraftFromJob('));
  assert.match(jobLoader,/const policyTools=await loadPolicyExtractionJobPageTools\(\);if\(!isCurrent\(\)\)return/);
  assert.match(jobLoader,/policyTools\.appendPolicyExtractionJobPage/);
  const draftLoader=source.slice(source.indexOf('async function loadLocalPolicyExtractionDraftFromJob('),source.indexOf('async function requestLocalPolicyExtractionJob('));
  assert.match(draftLoader,/await loadPolicyExtractionJobPageTools\(\);if\(!isCurrentContext\(\)\)return/);
  assert.match(draftLoader,/policyTools\.validatePolicyExtractionDraftDetail/);
});
