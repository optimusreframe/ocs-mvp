import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveDemoTaskStatus } from './task-demo-status.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const demo = readFileSync(resolve(root, 'src/full-demo.js'), 'utf8');
const adminSettingsView = readFileSync(resolve(root, 'src/admin-settings-view.js'), 'utf8');
const demoCss = readFileSync(resolve(root, 'src/full-demo.css'), 'utf8');
const workflowStudioView = readFileSync(resolve(root, 'src/workflow-studio-view.js'), 'utf8');
const automationBrowserDemoView = readFileSync(resolve(root, 'src/automation-browser-demo-view.js'), 'utf8');
const automationRunEngine = readFileSync(resolve(root, 'src/automation-run-engine.js'), 'utf8');
const automationTaskProposal = readFileSync(resolve(root, 'src/automation-task-proposal.js'), 'utf8');
const html = readFileSync(resolve(root, 'index.html'), 'utf8');

test('task browser demo is explicitly entered and remains behind demo task permissions', () => {
  assert.match(demo, /dataset\.browserTaskAction='enter'/);
  assert.match(demo, /if\(!localApiHasCapability\('tasks\.read'\)\|\|!localApiCanWrite\('tasks\.write'\)\)\{toast\('Tu rol demo requiere tasks\.read y tasks\.write para usar el editor local\.'/);
  assert.match(demo, /if\(localTasksIndex\.browserDemo\)\{if\(!localApiHasCapability\('tasks\.read'\)\|\|!localApiCanWrite\('tasks\.write'\)\)/);
});

test('offline Admin capability bootstrap refreshes Tasks after auth becomes the local demo', () => {
  assert.match(demo, /if\(staffAuthSession\.snapshot\.mode==='demo'&&role==='Admin'\)\{[\s\S]*?if\(document\.querySelector\('\.screen\.active'\)\?\.id==='tasks'\)\{renderLocalTasksIndex\(\);if\(localApiCapabilityDecision\('tasks\.read'\)==='allowed'&&\(!localTasksIndex\.loaded\|\|localTasksIndex\.actor!==localApiDemoActor\(\)\)\)void loadLocalTasksIndex\(\)\}/);
});

test('task browser demo supports local CRUD, filters, confirmation, and localStorage persistence', () => {
  assert.match(readFileSync(resolve(root, 'src/task-demo-storage.js'), 'utf8'), /const STORAGE_KEY = 'ocs\.browser-demo\.tasks\.v1'/);
  assert.match(demo, /readTaskDemoBucket\(localStorage,taskDemoAgencyId\(\)\)/);
  assert.match(demo, /writeTaskDemoBucket\(localStorage,taskDemoAgencyId\(\),items\)/);
  assert.match(demo, /data-browser-task-editor/);
  assert.match(demo, /data-browser-task-filter/);
  assert.match(demo, /¿Eliminar la tarea ficticia/);
  assert.match(demo, /Tareas · Demo local/);
  assert.match(demo, /No se envían a la API ni a servicios externos/);
  for(const label of ['Bloqueada','Cancelada','Todas'])assert.ok(demo.includes(label),`task demo exposes lifecycle state ${label}`);
  assert.match(demo,/\['open','Abierta'\],\['in_progress','En progreso'\],\['blocked','Bloqueada'\],\['done','Completada'\],\['cancelled','Cancelada'\]/);
  assert.match(demo,/for\(const \[value,label\] of \[\['open','Abierta'\],\['in_progress','En progreso'\],\['blocked','Bloqueada'\],\['done','Completada'\],\['cancelled','Cancelada'\]\]\)\{const items=visible\.filter/);
  assert.match(demo,/\['list','Lista'\],\['kanban','Kanban'\]/);
  assert.match(demo,/button\.dataset\.browserTaskView=value;button\.setAttribute\('aria-pressed',String\(localTasksIndex\.status===value\)\)/);
});

test('browser task demo is tenant-scoped and clears its in-memory snapshot on authorization context changes', () => {
  assert.match(demo, /function taskDemoAgencyId\(\)\{return staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID\}/);
  assert.match(demo, /browserDemo:false,browserItems:\[\],browserDetailId:'',browserStorageBlocked:false/);
  assert.match(demo, /Las tareas demo anteriores no tienen una agencia identificable/);
  assert.match(demo, /if\(localTasksIndex\.browserStorageBlocked\)throw new Error\('Restablecer la demo antes de guardar tareas\.'/);
  assert.match(demo, /if\(action==='enter'\)\{[\s\S]*?localTasksIndex\.error='';localTasksIndex\.browserStorageBlocked=false;localTasksIndex\.browserItems=readBrowserDemoTasks\(\);localTasksIndex\.browserDemo=true;localTasksIndex\.form='';localTasksIndex\.browserDraft=null;renderLocalTasksIndex\(\)/);
});

test('task demo commits every mutation atomically and restores typed fields after storage failures', () => {
  assert.match(demo, /function saveBrowserDemoTasks\(items=localTasksIndex\.browserItems\)/);
  assert.match(demo, /import \{ commitTaskDemoSnapshot, readTaskDemoBucket, writeTaskDemoBucket \} from '\.\/task-demo-storage\.js'/);
  const editor = demo.match(/function saveBrowserDemoTaskEditor\(form\)\{[\s\S]*?\n  \}/)?.[0] || '';
  assert.match(editor, /browserDraft=Object\.fromEntries\(\[\.\.\.values\]/);
  assert.match(editor, /commitTaskDemoSnapshot\(before,next,snapshot=>saveBrowserDemoTasks\(snapshot\)\)/);
  assert.match(editor, /if\(!commit\.persisted\)\{renderLocalTasksIndex\(\);return\}/);
  assert.match(editor, /browserDraft=null;localTasksIndex\.error='';localTasksIndex\.message='Tarea guardada/);
  const renderer = demo.match(/function renderBrowserDemoTasks\(panel\)\{[\s\S]*?\n  \}/)?.[0] || '';
  assert.match(renderer, /const draft=localTasksIndex\.browserDraft/);
  for (const field of ['title','claimRef','status','dueDate']) assert.match(renderer, new RegExp(`draft\\?\\.${field}\\?\\?`));
  assert.match(demo, /const commit=commitTaskDemoSnapshot\(before,next,snapshot=>saveBrowserDemoTasks\(snapshot\)\);localTasksIndex\.browserItems=commit\.items;if\(!commit\.persisted\)/);
  assert.match(demo, /if\(active==='tasks'\)\{[\s\S]*?localTasksIndex\.loaded=false;if\(!validIntent&&!pending\)\{localTasksIndex\.form='';localTasksIndex\.editing=null;localTasksIndex\.browserDraft=null/);
  assert.match(demo, /localTasksIndex\.browserDemo=false;localTasksIndex\.form='';localTasksIndex\.browserDraft=null/);
});

test('task and calendar browser-demo writes keep storage failures visible across routes', () => {
  assert.match(demo, /function readBrowserDemoTasks\(\)\{try\{const result=readTaskDemoBucket\(localStorage,taskDemoAgencyId\(\)\);[\s\S]*?markLocalPersistenceFailure\('tasks'\)/);
  assert.match(demo, /function readBrowserDemoCalendar\(\)\{try\{const result=readCalendarDemoBucket\(localStorage,taskDemoAgencyId\(\)\);[\s\S]*?markLocalPersistenceFailure\('calendar'\)/);
  assert.match(demo, /function saveBrowserDemoTasks\(items=localTasksIndex\.browserItems\)\{try\{if\(localTasksIndex\.browserStorageBlocked\)throw new Error\('Restablecer la demo antes de guardar tareas\.'\);writeTaskDemoBucket\(localStorage,taskDemoAgencyId\(\),items\);[\s\S]*?markLocalPersistenceFailure\('tasks'\);return false\}\}/);
  assert.match(demo, /function saveBrowserDemoCalendar\(items=localCalendarEvents\.browserItems\)\{try\{if\(localCalendarEvents\.browserStorageBlocked\)throw new Error\('Restablece la agenda demo antes de guardar eventos\.'\);writeCalendarDemoBucket\(localStorage,taskDemoAgencyId\(\),items\);[\s\S]*?markLocalPersistenceFailure\('calendar'\);return false\}\}/);
  assert.match(demo, /function renderDemoStatePersistenceNotice\(\)[\s\S]*?OCS could not read or save some local demo data/);
  assert.match(demo, /if\(action==='cancel'&&item\)\{[\s\S]*?commitCalendarDemoSnapshot\(current,next,items=>saveBrowserDemoCalendar\(items\)\)/);
  assert.match(demo, /if\(action==='delete'&&item\)\{[\s\S]*?commitCalendarDemoSnapshot\(current,next,items=>saveBrowserDemoCalendar\(items\)\)/);
});

test('task and calendar API workspaces invalidate snapshots when agency or access scope changes', () => {
  assert.match(demo, /function currentLocalTasksAgencyContext\(\)\{[\s\S]*?agencyId:staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID[\s\S]*?capabilities:capabilities\.map\(capability=>`\$\{capability\}:\$\{localApiCapabilityDecision\(capability\)\}`\)[\s\S]*?accessPolicy:localActiveAccessPolicy/);
  assert.match(demo, /function syncLocalTasksAgencyContext\(\)\{[\s\S]*?if\(!previous\)return false;\s*clearLocalTasksForAuthorizationChange\(\);\s*return true/);
  assert.match(demo, /function captureLocalTaskAuthContext\(\)\{[\s\S]*?currentLocalTasksAgencyContext\(\)===agencyContext/);
  assert.match(demo, /function captureLocalCalendarAuthContext\(\)\{[\s\S]*?currentLocalTasksAgencyContext\(\)===agencyContext/);
  assert.match(demo, /loadLocalTasksIndex=async function\(append=false\)\{\s*syncLocalTasksAgencyContext\(\);const agencyContext=localTasksAgencyContext[\s\S]*?currentLocalTasksAgencyContext\(\)===agencyContext/);
  assert.match(demo, /renderLocalTasksIndex=function\(\)\{\s*const agencyChanged=syncLocalTasksAgencyContext\(\);[\s\S]*?loadLocalTasksIndex\(\)/);
  assert.match(demo, /async function loadLocalCalendarSettings\(\)\{\s*syncLocalTasksAgencyContext\(\)/);
  assert.match(demo, /async function loadLocalTaskCalendar\(append=false\)\{\s*syncLocalTasksAgencyContext\(\)/);
  assert.match(demo, /async function loadLocalCalendarEvents\(append=false\)\{\s*syncLocalTasksAgencyContext\(\)/);
  assert.match(demo, /function renderLocalTaskCalendar\(\)\{\s*const agencyChanged=syncLocalTasksAgencyContext\(\)/);
  assert.match(demo, /function clearLocalTasksForAuthorizationChange\(\)\{[\s\S]*?localTaskCalendar\.request\+\+[\s\S]*?localCalendarEvents\.request\+\+;localCalendarEvents\.mutation\+\+/);
  assert.match(demo, /if\(localTasksIndex\.browserDemo\)/);
  assert.match(demo, /if\(localCalendarEvents\.browserDemo\)/);
});

test('automation, workflow and retention demo stores surface corrupt or unavailable browser storage', () => {
  assert.match(demo, /function readBrowserDemoAutomations\(\)\{try\{const value=readAutomationBrowserDemo\(localStorage,localBrowserDemoAgencyId\(\)\);[\s\S]*?markLocalPersistenceFailure\('automations'\)/);
  assert.match(demo, /function readBrowserDemoWorkflows\(\)\{try\{const value=readWorkflowBrowserDemo\(localStorage,localBrowserDemoAgencyId\(\)\);[\s\S]*?markLocalPersistenceFailure\('workflows'\)/);
  assert.match(demo, /function localBrowserDemoContext\(area\)\{return `\$\{area\}\\?\|\$\{localBrowserDemoAgencyId\(\)\}/);
  assert.match(demo, /function resetBrowserDemoAutomations\(\)\{try\{resetAutomationBrowserDemo\(localStorage,localBrowserDemoAgencyId\(\)\)/);
  assert.match(demo, /function resetBrowserDemoWorkflows\(\)\{try\{resetWorkflowBrowserDemo\(localStorage,localBrowserDemoAgencyId\(\)\)/);
  assert.match(demo, /function readBrowserRetentionHolds\(\)\{try\{const result=readRetentionHoldDemoBucket\(localStorage,retentionHoldDemoAgencyId\(\)\);[\s\S]*?markLocalPersistenceFailure\('retention-holds'\)/);
  assert.match(demo, /function writeBrowserRetentionHolds\(items\)\{try\{writeRetentionHoldDemoBucket\(localStorage,retentionHoldDemoAgencyId\(\),items\);[\s\S]*?markLocalPersistenceFailure\('retention-holds'\);return false\}\}/);
  assert.match(demo, /function resetBrowserRetentionHolds\(\)\{try\{resetRetentionHoldDemoBucket\(localStorage,retentionHoldDemoAgencyId\(\)\)/);
  assert.match(demo, /if\(!writeBrowserRetentionHolds\(holds\)\)throw new Error\('No se pudo guardar el hold demo local/);
  assert.match(demo, /renderDemoStatePersistenceNotice\(\)[\s\S]*?OCS could not read or save some local demo data/);
});

test('Automation Rules passes its dev-only task draft applier through the lazy view boundary', () => {
  assert.match(demo, /let localAutomationTaskProposalApplierForDemo=null/);
  assert.match(demo, /localAutomationTaskProposalApplierForDemo=applyAutomationTaskProposalToBoard/);
  assert.match(demo, /applyAutomationTaskProposalToBoard:localAutomationTaskProposalApplierForDemo/);
});

test('generic demo preference persistence ignores browser-owned task editor and filter fields', () => {
  assert.match(demo, /editor\.dataset\.browserTaskEditor=''/);
  assert.match(demo, /form\.dataset\.browserTaskFilter=''/);
  assert.match(html, /if\(id\.startsWith\('ocs-demo-field-'\)\)\{delete vals\[id\];return\}/);
  assert.match(html, /el\.id\.startsWith\('ocs-demo-field-'\)/);
  assert.match(html, /el\.closest\('\#agencyForm,\[data-local-task-reopen-control\],\[data-browser-task-editor\],\[data-browser-task-filter\],\[data-browser-calendar-editor\],\[data-browser-calendar-filter\]'\)/);
});

test('generic demo preference persistence ignores browser-owned calendar editor and filters', () => {
  assert.match(demo, /filter\.dataset\.browserCalendarFilter=''/);
  assert.match(demo, /form\.dataset\.browserCalendarEditor=''/);
  assert.match(html, /el\.closest\('\#agencyForm,\[data-local-task-reopen-control\],\[data-browser-task-editor\],\[data-browser-task-filter\],\[data-browser-calendar-editor\],\[data-browser-calendar-filter\]'\)/);
});

test('automation transitions and workflow restorations do not claim success after failed persistence', () => {
  assert.match(demo, /function saveBrowserDemoAutomations\(snapshot=/);
  assert.match(demo, /function commitBrowserDemoAutomations\(next\)\{const current=\{items:localAutomationWorkspace\.browserItems,versions:localAutomationWorkspace\.browserVersions,runs:localAutomationWorkspace\.browserRuns,proposals:localAutomationWorkspace\.browserProposals\};const commit=commitAutomationBrowserDemoSnapshot\(current,next,snapshot=>saveBrowserDemoAutomations\(snapshot\)\)/);
  assert.match(demo, /function saveBrowserDemoWorkflows\(snapshot=\{items:localWorkflowWorkspace\.browserItems,versions:localWorkflowWorkspace\.browserVersions\}\)\{try\{if\(localWorkflowWorkspace\.browserStorageBlocked\|\|localWorkflowWorkspace\.browserContext!==localBrowserDemoContext\('workflows'\)\)throw new Error/);
  assert.match(demo, /function commitBrowserDemoWorkflows\(next\)\{const current=\{items:localWorkflowWorkspace\.browserItems,versions:localWorkflowWorkspace\.browserVersions\};const commit=commitWorkflowBrowserDemoSnapshot\(current,next,snapshot=>saveBrowserDemoWorkflows\(snapshot\)\)/);
  assert.match(automationBrowserDemoView, /function transitionBrowserDemoAutomation\(rule,nextStatus\)[\s\S]*?const saved=commitBrowserDemoAutomations\(next\);if\(saved\)localAutomationWorkspace\.preview=null/);
  assert.match(automationBrowserDemoView, /if\(!commitBrowserDemoAutomations\(next\)\)\{renderBrowserDemoAutomations\(screen,heading\);return\}localAutomationWorkspace\.editing=null/);
  assert.match(demo, /if\(!commitBrowserDemoWorkflows\(next\)\)\{renderBrowserDemoWorkflows\(screen,heading\);return\}localWorkflowWorkspace\.status='draft';[\s\S]*?toast\(`Borrador local creado/);
});

test('task browser demo renders the Kanban route as local status columns', () => {
  assert.match(demo, /dataset\.localApiTaskView=value/);
  assert.match(demo, /if\(localTasksIndex\.view==='kanban'\)/);
  assert.match(demo, /local-demo-task-board/);
  assert.match(demo, /local-demo-task-column/);
  assert.match(demo, /aria-label',`\$\{label\}: \$\{items\.length\} tareas`/);
  assert.match(demo, /move\.dataset\.browserTaskStatus=item\.id/);
  assert.match(demo, /Mover \$\{item\.title\} a estado/);
  assert.match(demo, /moveDemoTaskStatus\(before,\{taskId:taskStatus\.dataset\.browserTaskStatus/);
  assert.match(demo, /demoTaskStatusOptions\(item\.status\)/);
  assert.match(demo, /demoTaskStatusOptions\(item\?\.status\|\|'open'\)/);
  assert.match(demo, /Estado actualizado solo en la demo local/);
});

test('Kanban status changes are immutable, timestamped, and limited to supported states', () => {
  const before = [{ id: 'task-1', status: 'open', updatedAt: 1 }, { id: 'task-2', status: 'done', updatedAt: 2 }];
  const after = moveDemoTaskStatus(before, { taskId: 'task-1', status: 'in_progress', updatedAt: 3 });
  assert.equal(after[0].status, 'in_progress');
  assert.equal(after[0].updatedAt, 3);
  assert.equal(after[1], before[1]);
  assert.equal(before[0].status, 'open');
  assert.throws(() => moveDemoTaskStatus(before, { taskId: 'task-1', status: 'deleted' }), /Unsupported/);
});

test('calendar browser demo is isolated, permission-gated, and supports local event operations', () => {
  assert.match(demo, /import \{ commitCalendarDemoSnapshot, readCalendarDemoBucket, resetCalendarDemoBucket, writeCalendarDemoBucket \} from '\.\/calendar-demo-storage\.js'/);
  assert.match(readFileSync(resolve(root, 'src/calendar-demo-storage.js'), 'utf8'), /const STORAGE_KEY = 'ocs\.browser-demo\.calendar\.v1'/);
  assert.match(demo, /writeCalendarDemoBucket\(localStorage,taskDemoAgencyId\(\),items\)/);
  assert.match(demo, /resetCalendarDemoBucket\(localStorage,taskDemoAgencyId\(\)\)/);
  assert.match(demo, /dataset\.browserCalendarAction=action;button\.textContent=label;if\(action==='new'\)button\.disabled=localCalendarEvents\.browserStorageBlocked/);
  assert.match(demo, /data-browser-calendar-action=reset|\['reset','Restablecer demo',false\]/);
  assert.match(demo, /Se borrarán los eventos ficticios de esta agencia; los datos de otras agencias se conservan/);
  assert.match(demo, /localCalendarEvents\.browserStorageBlocked=true/);
  assert.match(demo, /if\(!localApiHasCapability\('calendar\.read'\)\|\|!localApiCanWrite\('calendar\.write'\)\)\{toast\('Tu rol demo requiere calendar\.read y calendar\.write para usar la agenda local\.'/);
  assert.match(demo, /renderBrowserDemoCalendar\(panel\);return/);
  assert.match(demo, /function saveBrowserDemoCalendarEditor\(form\)/);
  const editor = demo.match(/function saveBrowserDemoCalendarEditor\(form\)\{[\s\S]*?\n  \}/)?.[0] || '';
  assert.match(editor, /const before=localCalendarEvents\.browserItems/);
  assert.match(editor, /commitCalendarDemoSnapshot\(before,next,snapshot=>saveBrowserDemoCalendar\(snapshot\)\)/);
  assert.match(editor, /localCalendarEvents\.browserItems=committed\.items/);
  assert.match(editor, /if\(!committed\.persisted\)\{renderLocalTaskCalendar\(\);return\}/);
  assert.doesNotMatch(editor, /Object\.assign\(current,item\)|browserItems\.unshift/);
  assert.match(demo, /const draft=localCalendarEvents\.browserDraft/);
  assert.match(demo, /draft\?\.startsAt\?\?\(editing\?calendarDateTimeInput/);
  assert.match(demo, /dataset\.browserCalendarAction='sample-time'/);
  assert.match(demo, /const deviceTimeZone=Intl\.DateTimeFormat\(\)\.resolvedOptions\(\)\.timeZone\|\|'UTC'/);
  assert.match(demo, /dataset\.browserCalendarEditor=''/);
  assert.match(demo, /dataset\.browserCalendarAction='filter'/);
  assert.match(demo, /¿Cancelar el evento ficticio/);
  assert.match(demo, /¿Eliminar el evento ficticio/);
  assert.match(demo, /No se sincronizan con calendarios o servicios/);
  assert.match(demo, /eventos ficticios separados por agencia/);
  const browserActions = demo.match(/const browserCalendarButton=event\.target\.closest\?\.\('\[data-browser-calendar-action\]'\);[\s\S]*?(?=\n    const eventAction=)/)?.[0] || '';
  assert.match(browserActions, /commitCalendarDemoSnapshot\(current,next,items=>saveBrowserDemoCalendar\(items\)\)/);
  assert.match(browserActions, /localCalendarEvents\.browserItems=committed\.items/);
  assert.match(browserActions, /if\(committed\.persisted\)localCalendarEvents\.browserDetailId=''/);
});

test('an active API calendar resumes reads when its role permission snapshot becomes ready', () => {
  const capabilities = demo.match(/async function loadLocalActiveCapabilities\(\)\{[\s\S]*?\n\}/)?.[0] || '';
  const listener = demo.match(/window\.addEventListener\('ocs:local-capabilities-ready',[\s\S]*?\}\);/)?.[0] || '';
  assert.match(capabilities, /announceLocalCapabilitiesReady\(role\);return\}/, 'the immediate Admin snapshot announces readiness');
  assert.match(capabilities, /localActiveCapabilitiesStatus==='ready'\)announceLocalCapabilitiesReady\(role\)/, 'the async path announces only a verified snapshot');
  assert.match(listener, /event\.detail\?\.role!==state\.roleDemo\|\|localActiveCapabilitiesStatus!=='ready'\)return/);
  assert.match(listener, /document\.querySelector\('\.screen\.active'\)\?\.id==='calendar'\)\{renderLocalTaskCalendar\(\);void loadLocalCalendarWorkspace\(\);return\}/);
  assert.match(listener, /renderLocalTaskCalendar\(\);void loadLocalCalendarWorkspace\(\)/);
  assert.match(demo, /async function loadLocalCalendarWorkspace\(\)\{[\s\S]*?await loadLocalCalendarSettings\(\);loadLocalTaskCalendar\(\);loadLocalCalendarEvents\(\)/);
});

test('calendar demo filters read controls from their container and support sorting', () => {
  assert.match(demo, /function applyBrowserDemoCalendarFilters\(filter\)/);
  assert.match(demo, /filter\?\.querySelector\('\[name="q"\]'\)/);
  assert.match(demo, /Ordenar eventos demo/);
  assert.match(demo, /sort\.name='sort'/);
  assert.match(demo, /filterCalendarDemoEvents\(localCalendarEvents\.browserItems/);
  assert.doesNotMatch(demo, /browserCalendarButton\.closest\('\.formgrid'\);const values=form\?new FormData\(form\)/);
});

test('local task and calendar panels express layout through CSS classes instead of inline styles', () => {
  const browserTasks = demo.match(/function renderBrowserDemoTasks\(panel\)\{[\s\S]*?\n  \}/)?.[0] || '';
  const browserCalendar = demo.match(/function renderBrowserDemoCalendar\(panel\)\{[\s\S]*?\n  \}/)?.[0] || '';
  assert.ok(browserTasks);
  assert.ok(browserCalendar);
  for (const renderer of [browserTasks, browserCalendar]) assert.doesNotMatch(renderer, /\.style\./);
  assert.match(browserTasks,/assistantProposalId/);
  assert.match(browserTasks,/origin\.dataset\.taskOrigin='whatsapp-assistant'/);
  assert.match(browserTasks,/WhatsApp assistant proposal · Demo/);
  assert.match(browserTasks,/Propuesta del asistente WhatsApp · Demo/);
  assert.match(demo,/box\.className='card local-api-task-demo-detail'/);
  assert.match(browserCalendar,/className='card local-calendar-event-form browser-calendar-event-editor'/);
  assert.match(browserCalendar,/className='card local-api-calendar-event browser-calendar-event-card'/);
  const apiKanban = demo.match(/board\.className='local-api-task-kanban';[\s\S]*?panel\.append\(wrap,board\)/)?.[0] || '';
  assert.match(apiKanban,/board\.className='local-api-task-kanban'/);
  assert.match(apiKanban,/column\.className='card flat local-api-task-kanban-column'/);
  assert.match(apiKanban,/card\.className='card local-api-task-kanban-card'/);
  assert.doesNotMatch(apiKanban,/\.style\./);
  for (const selector of ['.local-api-task-detail-list{display:grid;','.local-api-task-kanban{display:grid;','.browser-calendar-event-editor{margin-top:14px}','.browser-calendar-event-card{margin-top:10px}','.local-calendar-event-demo-detail{margin-top:12px}']) assert.ok(demoCss.includes(selector), `Missing CSS layout ${selector}`);
});

test('task calendar exposes an overdue-only filter and labels overdue actionable tasks', () => {
  assert.match(demo, /filter\.append\(queryLabel,statusLabel,overdueLabel,apply\)/);
  assert.match(demo, /Solo vencidas \(abiertas\)/);
  assert.match(demo, /localTaskCalendar\.overdueOnly=values\.get\('overdueOnly'\)==='on'/);
  assert.match(demo, /localTaskCalendar\.overdueOnly\?filterOverdueCalendarTasks\(validTaskItems,overdueNow\):validTaskItems/);
  assert.match(demo, /isCalendarTaskOverdue\(item,overdueNow\)\?'Vencida · '/);
  assert.match(demo, /No hay tareas vencidas y abiertas en este periodo/);
  assert.match(demo, /!displayedTaskItems\.length/);
});

test('workflow browser demo is explicitly local, role-gated, validated, and versioned without API effects', () => {
  assert.match(demo, /import \{[^}]*commitWorkflowBrowserDemoSnapshot,/);
  assert.match(demo, /const WORKFLOW_BROWSER_DEMO_KEY='ocs\.workflow\.browser-demo\.v1'/);
  assert.match(workflowStudioView, /Abrir demo local sin API/);
  assert.match(workflowStudioView, /localWorkflowWorkspace\.browserItems=saved\.items;localWorkflowWorkspace\.browserVersions=saved\.versions/);
  assert.match(demo, /function readBrowserDemoWorkflows\(\)/);
  assert.match(demo, /function saveBrowserDemoWorkflows\(snapshot=/);
  assert.match(demo, /function browserWorkflowReachability\(workflow\)/);
  assert.match(workflowStudioView, /renderBrowserDemoWorkflows\(screen,heading\);return/);
  assert.match(demo, /if\(localWorkflowWorkspace\.browserDemo\)return;const actor=localApiDemoActor\(\)/);
  assert.match(workflowStudioView, /const existingWorkspaces=\[\.\.\.screen\.querySelectorAll\(':scope > \.local-workflow-api-workspace'\)\]/);
  assert.match(workflowStudioView, /Actualizar historial/);
  assert.match(demo, /if\(active==='workflows'\)\{localWorkflowWorkspace\.actor='';localWorkflowWorkspace\.loaded=false;renderLocalWorkflowStudio\(\);void loadLocalWorkflowDrafts\(\);void loadLocalWorkflowVersions\(\)\}/);
  assert.match(workflowStudioView, /const raw=\{name:String\(data\.get\('name'\)\),initialStage:String\(data\.get\('initialStage'\)\),stagesText:String\(data\.get\('stages'\)\),transitionsText:String\(data\.get\('transitions'\)\)\};const validation=parseWorkflowForm\(raw\)/);
  assert.match(demo, /workflows\.publish/);
  assert.match(demo, /No afecta claims ni sistemas externos/);
  assert.match(demo, /¿Eliminar definitivamente el workflow ficticio/);
  assert.match(demo, /versions:\[version,\.\.\.localWorkflowWorkspace\.browserVersions\]/);
  assert.match(demo, /Restablecer demo/);
});

test('workflow demo changes remain immutable on persistence failure and preserve editable values for retry', () => {
  const save = demo.match(/function saveBrowserDemoWorkflows\(snapshot=\{[\s\S]*?\nfunction commitBrowserDemoWorkflows/)?.[0] || '';
  assert.match(save, /writeWorkflowBrowserDemo\(localStorage,localBrowserDemoAgencyId\(\),snapshot\)/);
  assert.match(save, /El cambio no se guardó\. Conservamos el estado anterior; revisa el almacenamiento e inténtalo de nuevo o restablece la demo/);
  assert.doesNotMatch(save, /browserStorageBlocked=true/);
  const commit = demo.match(/function commitBrowserDemoWorkflows\(next\)[\s\S]*?\nfunction resetBrowserDemoWorkflows/)?.[0] || '';
  assert.match(commit, /commitWorkflowBrowserDemoSnapshot\(current,next,snapshot=>saveBrowserDemoWorkflows\(snapshot\)\)/);
  const editor = demo.match(/if\(localWorkflowWorkspace\.editing\)\{[\s\S]*?\n  const history=/)?.[0] || '';
  assert.match(editor, /localWorkflowWorkspace\.browserDraft=raw;if\(!commitBrowserDemoWorkflows\(next\)\)\{renderBrowserDemoWorkflows\(screen,heading\);return\}/);
  for (const field of ['name','initialStage','stages','transitions']) assert.match(editor, new RegExp(`draft\\?\\.${field}\\?\\?`));
  assert.match(editor, /localWorkflowWorkspace\.editing=null;localWorkflowWorkspace\.browserDraft=null;localWorkflowWorkspace\.preview=null/);
  for (const action of ['status:\x27published\x27','status:\x27archived\x27']) assert.ok(demo.includes(action));
  assert.doesNotMatch(demo, /item\.status='published';item\.version\+\+|item\.status='archived';item\.updatedAt=/);
  assert.match(workflowStudioView, /localWorkflowWorkspace\.browserDraft=null;localWorkflowWorkspace\.preview=null/);
});

test('workflow studio history uses its local renderer without an undefined context dependency', () => {
  assert.doesNotMatch(demo, /workflowStudioContext\(\)\{[^}]*renderLocalWorkflowHistory/);
  assert.doesNotMatch(workflowStudioView, /const \{[^}]*renderLocalWorkflowHistory[^}]*\}=context/);
  assert.match(workflowStudioView, /function renderLocalWorkflowHistory\(workspace,\{automationEl,localWorkflowWorkspace,loadLocalWorkflowVersions,localApiHasCapability,confirmLocalWorkflowRollback\}\)/);
  assert.match(workflowStudioView, /renderLocalWorkflowHistory\(workspace,\{automationEl,localWorkflowWorkspace,loadLocalWorkflowVersions,localApiHasCapability,confirmLocalWorkflowRollback\}\)/);
});

test('workflow version history creates a local draft while retaining the published version', () => {
  assert.match(demo, /import \{ createWorkflowDraftFromVersion \} from '\.\/workflow-version-demo\.js'/);
  assert.match(demo, /Crear borrador desde esta versión/);
  assert.match(demo, /restore\.disabled=!localApiCanWrite\('workflows\.manage'\)/);
  assert.match(demo, /items:\[draft,\.\.\.localWorkflowWorkspace\.browserItems\]/);
  assert.match(demo, /historial publicado intacto/);
  assert.match(demo, /if\(!commitBrowserDemoWorkflows\(next\)\)\{renderBrowserDemoWorkflows\(screen,heading\);return\}/);
});

test('automation browser demo view loads only on its explicit route action and retries import failures', () => {
  assert.doesNotMatch(demo, /^import\s+.*automation-browser-demo-view\.js/m);
  assert.match(demo, /import\('\.\/automation-browser-demo-view\.js'\)/);
  assert.match(demo, /automationBrowserDemoViewPromise=null;throw error/);
  assert.match(demo, /renderContext===localBrowserDemoContext\('automations'\)&&localAutomationWorkspace\.browserDemo&&screen\.isConnected/);
  assert.match(demo, /data-automation-demo-loading/);
  assert.match(demo, /child\.dataset\.automationBrowserHidden=String\(child\.hidden\);child\.hidden=true/);
  assert.match(demo, /data-automation-demo-load-error/);
  assert.match(demo, /data-automation-demo-retry/);
  assert.match(automationBrowserDemoView, /automations\.manage/);
  assert.match(automationBrowserDemoView, /localAutomationWorkspace\.browserDemo=false;panel\.remove\(\);renderLocalAutomationRules\(\)/);
});

test('automation browser demo persists matching proposals for human review without external execution', () => {
  assert.match(demo, /const AUTOMATION_BROWSER_DEMO_KEY='ocs\.automation\.browser-demo\.v1'/);
  assert.match(demo, /Abrir demo local sin API/);
  assert.match(demo, /function readBrowserDemoAutomations\(\)/);
  assert.match(demo, /function saveBrowserDemoAutomations\(snapshot=/);
  assert.match(automationBrowserDemoView, /function previewBrowserDemoAutomation\(rule,\{runId,now=Date\.now\(\)\}=\{\}\)/);
  assert.match(automationRunEngine, /const matched = rule\.conditions\.every\(condition => matchesCondition\(condition, event\)\)/);
  assert.match(automationRunEngine, /executionEnabled: false, externalEffects: 0/);
  assert.match(automationBrowserDemoView, /proposals:\[\.\.\.result\.proposals,\.\.\.localAutomationWorkspace\.browserProposals\]/);
  assert.match(automationBrowserDemoView, /Propuestas para revisión humana/);
  assert.match(automationBrowserDemoView, /Aprobar en demo/);
  assert.match(automationBrowserDemoView, /Aplicar y crear tarea demo/);
  assert.match(automationBrowserDemoView, /propuesta aprobada/);
  assert.match(automationBrowserDemoView, /Rechazar/);
  assert.match(automationBrowserDemoView, /editAutomationReviewProposal\(proposal,fields,Date\.now\(\)\)/);
  assert.match(automationBrowserDemoView, /acciones ejecutadas: 0/);
  assert.match(demo, /renderBrowserDemoAutomations\(screen,heading\);return/);
  assert.match(demo, /if\(localAutomationWorkspace\.browserDemo\)return;const actor=localApiDemoActor\(\)/);
  assert.match(demo, /workflows\.manage/);
  assert.match(demo, /automations\.manage/);
  assert.match(automationBrowserDemoView, /Restablecer demo/);
  assert.match(automationBrowserDemoView, /¿Eliminar la regla ficticia/);
  assert.match(automationBrowserDemoView, /\['active','Activas'\].*\['paused','Pausadas'\]/);
  assert.match(automationBrowserDemoView, /Habilitar simulación/);
  assert.match(automationBrowserDemoView, /Reanudar simulación/);
  assert.match(automationBrowserDemoView, /Activa · simulación manual/);
  assert.match(automationBrowserDemoView, /activación sin eventos automáticos ni efectos externos/);
  assert.match(demo, /function applyAutomationTaskProposalToBoard\(proposal\)/);
  assert.match(demo, /applyAutomationTaskProposal\(proposal,items,/);
  assert.match(automationTaskProposal, /item\?\.automationProposalId\s*===\s*proposal\.id/);
  assert.match(automationTaskProposal, /proposal\.status !== 'approved_demo'/);
  assert.match(automationBrowserDemoView, /if\(!commitBrowserDemoAutomations\(next\)\)localAutomationWorkspace\.browserStorageError='La tarea demo ya se guardó sin duplicados/);
  assert.match(demo, /if\(result\.created\)\{const commit=commitTaskDemoSnapshot\(items,result\.items,snapshot=>saveBrowserDemoTasks\(snapshot\)\);localTasksIndex\.browserItems=commit\.items/);
  assert.match(demo, /else localTasksIndex\.browserItems=result\.items;return result/);
});

test('API automation proposal creation uses the shared same-origin client adapter',()=>{
  assert.match(demo,/import\('\.\/automation-proposal-attempt\.js'\)/);
  assert.match(demo,/prepareAutomationProposalAttempt\(\{rule,proposal,event,actor,context,owner:localAutomationAttemptOwner\(\),existing:localAutomationWorkspace.proposalAttempts\}/);
  assert.match(demo,/executeAutomationProposalAttempt\(\{attempt:entry,request:localCustomerRequest,isCurrent,resolveOnly\}/);
  assert.match(demo,/if\(context!==localAutomationContext\(\)\|\|actor!==localApiDemoActor\(\)\)return/);
});

test('automation and workflow view switching preserves visibility through hidden state without inline display styles',()=>{
  const automationBrowser=automationBrowserDemoView;
  const automationApi=demo.match(/function renderLocalAutomationRules\([\s\S]*?(?=\nfunction readBrowserDemoWorkflows)/)?.[0]||'';
  const workflowBrowser=demo.match(/function renderBrowserDemoWorkflows\([\s\S]*?(?=\nfunction workflowStudioContext)/)?.[0]||'';
  assert.match(automationBrowser,/child\.dataset\.automationBrowserHidden=String\(child\.hidden\);child\.hidden=true/);
  assert.match(automationApi,/child\.hidden=child\.dataset\.automationBrowserHidden==='true'/);
  assert.match(workflowBrowser,/child\.dataset\.workflowBrowserHidden=String\(child\.hidden\);child\.hidden=true/);
  assert.match(workflowStudioView,/child\.hidden=child\.dataset\.workflowBrowserHidden==='true'/);
  assert.match(demoCss,/\[hidden\]\{display:none!important\}/);
  for(const source of [automationBrowser,automationApi,workflowBrowser,workflowStudioView])assert.doesNotMatch(source,/\.style\./);
});

test('automation browser demo supports multiple validated conditions and proposals with local version history', () => {
  assert.doesNotMatch(demo, /from '\.\/automation-browser-form\.js'/);
  assert.match(automationBrowserDemoView, /from '\.\/automation-browser-form\.js'/);
  assert.match(automationBrowserDemoView, /Condiciones · field\|operator\|value \(todas deben coincidir\)/);
  assert.match(automationBrowserDemoView, /Una por línea; operadores eq, neq, in y not_in/);
  assert.match(automationBrowserDemoView, /not_in excluye las fases indicadas en este evento/);
  assert.match(automationBrowserDemoView, /Propuestas · una por línea/);
  assert.match(automationBrowserDemoView, /const parsed=parseAutomationBrowserForm\(/);
  assert.match(automationBrowserDemoView, /const draft=createAutomationDraftFromVersion\(version,\{id:crypto\.randomUUID\?\.\(\)\|\|makeId\('AUTO'\),now:Date\.now\(\),knownFields:AUTOMATION_DEMO_KNOWN_FIELDS\}\)/);
  assert.match(automationBrowserDemoView, /const next=\{items:\[draft,\.\.\.localAutomationWorkspace\.browserItems\]/);
  assert.match(automationBrowserDemoView, /Crear borrador desde esta versión/);
  assert.match(demo, /writeAutomationBrowserDemo\(localStorage,localBrowserDemoAgencyId\(\),snapshot\)/);
  assert.match(demo, /function readBrowserDemoAutomations\(\)\{try\{const value=readAutomationBrowserDemo\(localStorage,localBrowserDemoAgencyId\(\)\)/);
  assert.match(automationBrowserDemoView, /browserVersions\.slice\(0,localAutomationWorkspace\.browserVersionLimit\)/);
  assert.match(automationBrowserDemoView, /automationVersionsMore/);
  assert.match(automationBrowserDemoView, /browserVersionLimit\+=10/);
  assert.match(automationBrowserDemoView, /history\.open=localAutomationWorkspace\.browserVersionsOpen/);
  assert.match(automationBrowserDemoView, /browserVersionsOpen=true;renderBrowserDemoAutomations\(screen,heading\)/);
  assert.match(automationBrowserDemoView, /function transitionBrowserDemoAutomation\(rule,nextStatus\)/);
  assert.match(automationBrowserDemoView, /reason:'edited'/);
  assert.match(automationBrowserDemoView, /version\.status\?` · \$\{version\.status\}`:''/);
});

test('portal visibility admin settings persist through the tenant API and project onto both portal layouts', () => {
  assert.match(demo, /portalVisibilityPreferences: \{ progress: true, documents: true, requests: true, appointments: true, support: true \}/);
  assert.match(demo, /function applyPortalVisibilityPreferences\(\)/);
  assert.match(demo, /function renderPortalVisibilitySettings\(details\)/);
  assert.match(demo, /localCustomerRequest\('\/v1\/agency\/portal-visibility'/);
  assert.match(demo, /'if-match':etag/);
  assert.match(demo, /roleDemo!=='Admin'\|\|!localApiHasCapability\('agency\.access\.manage'\)/);
  assert.match(demo, /const body=Object\.fromEntries\(options\.map\(\(\[key\]\)=>\[key,form\.elements\.namedItem\(key\)\.checked\]\)\);busy=true;form\.querySelectorAll\('input'\)\.forEach\(input=>input\.disabled=true\)/);
  assert.match(demo, /if\(claims\.body\.visibility\)applyLocalPortalVisibilityPolicy\(claims\.body\.visibility\);applyPortalVisibilityPreferences\(\);if\(!isCurrentSession\(\)\)return/);
  assert.match(demo, /applyPortalVisibilityPreferences\(\)/);
  assert.match(adminSettingsView, /key === 'portal-visibility'/);
  assert.match(demo, /data-portal-visibility/);
  assert.match(demo, /Se aplican a la sesión del portal demo/);
  assert.match(demo, /No se contacta ningún servicio externo/);
});
