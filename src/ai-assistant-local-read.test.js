import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import test from 'node:test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const demo = readFileSync(resolve(root, 'src/full-demo.js'), 'utf8');
const aiMessagesView = readFileSync(resolve(root, 'src/ai-messages-view.js'), 'utf8');

test('OCS Assistant reads one permission-checked page through the same-origin local API only in development', () => {
  const prompt = demo.match(/async function runAiPrompt\(button\)[\s\S]*?\nasync function createLocalAiApprovalDraft/)?.[0] || '';
  assert.match(prompt, /classifyAssistantDemoQueryTarget/);
  assert.match(prompt, /classifyAssistantDemoQueryFilters/);
  assert.match(prompt, /answerAssistantDemoReadQuery/);
  assert.match(prompt, /actionScope==='search'&&import\.meta\.env\.DEV&&localApiDemoActor\(\)/);
  assert.match(prompt, /localApiHasCapability\(capability\)/);
  assert.match(prompt, /localCustomerRequest\(`\$\{paths\[target\]\}\?\$\{params\}`,\{\},actor\)/);
  assert.match(prompt, /tasks:'\/v1\/tasks',claims:'\/v1\/claims',clients:'\/v1\/clients',documents:'\/v1\/documents'/);
  assert.match(prompt, /documents:'documents\.read'/);
  assert.match(prompt, /calendar:'\/v1\/calendar\/events',approvals:'\/v1\/approvals'/);
  assert.match(prompt, /calendar:'calendar\.read',approvals:'approvals\.read'/);
  assert.match(prompt, /if\(target==='calendar'\)[\s\S]*params\.set\('from',dateKey\(from\)\);params\.set\('to',dateKey\(to\)\)/);
  assert.doesNotMatch(prompt, /fetch\(['"]https?:/);
});

test('local assistant read results are bound to the active role and agency before display', () => {
  assert.match(aiMessagesView, /message\.readSource !== 'local_api' \|\| \(message\.readContext\?\.role === state\.roleDemo && message\.readContext\?\.agencyId === \(staffAuthSession\.snapshot\.selectedAgency\?\.agencyId \|\| 'demo'\)\)/);
  assert.match(demo, /readSource:'local_api',readContext/);
  assert.match(demo, /actor!==localApiDemoActor\(\)\|\|role!==state\.roleDemo\|\|agencyId!==/);
  assert.match(demo, /readContext=\{role,agencyId,target\}/);
  assert.match(aiMessagesView, /readContext\?\.target==='documents'&&localApiHasCapability\('documents\.read'\)/);
  assert.match(aiMessagesView, /readContext\?\.target==='calendar'&&localApiHasCapability\('calendar\.read'\)/);
  assert.match(aiMessagesView, /readContext\?\.target==='approvals'&&localApiHasCapability\('approvals\.read'\)/);
});

