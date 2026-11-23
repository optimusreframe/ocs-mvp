import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source=await readFile(new URL('./full-demo.js',import.meta.url),'utf8');
const render=source.match(/function renderLocalAutomationRules\(\)\s*\{([\s\S]*?)\nasync function loadLocalAutomationRules/)?.[1]??'';
const automationDemo=await readFile(new URL('./automation-browser-demo-view.js',import.meta.url),'utf8');
const css=await readFile(new URL('./full-demo.css',import.meta.url),'utf8');

test('automation starters are role-gated, editable drafts with explicit scheduler and delivery limits',()=>{
  assert.match(render,/if\(!localApiHasCapability\('automations\.manage'\)\)[\s\S]*?return\}\s*const starterPanel=/);
  assert.match(render,/Plantillas de inicio/);
  assert.match(render,/Propuestas OCS editables para eventos compatibles/);
  assert.match(render,/Las demoras generan propuestas locales para revisión humana; no envían comunicaciones ni contactan servicios externos/);
  assert.match(render,/createAutomationDraftFromStarter\(template\.id/);
  assert.match(render,/localAutomationWorkspace\.editing=draft/);
  assert.match(render,/Usar como borrador/);
  assert.doesNotMatch(render,/status:'active'|status="active"/);
});

test('starter cards use a wrapping responsive grid without a nested scroll container',()=>{
  assert.match(css,/\.automation-starter-grid\{display:grid;grid-template-columns:repeat\(auto-fit,minmax\(min\(100%,230px\),1fr\)\)/);
  assert.match(css,/\.automation-starter-grid>\.card\{margin:0;min-width:0\}/);
  assert.doesNotMatch(css,/\.automation-starter-grid\s*\{[^}]*overflow\s*:/);
});

test('API rule history is permission-gated and rollback creates a confirmed draft revision',()=>{
  assert.match(render,/Ver historial de versiones/);
  assert.match(source,/\/v1\/agency\/automation-rules\/\$\{ruleId\}\/versions\?limit=50/);
  assert.match(source,/\/versions\/\$\{version\.version\}\/rollback/);
  assert.match(render,/Restaurar como borrador/);
  assert.match(source,/La regla no quedará activa/);
  assert.match(source,/if-match.*rule\.version/);
  assert.match(source,/idempotency-key/);
  assert.match(render,/automations\.manage/);
  assert.match(css,/\.automation-rule-version-row\{display:flex;[^}]*flex-wrap:wrap/);
  assert.doesNotMatch(css,/\.automation-rule-version-history\s*\{[^}]*overflow\s*:/);
});

test('automation editor exposes multi-value phase exclusion as a backend-validated condition',()=>{
  assert.match(source,/not_in/);
  assert.match(source,/no está en · excluir fases/);
  assert.match(`${source}\n${automationDemo}`,/Separa listas con comas; not_in excluye las fases indicadas en este evento/);
});

test('scheduled proposal history is selectable, permission-gated, paginated, and limited to transition metadata',()=>{
  assert.match(render,/Historial de la propuesta/);
  assert.match(render,/Elegir propuesta para consultar el historial/);
  assert.match(source,/function loadLocalAutomationScheduledActionHistory\(actionId,append=false\)/);
  assert.match(source,/automation-scheduled-actions\/\$\{actionId\}\/events/);
  assert.match(source,/scheduledHistoryCursorById\[actionId\]/);
  assert.match(source,/No incluye contenido de acciones ni datos de clientes/);
  assert.match(source,/event\.eventType/);
  assert.match(source,/event\.priorStatus/);
  assert.match(render,/Esta propuesta aún no tiene transiciones registradas/);
  assert.doesNotMatch(source.match(/async function loadLocalAutomationScheduledActionHistory[\s\S]*?\nasync function loadLocalAutomationRuleVersions/)?.[0]??'',/eventData|claimId|actorId/);
});

test('scheduler health shows aggregate-only counts, explains stale lease threshold, and avoids claiming worker liveness',()=>{
  assert.match(render,/Salud de la cola/);
  assert.match(render,/Vencidas sin transición/);
  assert.match(render,/Lease vencido: más de 5 minutos/);
  assert.match(render,/No indica que un worker esté activo/);
  assert.match(source,/function loadLocalAutomationSchedulerMetrics\(\)/);
  assert.match(source,/automation-scheduler\/metrics/);
  assert.match(source,/scheduledMetricsActor/);
  assert.match(css,/\.automation-scheduler-metrics\{display:grid;grid-template-columns:repeat\(auto-fit/);
  assert.doesNotMatch(css,/\.automation-scheduler-metrics\s*\{[^}]*overflow\s*:/);
});

test('automation workspace distinguishes delayed event enqueueing from a separately started local worker',()=>{
  assert.match(render,/encolado de propuestas demoradas; el worker local se inicia por separado/);
  assert.match(render,/eventos compatibles pueden encolar propuestas demoradas/);
  assert.match(render,/El worker de QA se inicia por separado y solo crea borradores para revisión humana/);
  assert.doesNotMatch(render,/no hay scheduler, escucha de eventos ni envío a servicios reales/);
});

test('actor-bound automation snapshots are cleared before rendering another actor workspace',async()=>{
  assert.match(source,/import \{ clearAutomationActorState, clearAutomationContextState, denyAutomationWorkspaceAccess \} from '\.\/automation-actor-state\.js'/);
  assert.match(render,/clearAutomationActorState\(localAutomationWorkspace,localApiDemoActor\(\)\)/);
  assert.match(render,/clearAutomationContextState\(localAutomationWorkspace,context\)/);
  const scopeState=await readFile(new URL('./automation-actor-state.js',import.meta.url),'utf8');
  assert.match(scopeState,/scheduledActions:\s*\[\]/);
  assert.match(scopeState,/scheduledHistoryById:\s*\{\}/);
  assert.match(scopeState,/scheduledMetrics:\s*null/);
  assert.match(source,/if\(localApiDemoActor\(\)!==actor\)return/);
});
