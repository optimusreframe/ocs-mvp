import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { communicationRecordsForAgency, scopeCommunicationRecord } from './communication-record-scope.js';

test('legacy communication drafts belong only to the default demo agency', () => {
  const records = [{ id: 'legacy-draft', content: 'synthetic' }];
  assert.deepEqual(communicationRecordsForAgency(records, 'demo', 'demo'), records);
  assert.deepEqual(communicationRecordsForAgency(records, 'agency-a', 'demo'), []);
});

test('agency-scoped communication drafts never appear in another agency and keep their payload on scope', () => {
  const record = scopeCommunicationRecord({ id: 'draft-a', content: 'synthetic', relatedClaim: 'claim-a' }, 'agency-a');
  const records = [record];
  assert.equal(record.agencyId, 'agency-a');
  assert.deepEqual(communicationRecordsForAgency(records, 'agency-a', 'demo'), [record]);
  assert.deepEqual(communicationRecordsForAgency(records, 'agency-b', 'demo'), []);
  assert.equal(scopeCommunicationRecord({ id: 'invalid' }, ''), null);
});

test('email, approvals, claim dossier, metrics, CRUD and dashboard journey use the active agency projection', async () => {
  const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const dashboard = await readFile(new URL('./dashboard-demo-panels.js', import.meta.url), 'utf8');
  assert.match(demo, /function communicationsForActiveAgency\(\)\{const agencyId=activeCommunicationMatchAgencyId\(\);const legacyDefault=.*?return communicationRecordsForAgency\(state\.communications,agencyId,legacyDefault\)\}/);
  assert.match(demo, /makeRecordPanel\('email',[\s\S]*?communicationsForActiveAgency\(\)/);
  assert.match(demo, /makeRecordPanel\('approvals',[\s\S]*?communicationsForActiveAgency\(\)/);
  assert.match(demo, /function emailWorkspaceViewContext\(\)\{return \{state:\{\.\.\.state,\.\.\.activeEmailThreadFlags\(\),communications:communicationsForActiveAgency\(\)\}/);
  assert.match(demo, /const collectionFor = \(kind\) => kind==='communication'\?communicationsForActiveAgency\(\)/);
  assert.match(demo, /createDashboardDemoPanels\(\{state,getCommunications:communicationsForActiveAgency,getActivities:activityForActiveAgency\}\)/);
  assert.match(dashboard, /getCommunications\(\)\.some\(\(item\) => item\.relatedClaim === claimId/);
  assert.match(dashboard, /const activities=getActivities\(\)/);
  assert.match(demo, /function logCommunicationActivity\(type,label,itemId\)\{logActivity\(type,label,itemId,activeCommunicationMatchAgencyId\(\)\)\}/);
  assert.match(demo, /function activityForActiveAgency\(\)\{return \(state\.activity\|\|\[\]\)\.filter\(item=>\(item\.agencyId\|\|DEMO_AGENCY_ID\)===activeCommunicationMatchAgencyId\(\)\)\}/);
  assert.match(demo, /function saveLocalDemoCommunication\(record\)\{const scoped=scopeCommunicationRecord\(record,activeCommunicationMatchAgencyId\(\)\);if\(!scoped\)return null;state\.communications\|\|=\[\];state\.communications\.unshift\(scoped\);return scoped\}/);
  assert.doesNotMatch(demo, /state\.communications\.unshift\(record\)/);
});

test('phone association writes recheck actor, role, agency, and read/write capabilities around both requests', async () => {
  const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const writer = demo.match(/async function persistLocalPhoneMatch\([\s\S]*?\n\}\n\nasync function saveLocalPhoneMatch/)?.[0] || '';
  assert.notEqual(writer, '');
  assert.match(writer, /const agencyId=activeCommunicationMatchAgencyId\(\);const role=state\.roleDemo/);
  assert.match(writer, /readDecision===localApiCapabilityDecision\('claims\.read'\).*writeDecision===localApiCapabilityDecision\('claims\.write'\)/);
  assert.match(writer, /const current=await localCustomerRequest\([\s\S]*?if\(!isCurrent\(\)\)throw new Error/);
  assert.match(writer, /const result=await localCustomerRequest\([\s\S]*?reconcileCommunicationMatchMutation\(\{/);
  assert.match(writer, /expectedAgencyId:agencyId,currentAgencyId:activeCommunicationMatchAgencyId\(\),isCurrent/);
});
