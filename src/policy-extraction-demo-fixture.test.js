import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { populateSyntheticPolicyCandidates, SYNTHETIC_POLICY_EXTRACTION_CANDIDATES } from './policy-extraction-demo-fixture.js';
import { validatePolicyExtractionCandidates } from '../packages/ocs-domain/src/policy-extraction.js';

test('synthetic policy extraction fixture is fictional, complete, and stable',()=>{
  assert.deepEqual(Object.keys(SYNTHETIC_POLICY_EXTRACTION_CANDIDATES).sort(),['claim','client','mortgage','policy','property']);
  assert.equal(SYNTHETIC_POLICY_EXTRACTION_CANDIDATES.client.email.value,'taylor@example.invalid');
  assert.match(SYNTHETIC_POLICY_EXTRACTION_CANDIDATES.policy.policyNumber.value,/^OCS-DEMO-/);
  assert.deepEqual(validatePolicyExtractionCandidates(SYNTHETIC_POLICY_EXTRACTION_CANDIDATES),SYNTHETIC_POLICY_EXTRACTION_CANDIDATES);
  for(const group of Object.values(SYNTHETIC_POLICY_EXTRACTION_CANDIDATES))for(const field of Object.values(group)){
    assert.equal(typeof field.value,'string');assert.equal(field.confidence,0.98);assert.equal(field.sourcePage,1);
  }
});

test('synthetic candidate prefill edits only the matching fields and sets confidence and page',()=>{
  const values=[];
  const inputs=Object.entries(SYNTHETIC_POLICY_EXTRACTION_CANDIDATES).flatMap(([group,fields])=>Object.entries(fields).map(([name,entry])=>{
    const row={confidence:{value:''},page:{value:''},querySelector(selector){return selector==='[name="confidence"]'?this.confidence:selector==='[name="sourcePage"]'?this.page:null}};
    const input={dataset:{candidateGroup:group,candidateName:name},value:'',closest:()=>row,row};values.push(input);return input;
  }));
  const populated=populateSyntheticPolicyCandidates({querySelectorAll:selector=>selector==='[data-candidate-group]'?inputs:[]});
  assert.equal(populated,16);
  for(const input of values){
    const expected=SYNTHETIC_POLICY_EXTRACTION_CANDIDATES[input.dataset.candidateGroup][input.dataset.candidateName];
    assert.equal(input.value,expected.value);assert.equal(input.row.confidence.value,'0.98');assert.equal(input.row.page.value,'1');
  }
});

test('policy candidate form labels the sample synthetic and never reads file bytes or calls a model',()=>{
  const source=readFileSync(new URL('./full-demo.js',import.meta.url),'utf8');
  assert.ok(source.includes('Precargar ejemplo sintético'));
  assert.ok(source.includes('estos valores son ficticios; no se leyeron bytes del PDF ni se llamó a IA'));
  assert.ok(source.includes("import('./policy-extraction-demo-fixture.js').then(({populateSyntheticPolicyCandidates})=>{if(!isCurrent())return;const populated=populateSyntheticPolicyCandidates(form)"));
  assert.ok(source.includes("const isCurrent=()=>form.isConnected&&document.querySelector('.screen.active')?.id==='customer'&&localCustomerWorkspace.tab==='policies'"));
  assert.equal(/candidate.*(?:uploadFile|arrayBuffer\(\))/i.test(source),false);
});
