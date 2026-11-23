import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { redactStaffClientRecordsForDeniedRead } from './staff-client-record-access.js';

const fullDemo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');

const priorRecords = () => ({
  properties: { items: [{ id: 'property-1', addressLine1: 'Synthetic address' }] },
  policies: { items: [{ id: 'policy-1', carrierName: 'Synthetic carrier' }] },
  accessPolicy: { mortgageVisibility: 'visible' },
  policyDocuments: { items: [{ id: 'policy-document-1', fileName: 'synthetic.pdf' }] },
  claimDocuments: { items: [{ id: 'claim-document-1', fileName: 'claim-synthetic.pdf' }] },
});

test('denied client read clears every related record projection', () => {
  const cleared = redactStaffClientRecordsForDeniedRead(priorRecords(), 'clients');
  assert.deepEqual(cleared, {
    properties: null,
    policies: null,
    accessPolicy: null,
    policyDocuments: null,
    claimDocuments: null,
  });
  assert.equal(JSON.stringify(cleared).includes('Synthetic'), false);
});

test('denied document read clears both document lists while retaining authorized client records', () => {
  const prior = priorRecords();
  const cleared = redactStaffClientRecordsForDeniedRead(prior, 'documents');
  assert.deepEqual(cleared.properties, prior.properties);
  assert.deepEqual(cleared.policies, prior.policies);
  assert.deepEqual(cleared.accessPolicy, prior.accessPolicy);
  assert.equal(cleared.policyDocuments, null);
  assert.equal(cleared.claimDocuments, null);
  assert.equal(JSON.stringify(cleared).includes('synthetic.pdf'), false);
});

test('unknown denied read scope fails closed instead of guessing which records to keep', () => {
  assert.throws(() => redactStaffClientRecordsForDeniedRead(priorRecords(), 'activity'), TypeError);
});

test('client profile denial invalidates and clears the complete dossier', () => {
  const profileLoader = fullDemo.slice(fullDemo.indexOf('async function loadStaffClientProfile()'), fullDemo.indexOf('async function loadStaffClientRecords()'));
  assert.match(profileLoader,/staffClaimMutationHelpers\.loadStaffClientProfileWithContext/);
  const profileModule=readFileSync(new URL('./staff-client-profile-edit.js',import.meta.url),'utf8');
  assert.match(profileModule,/context\.clearStaffClientRecords\(\);context\.staffClientProfile=null;context\.staffClientCanRead=false;context\.staffClientCanWrite=false/);
  assert.match(fullDemo, /function redactStaffClientDossierAfterDeniedRead\(message,\{preserveClaimDocumentScope=false\}=\{\}\)\{staffClientGeneration\+\+;clearStaffClientRecords\(\{preserveClaimDocumentScope\}\);staffClientProfile=null;staffClientCanRead=false;staffClientCanWrite=false/);
});

test('denied document reads redact both document projections and draft fields',()=>{
 const module=readFileSync(new URL('./staff-client-dossier.js',import.meta.url),'utf8');
 assert.match(module,/blocked\.add\('policyDocuments'\);blocked\.add\('claimDocuments'\)/);
 assert.match(module,/context\.staffDocumentsRead=false;context\.staffPolicyDrafts=\{\}/);
 assert.match(module,/policyDocuments:null,claimDocuments:null/);
 assert.match(module,/readAccessDenied\(error\)/);
});

test('a refreshed hidden Mortgage policy clears and reloads staff claim projections under the new policy', () => {
  assert.match(fullDemo, /window\.addEventListener\('ocs:capabilities-updated',[\s\S]*?localActiveAccessPolicy\?\.mortgageVisibility!=='visible'[\s\S]*?clearStaffClientRecords\(\);if\(document\.querySelector\('\.screen\.active'\)\?\.id==='claims'&&staffClientProfile\)void loadStaffClientRecords\(\)/);
});

test('denied client record pagination clears all cached pages for the dossier',()=>{
 const module=readFileSync(new URL('./staff-client-dossier.js',import.meta.url),'utf8');
 assert.match(module,/if\(kind==='properties'\|\|kind==='policies'\)/);
 assert.match(module,/context\.redactStaffClientDossierAfterDeniedRead\(error\.message\)/);
 assert.match(fullDemo,/staffClaimMutationHelpers\.loadMoreStaffClientRecordsWithContext/);
});
