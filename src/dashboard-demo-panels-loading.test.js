import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const demo=await readFile(new URL('./full-demo.js',import.meta.url),'utf8');
const view=await readFile(new URL('./dashboard-demo-panels.js',import.meta.url),'utf8');
const copy=await readFile(new URL('./dashboard-demo-panel-copy.js',import.meta.url),'utf8');

test('dashboard demo panels are loaded only on dashboard, admin, and task routes',()=>{
  assert.doesNotMatch(demo,/^import\s+.*dashboard-demo-panels\.js/m);
  assert.match(demo,/import\('\.\/dashboard-demo-panels\.js'\)/);
  assert.match(demo,/if\(\['dashboard','admin','tasks'\]\.includes\(document\.querySelector\('\.screen\.active'\)\?\.id\)\)renderDashboardDemoPanels\(\)/);
  assert.match(demo,/if\(\['dashboard','admin','tasks'\]\.includes\(event\.detail\?\.id\)\)renderDashboardDemoPanels\(\)/);
  assert.match(demo,/if\(!\['dashboard','admin','tasks'\]\.includes\(route\)\)return/);
});

test('dashboard panel loading is route-bound, bilingual, and recoverable after import failure',()=>{
  assert.match(demo,/request===dashboardDemoPanelsRequest&&screen\.isConnected&&document\.querySelector\('\.screen\.active'\)===screen/);
  assert.match(demo,/dashboardDemoPanelsPromise=null;throw error/);
  assert.match(demo,/data-dashboard-demo-panels-load-state/);
  assert.match(demo,/retry\.dataset\.dashboardDemoPanelsRetry/);
  assert.match(demo,/Loading dashboard activity panels/);
  assert.match(demo,/No se pudieron cargar los paneles de actividad/);
});

test('the extracted module retains the guided journey, synthetic scenarios, and activity audit',()=>{
  for(const text of ['journeyTitle','scenariosTitle','changeAudit','taskHistory'])assert.ok(copy.includes(text),`missing translated panel copy: ${text}`);
  assert.match(view,/dashboardDemoPanelCopy\(getLanguage\(\)\)/);
  assert.doesNotMatch(demo,/^import\s+.*dashboard-demo-panel-copy\.js/m,'journey copy must stay out of the main app chunk');
  assert.match(demo,/import\('\.\/guided-claim-journey\.js'\)/,'journey data and copy load only after a user opens a step');
  assert.match(demo,/button\.setAttribute\('aria-busy','true'\)/,'the journey control exposes its deferred loading state');
  assert.match(demo,/No se pudo cargar el recorrido de demostración/,'failed module load gives the user a retryable explanation');
  assert.match(view,/dataset\.journeyStep/);
  assert.match(view,/dataset\.demoScenario/);
  assert.match(copy,/Nada se envía/);
  assert.match(copy,/Nothing is sent/);
  assert.doesNotMatch(view,/\.style\./);
});
