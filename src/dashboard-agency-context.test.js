import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const demo = readFileSync(resolve(root, 'src/full-demo.js'), 'utf8');

test('dashboard cache key includes actor, role, agency, capabilities, and access policy', () => {
  assert.match(demo, /function currentLocalDashboardAgencyContext\(\)\{[\s\S]*?actor:localApiDemoActor\(\),role:state\.roleDemo,agencyId:staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID[\s\S]*?capabilities:capabilities\.map\(capability=>`\$\{capability\}:\$\{localApiCapabilityDecision\(capability\)\}`\),accessPolicy:localActiveAccessPolicy/);
  assert.match(demo, /const capabilities=\['claims\.read','tasks\.read','activity\.read','email\.intake\.read'\]/);
});

test('dashboard context changes invalidate both summary and queue snapshots and requests', () => {
  assert.match(demo, /function syncLocalDashboardAgencyContext\(\)\{[\s\S]*?localDashboardSummary\.request\+\+;Object\.assign\(localDashboardSummary,\{actor:'',busy:false,error:'',loaded:false,data:null\}\);\s*localDashboardQueue\.request\+\+;Object\.assign\(localDashboardQueue,\{actor:'',items:\[\],nextCursor:null,busy:false,error:'',loaded:false\}\)/);
  assert.match(demo, /function renderLocalDashboardSummary\(\)\{\s*if\(!import\.meta\.env\.DEV\)return;\s*syncLocalDashboardAgencyContext\(\)/);
  assert.match(demo, /function renderLocalDashboardQueue\(\)\{\s*if\(!import\.meta\.env\.DEV\)return;\s*syncLocalDashboardAgencyContext\(\)/);
});

test('dashboard summary and claim queue discard stale agency responses in success, error, and finally paths', () => {
  const summaryStart = demo.indexOf('async function loadLocalDashboardSummary(');
  const summaryEnd = demo.indexOf('\n}\n\nconst localCustomerTabs', summaryStart);
  const summary = demo.slice(summaryStart, summaryEnd);
  const queueStart = demo.indexOf('async function loadLocalDashboardQueue(');
  const queueEnd = demo.indexOf('\n}\n\nfunction renderLocalEmailClassificationSummary', queueStart);
  const queue = demo.slice(queueStart, queueEnd);
  for (const [name, body] of [['summary', summary], ['queue', queue]]) {
    assert.ok(body, `${name} loader exists`);
    assert.match(body, /syncLocalDashboardAgencyContext\(\)/);
    assert.match(body, /context===localDashboardAgencyContext&&context===currentLocalDashboardAgencyContext\(\)/);
    assert.match(body, /if\(!isCurrent\(\)\)return/);
    assert.match(body, /finally\{if\(isCurrent\(\)\)/);
  }
  assert.match(queue, /query\.set\('cursor',localDashboardQueue\.nextCursor\)/);
  assert.match(queue, /if\(readAccessDenied\(error\)\)/);
});
