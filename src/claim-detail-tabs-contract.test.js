import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { claimDetailReadCapabilities } from './claim-detail-permissions.js';
import { claimDetailResponseBelongsToClaim } from './claim-detail-response-scope.js';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const permissionsSource = await readFile(new URL('./claim-detail-permissions.js', import.meta.url), 'utf8');
const scopeSource = await readFile(new URL('./claim-detail-response-scope.js', import.meta.url), 'utf8');
const tabsRenderer = source.match(/function renderLocalClaimLinkedDetails\(claim\)\{[\s\S]*?\n\}/)?.[0] ?? '';
const loader = source.match(/async function loadLocalClaimLinkedDetail\(claimId,tab,append=false\)\{[\s\S]*?\n\}/)?.[0] ?? '';
const clickHandler = source.match(/const detailTab=event\.target\.closest\?\.\('\[data-claim-detail-tab\]'\);[\s\S]*?return\}/)?.[0] ?? '';
const expectedTabs = ['tasks', 'documents', 'propertyPolicy', 'mortgages', 'notes', 'activity', 'email', 'phone', 'workflow', 'customFields'];

function sourceKeys(sourceText, expression) {
  const match = sourceText.match(expression);
  assert.ok(match, 'source inventory exists');
  return [...match[1].matchAll(/\['([^']+)'/g)].map((entry) => entry[1]);
}

function objectKeys(sourceText, expression, keyPattern) {
  const match = sourceText.match(expression);
  assert.ok(match, 'source inventory exists');
  return [...match[1].matchAll(keyPattern)].map((entry) => entry[1]);
}

test('every claim dossier tab has a unique accessible button and one selected panel', () => {
  const tabKeys = sourceKeys(source, /const localClaimDetailTabs=\[([\s\S]*?)\];/);
  assert.deepEqual(tabKeys, expectedTabs);
  assert.equal(new Set(tabKeys).size, expectedTabs.length);
  assert.match(tabsRenderer, /setAttribute\('role','tablist'\)/);
  assert.match(tabsRenderer, /setAttribute\('role','tab'\)/);
  assert.match(tabsRenderer, /b\.dataset\.claimDetailTab=key/);
  assert.match(tabsRenderer, /setAttribute\('aria-selected',String\(detail\.tab===key\)\)/);
  assert.match(tabsRenderer, /b\.disabled=!allowed/);
  assert.match(tabsRenderer, /setAttribute\('role','tabpanel'\)/);
});

test('every visible claim dossier tab has an explicit read or create permission rule', () => {
  const permissionKeys = objectKeys(permissionsSource, /const claimDetailAccessRules=Object\.freeze\(\{([\s\S]*?)\n\}\);/, /^\s{2}([A-Za-z]\w*):Object/gm);
  assert.deepEqual(permissionKeys.sort(), [...expectedTabs].sort());
  for (const tab of expectedTabs) assert.ok(claimDetailReadCapabilities(tab).length > 0, `${tab} requires an explicit read capability`);
  assert.match(permissionsSource, /tab!=='mortgages'\|\|accessPolicy\?\.mortgageVisibility==='visible'/);
});

test('each claim dossier tab is loaded from its API or its validated relationship projection', () => {
  const pathKeys = objectKeys(loader, /paths=\{([\s\S]*?)\};\n    if\(tab==='mortgages'/, /(?:^|,)\s*([A-Za-z]\w*):/gm);
  assert.deepEqual(pathKeys.sort(), [...expectedTabs].sort());
  assert.match(loader, /result=await localCustomerRequest\(`\$\{url\.pathname\}\$\{url\.search\}`\)/);
  assert.match(loader, /claimDetailResponseBelongsToClaim\(tab,result\.body,claimId,claimRecord\?\.propertyId\)/);
  assert.match(loader, /if\(tab==='propertyPolicy'\)[\s\S]*?claimPropertyPolicyBelongsToClaim\(body,claimRecord\)/);
  assert.match(scopeSource, /\['tasks',\s*'documents',\s*'notes',\s*'email',\s*'phone'\]\.includes\(tab\)/);
  assert.match(scopeSource, /tab\s*===\s*'mortgages'[\s\S]*?item\.propertyId\s*===\s*propertyId/);
  assert.match(scopeSource, /tab\s*===\s*'activity'[\s\S]*?body\.claimId\s*===\s*claimId/);
  assert.match(scopeSource, /tab\s*===\s*'workflow'[\s\S]*?body\.id\s*===\s*claimId/);
  assert.match(scopeSource, /tab\s*===\s*'customFields'[\s\S]*?body\.entityId\s*===\s*claimId/);
  const responses = {
    tasks: { items: [] }, documents: { items: [] }, notes: { items: [] }, email: { items: [] }, phone: { items: [] },
    activity: { claimId: 'claim-demo-a', items: [] }, workflow: { id: 'claim-demo-a' },
    customFields: { entityType: 'claim', entityId: 'claim-demo-a' }, mortgages: { items: [] }, propertyPolicy: null,
  };
  for (const tab of expectedTabs) assert.equal(claimDetailResponseBelongsToClaim(tab, responses[tab], 'claim-demo-a', 'property-demo-a'), tab !== 'propertyPolicy', `${tab} response scope`);
});

test('claim dossier clicks and keyboard navigation reach the same tab loader', () => {
  assert.match(clickHandler, /loadLocalClaimLinkedDetail\(localCustomerWorkspace\.claimDetail\.claimId,detailTab\.dataset\.claimDetailTab\)/);
  assert.match(source, /customerTabKeyboardTarget\(enabled,\s*current\.dataset\[attribute\],\s*event\.key\)/);
  assert.match(source, /const attribute = current\.hasAttribute\('data-customer-api-tab'\) \? 'customerApiTab' : 'claimDetailTab'/);
  assert.match(tabsRenderer, /id=`claim-detail-tab-\$\{key\}`/);
  assert.match(tabsRenderer, /aria-controls','claim-detail-tabpanel'/);
});

test('claim task rows open their task in the full Tasks workspace and share its status contract', () => {
  assert.match(tabsRenderer, /openTask\.dataset\.claimTaskOpen=item\.id/);
  assert.match(source, /claimTaskStatusOptions\(current\)/);
  assert.match(source, /const claimTaskOpen=event\.target\.closest\?\.\('\[data-claim-task-open\]'\)/);
  assert.match(source, /detailTaskId:taskId,checklistTaskId:''/);
  assert.match(source, /window\.go\?\.\('tasks',claimTaskOpen\)/);
  assert.match(source, /tarea exige checklist para completarse/);
});

test('editing a restricted note without classification authority preserves its classification', () => {
  assert.match(source, /buildClaimNoteFormPayload\(\{title:String\(values\.get\('title'\)\)\.trim\(\),body:String\(values\.get\('body'\)\)\.trim\(\),classification:values\.get\('classification'\)\},\{editing\}\)/);
  assert.match(source, /Clasificación Restringida conservada\. Solo Admin puede cambiarla\./);
  assert.doesNotMatch(source, /classification:String\(values\.get\('classification'\)\|\|'internal'\)\};path=`\/v1\/claims\/\$\{claimId\}\/notes`/);
});
