import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const api = source('../server/app.js');
const ui = source('./full-demo.js');
const contract = source('../tasks/contracts/ocs-core-api-draft.yaml');

test('synthetic inbox associations paginate with scope-bound cursors and visible continuation controls', () => {
  assert.match(api, /app\.get\('\/v1\/email-matches',\{schema:\{querystring:object\(\{cursor:\{type:'string',maxLength:500\},limit:\{type:'integer',minimum:1,maximum:100,default:50\},claimId:uuid\}\),response:\{200:emailClaimMatchPageResponseSchema\}\}\}/);
  assert.match(api, /decodeBoundCursor\(request,request\.query\.cursor,\['sourceMessageId'\],filters\)/);
  assert.match(api, /request\.actor\.agencyId,request\.actor\.id,request\.actor\.membershipId,request\.actor\.role,claimScope/);
  assert.match(ui, /appendCursorPage\(\{items:localEmailMatchRecords\.items,nextCursor:cursor\},result\.body\)/);
  assert.match(ui, /data-local-email-match-more/);
  assert.match(ui, /data-local-email-match-retry/);
  assert.match(ui, /roleSwitcher'\)return;localEmailMatchRecords\.request\+\+;[\s\S]*?delete state\.emailMatches\[title\]/);
  assert.match(contract, /EmailClaimMatchPage:[\s\S]*required: \[items, nextCursor\]/);
});

test('email match loads are fenced and cleared when claims.read or agency context changes', () => {
  const loader = ui.match(/async function loadLocalEmailMatchRecords\([\s\S]*?\n\}\n\nasync function loadLocalPhoneMatchRecords/)?.[0] ?? '';
  assert.notEqual(loader, '', 'email match loader should exist');
  assert.match(loader, /const context=`\$\{actor\}\|\$\{staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID\}\|claims\.read:\$\{localApiCapabilityDecision\('claims\.read'\)\}`/);
  assert.match(loader, /context!==`\$\{localApiDemoActor\(\)\}\|\$\{staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID\}\|claims\.read:\$\{localApiCapabilityDecision\('claims\.read'\)\}`/);
  assert.match(loader, /!localApiHasCapability\('claims\.read'\)/);
  const capabilityListener = ui.match(/window\.addEventListener\('ocs:capabilities-updated',(\(\)|event)=>\{[\s\S]*?\n  \}\);/)?.[0] ?? '';
  assert.notEqual(capabilityListener, '', 'capability listener should exist');
  assert.match(capabilityListener, /localEmailMatchRecords\.request\+\+/);
  assert.match(capabilityListener, /localEmailMatchRecords\.items=\[\];localEmailMatchRecords\.nextCursor=null/);
  assert.match(capabilityListener, /delete state\.emailMatches\[title\]/);
});

test('email match writes recheck actor, agency, and read/write permissions after each request', () => {
  const writer = ui.match(/async function saveLocalEmailClaimMatch\([\s\S]*?\n\}\n\nfunction emailClaimMatchLabel/)?.[0] ?? '';
  assert.notEqual(writer, '', 'email match writer should exist');
  assert.match(writer, /const context=`\$\{actor\}\|\$\{agencyId\}\|claims\.read:\$\{localApiCapabilityDecision\('claims\.read'\)\}\|claims\.write:\$\{localApiCapabilityDecision\('claims\.write'\)\}`/);
  assert.match(writer, /context===`\$\{localApiDemoActor\(\)\}\|\$\{staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID\}\|claims\.read:/);
  assert.match(writer, /localApiHasCapability\('claims\.read'\)\s*&&\s*localApiCanWrite\('claims\.write'\)/);
  assert.match(writer, /await localCustomerRequest\(`\/v1\/email-matches\/\$\{sourceMessageId\}`[\s\S]*?if\(!isCurrent\(\)\)return;[\s\S]*?await localCustomerRequest\(`\/v1\/email-matches\/\$\{sourceMessageId\}`[\s\S]*?reconcileCommunicationMatchMutation\(\{[\s\S]*?localEmailMatchRecords\.items=/);
});

test('returning to Email refreshes associations changed from the integration inbox', () => {
  assert.match(ui, /document\.addEventListener\('ocs:screen-change',event=>\{[\s\S]*?if\(event\.detail\?\.id==='email'\)void loadLocalEmailMatchRecords\(\{refresh:true\}\)/);
  assert.match(ui, /if\(active==='integrations'\)localIntegrationInboxWorkspace\?\.activate\(\)/);
});

test('claim choices for email matching are invalidated and removed when context or capabilities change', () => {
  const loader = ui.match(/async function loadEmailClaimMatchChoices\([\s\S]*?\n\}\n\nfunction openEmailClaimMatchDialog/)?.[0] ?? '';
  assert.notEqual(loader, '', 'claim choice loader should exist');
  assert.match(loader, /const agencyId=staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID/);
  assert.match(loader, /const context=`\$\{actor\}\|\$\{agencyId\}\|claims\.read:\$\{localApiCapabilityDecision\('claims\.read'\)\}\|claims\.write:\$\{localApiCapabilityDecision\('claims\.write'\)\}`/);
  assert.match(loader, /localApiCanWrite\('claims\.write'\)/);
  const capabilityListener = ui.match(/window\.addEventListener\('ocs:capabilities-updated',(\(\)|event)=>\{[\s\S]*?\n  \}\);/)?.[0] ?? '';
  assert.match(capabilityListener, /localEmailMatchClaims\.request\+\+;localEmailMatchClaims\.actor='';localEmailMatchClaims\.items=\[\];localEmailMatchClaims\.cursor='';localEmailMatchClaims\.hasMore=false;localEmailMatchClaims\.busy=false/);
  assert.match(capabilityListener, /modalback[\s\S]*?formAction[\s\S]*?localApiCanWrite\('claims\.write'\)/);
  const roleListener = ui.match(/document\.addEventListener\('change',event=>\{if\(event\.target\?\.id!=='roleSwitcher'\)return;([\s\S]*?)\},true\);/)?.[0] ?? '';
  assert.match(roleListener, /localEmailMatchClaims\.request\+\+;localEmailMatchClaims\.actor='';localEmailMatchClaims\.items=\[\];localEmailMatchClaims\.cursor='';localEmailMatchClaims\.hasMore=false;localEmailMatchClaims\.busy=false/);
  assert.match(roleListener, /modal\.classList\.remove\('show'\);body\.replaceChildren\(\);delete body\.dataset\.formAction/);
});
