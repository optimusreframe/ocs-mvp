const staffCoreClaimModule=readFileSync(new URL('./staff-core-claim-loader.js',import.meta.url),'utf8');
const staffDossierModule=readFileSync(new URL('./staff-client-dossier.js',import.meta.url),'utf8');
const staffClientProfileEditModule=readFileSync(new URL('./staff-client-profile-edit.js',import.meta.url),'utf8');
const staffClaimEditModule=readFileSync(new URL('./staff-claim-edit.js',import.meta.url),'utf8');
const staffAssignmentModule=readFileSync(new URL('./staff-claim-assignment.js',import.meta.url),'utf8');
import { fullDemoShellHtml } from './full-demo-screen-shell-test-fixture.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoRouteAccessDecision } from './demo-route-permissions.js';
import { importSourceRows as loadImportSourceRows, previewSyntheticImport } from './import-studio-preview.js';
import { renderStaffWelcomeTemplate } from './staff-welcome-template-view.js';
import { sourceDocument } from './staff-document-source-test-fixture.js';
import { sharedText } from './staff-shared-view-dom-fixture.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = fullDemoShellHtml;
const shellCss = readFileSync(resolve(root, 'src/index-shell.css'), 'utf8');
const demo = readFileSync(resolve(root, 'src/full-demo.js'), 'utf8')+'\n'+readFileSync(resolve(root, 'src/customer-workspace-view.js'), 'utf8')+'\n'+readFileSync(resolve(root, 'src/document-template-view.js'), 'utf8');
const customDataView = readFileSync(resolve(root, 'src/custom-data-table-view.js'), 'utf8');
const financeMirrorView = readFileSync(resolve(root, 'src/finance-mirror-view.js'), 'utf8');
const documentStudioView = readFileSync(resolve(root, 'src/document-studio-view.js'), 'utf8');
const aiMessagesView = readFileSync(resolve(root, 'src/ai-messages-view.js'), 'utf8');
const adminSettingsView = readFileSync(resolve(root, 'src/admin-settings-view.js'), 'utf8');
const staffAuthGateView = readFileSync(resolve(root, 'src/staff-auth-gate-view.js'), 'utf8');
const automationApprovalClient = readFileSync(resolve(root, 'src/automation-approval-client.js'), 'utf8');
const claimsIndexView = readFileSync(resolve(root, 'src/claims-index-view.js'), 'utf8');
const financeAnnotationWorkspace = readFileSync(resolve(root, 'src/finance-annotation-workspace.js'), 'utf8');
const globalSearchModule = readFileSync(resolve(root, 'src/global-search.js'), 'utf8');
const portalAccessView = readFileSync(resolve(root, 'src/portal-demo-access-view.js'), 'utf8');
const portalAppointmentView = readFileSync(resolve(root, 'src/portal-appointment.js'), 'utf8');
const offlinePolicyView = readFileSync(resolve(root, 'src/offline-policy-demo-view.js'), 'utf8');
const agencyHostingMode = readFileSync(resolve(root, 'src/demo-agency-hosting-mode.js'), 'utf8');
const demoCss = readFileSync(resolve(root, 'src/full-demo.css'), 'utf8');
const signatureDetail = readFileSync(resolve(root, 'src/signature-packet-detail-view.js'), 'utf8');
const signatureDemo = readFileSync(resolve(root, 'src/signature-packet-demo.js'), 'utf8');
const importStudioView = readFileSync(resolve(root, 'src/import-studio-view.js'), 'utf8');
const importStudioPreview = readFileSync(resolve(root, 'src/import-studio-preview.js'), 'utf8');
const workflowStudioView = readFileSync(resolve(root, 'src/workflow-studio-view.js'), 'utf8');
const staffClaimCreateView = readFileSync(resolve(root, 'src/staff-claim-create-view.js'), 'utf8');
const staffAuthenticatedWorkspace = `${demo}\n${staffAuthGateView}`;
const supportWorkspace = readFileSync(resolve(root, 'src/support-ticket-workspace.js'), 'utf8');
const emailIntakeDrafts = readFileSync(resolve(root, 'src/email-intake-drafts.js'), 'utf8');
const emailWorkspaceView = readFileSync(resolve(root, 'src/email-workspace-view.js'), 'utf8');
const attachmentQuarantineWorkspace = readFileSync(resolve(root, 'src/attachment-quarantine-workspace.js'), 'utf8');
const attachmentQuarantineDemo = readFileSync(resolve(root, 'src/attachment-quarantine-demo.js'), 'utf8');
const attachmentQuarantineApi = readFileSync(resolve(root, 'src/attachment-quarantine-api.js'), 'utf8');
const attachmentQuarantineFixtures = readFileSync(resolve(root, 'src/attachment-quarantine-fixtures.js'), 'utf8');
const staffCustomFields = readFileSync(resolve(root, 'src/staff-custom-fields-admin.js'), 'utf8');
const api = readFileSync(resolve(root, 'server/app.js'), 'utf8');
const permissionState = readFileSync(resolve(root, 'src/permission-form-state.js'), 'utf8');
const reversal = readFileSync(resolve(root, 'server/import-reversal.js'), 'utf8');
const stripTags = (value) => value.replace(/<[^>]*>/g, '').trim();

test('local staff, customer portal, and partner API calls stay same-origin, uncached, and reject redirects', () => {
  assert.ok(demo.includes("credentials:'same-origin',cache:'no-store',redirect:'error',headers:localApiActorHeaders(actor,options.headers||{})"));
  assert.equal((demo.match(/fetch\(assertLocalApiPath\('\/v1\/agency\/my-capabilities',window\.location\.origin\),\{credentials:'same-origin',cache:'no-store',redirect:'error',headers:localApiActorHeaders\(actor\)\}\)/g)||[]).length,1,'the capability retry keeps its same-origin API boundary');
  assert.match(demo,/fetchWithTimeout\(fetch,assertLocalApiPath\('\/v1\/agency\/my-capabilities',window\.location\.origin\),\{credentials:'same-origin',cache:'no-store',redirect:'error',headers:localApiActorHeaders\(actor\)\},8000\)/,'the initial capability request uses the same-origin API boundary and a deadline');
  assert.ok(demo.includes("credentials:'same-origin',cache:'no-store',redirect:'error',headers:{...(options.headers||{})}"),'customer portal requests carry only the browser-managed session cookie, never a fixture identity header');
  assert.ok(demo.includes('/v1/auth/portal/login/${LOCAL_PORTAL_DEMO_AGENCY_ID}'),'customer portal login verifies credentials through the local API');
  assert.ok(demo.includes("/v1/auth/portal/step-up"),'customer portal creates the session only after the local step-up succeeds');
  assert.ok(portalAccessView.includes('context.portalDemoPendingChallenge.demoCode'),'the local challenge code is visibly labeled as synthetic demo data');
  assert.ok(api.includes("app.post('/v1/auth/portal/login/:agencyId'"));
  assert.ok(api.includes('portalSessionTokenFromHeader(request.headers.cookie)'));
  assert.ok(demo.includes("credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'x-ocs-local-mitigation-demo':'partner-a'"));
});

test('desktop and mobile customer portal document lists use the same approved claim-scoped projection',()=>{
  assert.match(html,/<div data-portal-documents-mobile aria-live="polite">/);
  assert.doesNotMatch(html,/PA Agreement · Signed|Letter of Representation · Oct 15/);
  const render=demo.match(/function renderPortalDocuments\(\) \{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(render,/querySelectorAll\('\[data-portal-documents-list\],\[data-portal-documents-mobile\]'\)/);
  assert.match(render,/visiblePortalDocuments\(state\.documents,currentPortalClaimId\(\)\)/);
  assert.match(render,/if\(!docs\.length\)[\s\S]*?No approved demo documents are available for this claim\./);
});

test('customer portal logout is visible, revokes the cookie session, and clears stale claim content',()=>{
  assert.match(demo,/const runPortalLogout=createSharedAsyncOperation\(async \(\{expired=false\}=\{\}\)=>\{[\s\S]*?\/v1\/auth\/portal\/logout/);
  assert.match(demo,/async function closeLocalPortalSession\(options=\{\}\)\{return runPortalLogout\(options\)\}/);
  assert.match(demo,/function installDemoPortalLogout\(\)\s*\{\s*const target=document\.querySelector\('#portal \.local-portal-requests-head'\)/);
  assert.match(portalAccessView,/const isCustomer=state\.roleDemo==='Customer'[\s\S]*?if\(context\.portalDemoAuthenticated\)[\s\S]*?return\}\s*renderLocalDemoPortalRequests\(\);/);
  assert.match(demo,/async function changeDemoRole\(role(?:,\{notifyRoleListeners=false\}=\{\})?\)[\s\S]*?await closeLocalPortalSession\(\)[\s\S]*?applyDemoRole\(role(?:,\{notifyRoleListeners\})?\)/);
});

test('role capability refresh preserves a module opened after the role switch',()=>{
  const roleFlow=demo.match(/function applyDemoRole\(role(?:,\{notifyRoleListeners=false\}=\{\})?\)\s*\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(roleFlow,/window\.go\?\.\(route\);\s*render\(\);\s*toast\(/);
  assert.match(roleFlow,/loadLocalActiveCapabilities\(\)\.then\(\(\)=>\{if\(state\.roleDemo===role\)\{if\(document\.querySelector\('\.screen\.active'\)\?\.id===route\)window\.go\?\.\(route\);renderLocalCustomerWorkspace\(\)/);
});

test('programmatic portal exit keeps the visible role selector aligned with the active demo role',()=>{
  const roleControls=demo.match(/function syncRoleBoundControls\(\)[\s\S]*?(?=\n\})/)?.[0]||'';
  assert.match(demo,/exit\.addEventListener\('click',\(\)=>void changeDemoRole\('Adjuster',\{notifyRoleListeners:true\}\)\)/);
  assert.match(roleControls,/const roleSelector=document\.getElementById\('roleSwitcher'\);if\(roleSelector&&roleSelector\.value!==state\.roleDemo\)roleSelector\.value=state\.roleDemo/);
  const transition=demo.match(/async function changeDemoRole\(role,\{notifyRoleListeners=false\}=\{\}\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(transition,/if\(role===state\.roleDemo\)return/);
  assert.match(transition,/applyDemoRole\(role,\{notifyRoleListeners\}\)/);
  assert.match(demo,/state\.roleDemo = role;\s*syncLocalCustomerAgencyContext\(\);\s*invalidateLocalDocumentLibrary\(true\)/);
  assert.match(demo,/function applyDemoRole\(role,\{notifyRoleListeners=false\}=\{\}\)\s*\{[\s\S]*?syncRoleBoundControls\(\);\s*if\(notifyRoleListeners\)document\.getElementById\('roleSwitcher'\)\?\.dispatchEvent\(new Event\('change',\{bubbles:true\}\)\)/);
});

test('staff portal inbox renders and loads when navigation enters Support after role capabilities are ready',()=>{
  const routeWrapper=demo.match(/const routedGo=\([\s\S]*?;\n    routedGo\.__ocsLocalApiPanelsWrapped/)?.[0]||'';
  assert.match(routeWrapper,/document\.querySelector\('\.screen\.active'\)\?\.id==='support'\)\{renderLocalSupportWorkspace\(\{load:true\}\);renderLocalMitigationPartnerDirectory\(\);void loadLocalStaffPortalInbox\(\{refreshClaims:true\}\);void loadLocalStaffMitigationInbox\(\{refreshClaims:true\}\)\}/);
  assert.match(demo,/function renderLocalStaffPortalInbox\(\)[\s\S]*?if\(!localPortalInbox\.loaded\)\{void loadLocalStaffPortalInbox\(/);
});

test('customer photo picker advertises only JPEG and PNG, matching its local validator',()=>{
  assert.match(demo,/input\.name='localDemoFile';input\.multiple=true;input\.accept='image\/jpeg,image\/png'/);
  assert.doesNotMatch(demo,/input\.name='localDemoFile';input\.multiple=true;input\.accept='image\/\*'/);
});

test('workflow studio exposes immutable version history and guarded rollback as a new local version',()=>{
  assert.match(demo,/workflow-versions\?\$\{query\}/);
  assert.match(workflowStudioView,/if\(actions&&localActiveCapabilitiesStatus==='ready'&&localApiHasCapability\('workflows\.manage'\)\)\{const create=automationEl\('button',\{class:'btn',type:'button','data-workflow-browser-action':'new-draft'\},'＋ Nuevo borrador'\)/);
  assert.match(workflowStudioView,/renderLocalWorkflowHistory\(workspace,\{automationEl,localWorkflowWorkspace,loadLocalWorkflowVersions,localApiHasCapability,confirmLocalWorkflowRollback\}\)/);
  assert.match(workflowStudioView,/function renderLocalWorkflowHistory\(workspace,\{automationEl,localWorkflowWorkspace,loadLocalWorkflowVersions,localApiHasCapability,confirmLocalWorkflowRollback\}\)/);
  assert.match(workflowStudioView,/const versionHeading=automationEl\('div',\{class:'row'\}\);versionHeading\.append\(automationEl\('b',\{\},`Versión \$\{version\.version\}`\)/);
  assert.match(workflowStudioView,/Ver configuración de esta versión/);
  assert.match(workflowStudioView,/Revertir a esta versión/);
  assert.match(demo,/workflows\.publish/);
  assert.match(demo,/workflow-versions\/\$\{version\.id\}\/rollback/);
  assert.match(api,/existingClaimsChanged:\{type:'boolean',const:false\}/);
  assert.match(api,/agency\.workflow\.reversion_published/);
});

test('workflow API workspace invalidates agency-scoped drafts, previews and version history on context changes',()=>{
  assert.match(demo,/function localWorkflowContext\(\)\{return `\$\{localApiDemoActor\(\)\}\|\$\{state\.roleDemo\}\|\$\{staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID\}/);
  assert.match(demo,/if\(localWorkflowWorkspace\.context&&localWorkflowWorkspace\.context!==currentContext\)\{localWorkflowWorkspace\.requestToken\+\+;localWorkflowWorkspace\.versionsRequest\+\+;localWorkflowWorkspace\.previewRequest\+\+;/);
  assert.match(demo,/context!==localWorkflowContext\(\)\|\|localApiDemoActor\(\)!==actor\|\|localWorkflowWorkspace\.status!==status/);
  assert.match(demo,/request!==localWorkflowWorkspace\.versionsRequest\|\|context!==localWorkflowContext\(\)\|\|actor!==localApiDemoActor\(\)/);
  assert.match(demo,/if\(request!==localWorkflowWorkspace\.previewRequest\|\|context!==localWorkflowContext\(\)\)return/);
  assert.match(demo,/localWorkflowWorkspace\.versionsContext='';localWorkflowWorkspace\.versionsLoading=false/);
});

test('workflow editor loads only on navigation and retries locally without dropping permissions or state',()=>{
  assert.match(demo,/import\('\.\/workflow-studio-view\.js'\)/);
  assert.match(demo,/function workflowStudioContext\(\)\{return \{devMode:Boolean\(import\.meta\.env\.DEV\),state,localWorkflowWorkspace,localWorkflowContext:localWorkflowContext\(\)/);
  assert.match(demo,/workflowStudioViewPromise\.then\(module=>\{if\(module&&document\.querySelector\('\.screen\.active'\)\?\.id==='workflows'\)/);
  assert.match(demo,/Reintentar/);
  assert.match(demo,/localApiHasCapability,automationEl,toast,readBrowserDemoWorkflows,renderBrowserDemoWorkflows/);
  assert.doesNotMatch(demo,/^import .*workflow-studio-view\.js/m);
});

test('workflow and automation shell controls follow verified independent API capabilities',()=>{
  assert.match(demo,/const canManageDemoWorkflowScreen = \(screenId\) => \{/);
  assert.match(demo,/localActiveCapabilitiesStatus !== 'ready' \|\| localActiveCapabilitiesRole !== state\.roleDemo\)\) return false/);
  assert.match(demo,/screenId === 'automations'[\s\S]*?'automations\.manage'/);
  assert.match(demo,/canManageDemoAutomationSettings\(state\.roleDemo, capabilities\)/);
  assert.match(demo,/canManageDemoWorkflowSettings\(state\.roleDemo, capabilities\)/);
  assert.match(demo,/canManageDemoWorkflowScreen\(screenId\)/);
  assert.match(demo,/Requiere workflows\.manage/);
  assert.match(demo,/Requiere automations\.manage/);
});

test('workflow preview explains graph blockers and document gates without implying a runtime simulation',()=>{
  assert.match(workflowStudioView,/dataset\.workflowPreviewStatus=unreachable\.length\?'blocked':'ready'/);
  assert.match(workflowStudioView,/Vista previa bloqueada para publicar/);
  assert.match(workflowStudioView,/Corrige las transiciones y vuelve a validar/);
  assert.match(workflowStudioView,/Vista previa válida: \$\{result\.stageCount\} fases alcanzables/);
  assert.match(workflowStudioView,/La vista previa valida conectividad; no comprueba documentos reales/);
  assert.match(workflowStudioView,/Sin cambios en claims ni efectos externos/);
});

test('workflow editor validates draft graphs before API writes and focuses the exact offending line',()=>{
  const workflowForm=workflowStudioView.match(/if\(localWorkflowWorkspace\.editing!==null\)\{([\s\S]*?)\n  renderLocalWorkflowHistory\(workspace,\{automationEl,localWorkflowWorkspace,loadLocalWorkflowVersions,localApiHasCapability,confirmLocalWorkflowRollback\}\);/)?.[1]||'';
  assert.ok(workflowForm,'workflow editor form block is present');
  assert.match(workflowStudioView,/const validation=parseWorkflowForm\(raw\);if\(!validation\.ok\)/);
  assert.match(workflowStudioView,/issue\.line\?` · línea \$\{issue\.line\}`/);
  assert.match(workflowStudioView,/target\.setAttribute\('aria-invalid','true'\);target\.focus\(\)/);
  assert.match(workflowStudioView,/target\.setSelectionRange\(range\.start,range\.end\)/);
  assert.match(workflowStudioView,/const body=validation\.value;try\{const path=item\.id/);
  assert.match(workflowStudioView,/Revisa la fase inicial, las claves y las líneas de fases y transiciones/);
  assert.match(workflowForm,/form\.noValidate=true/);
  assert.match(workflowForm,/form\.querySelectorAll\('input,textarea'\)\)\{control\.dataset\.workflowFocusKey='editor:'\+control\.name;control\.setAttribute\('aria-describedby',err\.id\)\}/);
  assert.doesNotMatch(workflowForm,/reportValidity/);
});

const expectedNavigation = [
  ['INICIO', [
    ['Dashboard de agencia', 'dashboard'],
    ['Bandeja de prioridades', 'dashboard'],
    ['Actividad reciente', 'dashboard'],
  ]],
  ['CLAIMS Y CLIENTES', [
    ['Claims / cartera', 'claims'],
    ['Detalle de claim', 'claim'],
    ['Archivo de claims cerrados', 'claims'],
    ['Perfil 360 de cliente', 'customer'],
    ['Base de datos configurable', 'customdata'],
    ['Propiedades, pólizas y carriers', 'customdata'],
  ]],
  ['OPERACIONES', [
    ['Tareas / To-dos', 'tasks'],
    ['Tablero Kanban', 'tasks'],
    ['Workflow / process builder', 'workflows'],
    ['Reglas y automatizaciones', 'automations'],
    ['Calendario y recordatorios', 'calendar'],
  ]],
  ['COMUNICACIONES', [
    ['Email workspace', 'email'],
    ['Otros emails sin relación', 'email'],
    ['Llamadas y SMS', 'phone'],
    ['Aprobaciones externas', 'approvals'],
    ['Soporte y handoff', 'support'],
  ]],
  ['EXPEDIENTES Y PORTALES', [
    ['Documentos por claim', 'documents'],
    ['Templates y mapeo PDF', 'templates'],
    ['Firmas electrónicas demo', 'signatures'],
    ['Portal del cliente', 'portal'],
    ['Portal mitigation partner', 'mitigation'],
  ]],
  ['FINANZAS E INTELIGENCIA', [
    ['Mirror contable · Dashboard', 'accounting'],
    ['Leads', 'accounting'],
    ['Transactions', 'accounting'],
    ['Gastos', 'accounting'],
    ['Entradas', 'accounting'],
    ['Reportes y KPIs', 'reports'],
    ['OCS Intelligence / AI', 'ai'],
  ]],
  ['CONFIGURACIÓN Y ADMINISTRACIÓN', [
    ['Usuarios, roles y permisos', 'admin'],
    ['Branding de agencia y portal', 'admin'],
    ['Readiness y operaciones', 'readiness'],
    ['Integraciones simuladas', 'integrations'],
    ['Centro de importación', 'import'],
    ['Configuración offline', 'offline'],
    ['Backups y retención', 'backups'],
    ['Acceso temporal superadmin', 'access'],
    ['Superadmin OCS / agencias', 'superadmin'],
    ['Billing y créditos IA demo', 'superadmin'],
  ]],
];

function sidebarGroups() {
  const start = html.indexOf('<nav class="railnav">');
  const end = html.indexOf('</nav>', start);
  assert.notEqual(start, -1, 'sidebar navigation exists');
  assert.notEqual(end, -1, 'sidebar navigation closes');
  return [...html.slice(start, end).matchAll(/<div class="navgroup(?: open)?">([\s\S]*?)<\/div>/g)]
    .map(([, content]) => {
      const heading = content.match(/class="navgrouphead"[^>]*>([\s\S]*?)<\/button>/)?.[1];
      const items = [...content.matchAll(/title="([^"]+)" data-screen="([^"]+)"/g)]
        .map(([, title, route]) => [title, route]);
      return [heading ? stripTags(heading) : '', items];
    });
}

test('sidebar retains all seven named areas and all forty-one module links', () => {
  const groups = sidebarGroups();
  assert.deepEqual(groups, expectedNavigation);
  assert.equal(groups.length, 7);
  assert.equal(groups.reduce((sum, [, items]) => sum + items.length, 0), 41);
});

test('Claims quick filters, global search, and pagination compose without inline style mutations',()=>{
  const baseFilter=html.match(/window\.applyClaimsViewState=\(\)=>[^\n]+/)?.[0]||'';
  const claimsView=demo.match(/window\.applyClaimsViewState = \(\) => \{[\s\S]*?applyClaimPagination\(\);\n  \};/)?.[0]||'';
  const pagination=claimsIndexView.match(/export function applyClaimPaginationView\([\s\S]*?\n\}/)?.[0]||'';
  const search=html.match(/const applySearch=\(\)=>\{[\s\S]*?window\.applyDemoSearch=applySearch;/)?.[0]||'';
  const claimBoard=html.match(/<section id="claims"[\s\S]*?<\/section>/)?.[0]||'';
  const claimActions=demo.match(/const claimControl = event\.target\.closest\('#claims \.boardhead \.filter'\);[\s\S]*?const add = event\.target\.closest\('\[data-full-demo-action\]'\);/)?.[0]||'';
  assert.match(baseFilter,/row\.dataset\.claimFilterHidden=String\(!keep\);row\.hidden=!keep/);
  assert.match(claimsView,/row\.hidden = row\.dataset\.claimFilterHidden === 'true'/);
  assert.match(pagination,/row\.dataset\.claimFilterHidden !== 'true'/);
  assert.match(pagination,/row\.hidden = row\.dataset\.claimFilterHidden === 'true' \|\| pageHidden/);
  assert.match(search,/if\(screen\.id==='claims'\)\{window\.applyClaimsViewState\?\.\(\);return\}/);
  for(const action of ['filter','sort','group','columns','save-view'])assert.match(claimBoard,new RegExp(`data-claims-action="${action}"`));
  for(const action of ['filter','sort','group','columns','save-view'])assert.match(claimActions,new RegExp(`action === '${action}'`));
  assert.doesNotMatch(claimActions,/label\.includes\(/);
  assert.doesNotMatch(html,/document\.querySelector\('\.screen\.active'\)\?\.id==='claims'\)\{const key=t\.textContent\.toLowerCase\(\);document\.querySelectorAll\('#claims tbody tr'\)\.forEach\(row=>row\.style\.display/);
  for(const source of [baseFilter,claimsView,pagination,search])assert.doesNotMatch(source,/\.style\./);
  assert.doesNotMatch(demo,/from ['"]\.\/global-search\.js['"]/,'the larger global search controller stays out of the full demo chunk');
  assert.match(demo,/import\('\.\/global-search\.js'\)/);
  assert.match(demo,/input\.addEventListener\('focus',mount\);input\.addEventListener\('input',mount\)/);
  assert.match(demo,/context!==localGlobalSearchContext\(\)\)return null/);
  assert.match(demo,/localGlobalSearchController\.searchNow\(\)/);
  assert.match(globalSearchModule,/export function createGlobalSearchController/);
});

test('Claims filter select and tabs dispatch by stable values and remain actionable after translation',()=>{
  const claimBoard=html.match(/<section id="claims"[\s\S]*?<\/section>/)?.[0]||'';
  const applyFilter=demo.match(/function applyClaimFilter\(filter\) \{[\s\S]*?\n\}/)?.[0]||'';
  const chooseTab=demo.match(/function chooseTab\(tab\) \{[\s\S]*?\n\}/)?.[0]||'';
  const claimsTabBranch=chooseTab.match(/if \(screenId === 'claims'\) \{[\s\S]*?\n  \}/)?.[0]||'';
  const changeHandler=demo.match(/const claimsFilter = event\.target\.closest\('#claims \[data-claims-filter-select\]'\);[\s\S]*?const select = event\.target\.closest\('\.screen:not\(#claims\) \.boardhead select'\);/)?.[0]||'';
  const initialFilter=html.match(/window\.applyClaimsViewState=\(\)=>[^\n]+/)?.[0]||'';
  for(const value of ['All claims','My claims','Urgent','Awaiting carrier','Awaiting customer','Archived'])assert.match(claimBoard,new RegExp(`<option value="${value}">`));
  for(const value of ['All claims','My claims','Urgent','Awaiting carrier','Archived'])assert.match(claimBoard,new RegExp(`data-claims-filter="${value}"`));
  assert.match(claimBoard,/data-claims-filter-select/);
  assert.match(claimBoard,/data-claims-filter-select aria-label="Filtrar claims"/);
  assert.match(claimBoard,/data-claims-view-action="create"/);
  assert.match(changeHandler,/supported\.has\(claimsFilter\.value\)/);
  assert.match(changeHandler,/applyClaimFilter\(claimsFilter\.value\); save\(\)/);
  assert.match(applyFilter,/option\.value === filter/);
  assert.match(applyFilter,/tab\.dataset\.claimsFilter === filter/);
  assert.match(chooseTab,/tab\.dataset\.claimsViewAction === 'create'/);
  assert.match(chooseTab,/tab\.dataset\.claimsFilter/);
  assert.doesNotMatch(claimsTabBranch,/\/my work\/i|\/urgent\/i|\/awaiting carrier\/i|\/archive\/i/);
  assert.match(initialFilter,/dataset\.claimsFilter/);
  assert.doesNotMatch(initialFilter,/\.active'\)\?\.innerText/);
});

test('shared draft dialog and generated modal fields have accessible names',()=>{
  const dialog=html.match(/<div class="modal"[^>]*>[\s\S]*?<\/div><\/div>/)?.[0]||'';
  const modalFactory=html.match(/function modal\(kind,draftId=null\)\{[\s\S]*?mb\.classList\.add\('show'\)\}/)?.[0]||'';
  assert.match(dialog,/role="dialog" aria-modal="true" aria-labelledby="modalTitle" aria-describedby="modalDesc"/);
  assert.match(dialog,/<button[^>]*data-close[^>]*aria-label="Close dialog"/);
  for(const id of ['draft-claim-customer','draft-claim-additional-policyholder','draft-claim-loss-type','draft-claim-date-of-loss','draft-claim-loss-state','draft-claim-adjuster','draft-task-title','draft-task-claim','draft-task-assignee','draft-task-due-date','draft-task-priority','draft-task-checklist','draft-generic-title','draft-generic-claim','draft-generic-notes']){
    assert.match(modalFactory,new RegExp(`<label for="${id}">`),`${id} must have a matching label`);
    assert.match(modalFactory,new RegExp(`<(?:input|select|textarea) id="${id}"`),`${id} must identify its control`);
  }
});

test('local demo draft edits reopen the matching form and restore every stored field',()=>{
  assert.match(html,/function modal\(kind,draftId=null\)\{window\.currentLocalDraftId=draftId;mbody\.dataset\.modalKind=kind;/);
  const edit=html.match(/document\.addEventListener\('click',e=>\{const b=e\.target\.closest\('\.demo-created-record button'\);[\s\S]*?(?=document\.querySelector\('\[data-action="modal-confirm"\]'\))/)?.[0]||'';
  const save=html.match(/document\.querySelector\('\[data-action="modal-confirm"\]'\)\?\.addEventListener\('click',[\s\S]*?renderLocalDrafts\(\)\}\);/)?.[0]||'';
  for(const [label,kind] of [['Create a claim draft','new-claim'],['Create a team task','new-task'],['Compose email','compose'],['New signature packet','new-signature']])assert.match(edit,new RegExp(`'${label}':'${kind}'`));
  assert.match(edit,/const controls=\[\.\.\.mbody\.querySelectorAll\('input,select,textarea'\)\];controls\.forEach\(\(control,index\)=>\{control\.value=record\.values\?\.\[index\]\?\?''\}\)/);
  assert.match(save,/found\.values=values;found\.formKind=mbody\.dataset\.modalKind\|\|found\.formKind/);
  assert.match(save,/formKind:mbody\.dataset\.modalKind\|\|'new-event'/);
  assert.match(save,/map\(x=>x\.value\);/,'empty fields must retain their positions in the saved form values');
  assert.doesNotMatch(save,/map\(x=>x\.value\)\.filter\(Boolean\)/);
  assert.match(html,/if\(e\.key==='Escape'\)\{mb\.classList\.remove\('show'\);window\.currentLocalDraftId=null\}/);
});

test('quick Create claim enters the authenticated API workflow or the full local demo form',()=>{
  const clickBranch=html.match(/if\(a==='new-claim'\)\{[\s\S]*?\}else if\(a==='skip-onboarding'\)/)?.[0]||'';
  const genericAction=demo.match(/const action = add\?\.dataset\.fullDemoAction \|\| actionButton\?\.dataset\.action;[\s\S]*?if \(action && formMarkup\[action\]\)/)?.[0]||'';
  const shortcut=demo.match(/async function openNewClaimShortcut\(\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(clickBranch,/typeof window\.ocsOpenNewClaim==='function'/);
  assert.match(clickBranch,/event\.stopImmediatePropagation\(\);window\.ocsOpenNewClaim\(\)/);
  assert.match(genericAction,/actionScreen===\'dashboard\'&&typeof window\.ocsOpenNewClaim==='function'\)\{[\s\S]*?window\.ocsOpenNewClaim\(\);return/,'dashboard Create claim must delegate to the authenticated or local API shortcut instead of the legacy localStorage form');
  assert.match(demo,/document\.addEventListener\('click',event=>\{\s*const button=event\.target\.closest\?\.\('#dashboard \[data-action="new-claim"\]'\);[\s\S]*?event\.preventDefault\(\);event\.stopImmediatePropagation\(\);window\.ocsOpenNewClaim\(\);\s*\},true\)/,'the dashboard quick-create shortcut must intercept the legacy target-level demo listener in the capture phase');
  assert.match(shortcut,/await staffAuthSession\.inspect\(\)/);
  assert.match(shortcut,/const generation=\+\+staffClaimShortcutGeneration;const roleAtStart=state\.roleDemo;const originScreen=document\.querySelector\('\.screen\.active'\)\?\.id\|\|'dashboard';const isCurrent=\(\)=>generation===staffClaimShortcutGeneration&&state\.roleDemo===roleAtStart&&\['claims',originScreen\]\.includes\(document\.querySelector\('\.screen\.active'\)\?\.id\)/,'the quick claim guard must tolerate same-route startup events while still canceling after role changes or navigation elsewhere');
  assert.match(shortcut,/if\(mode==='demo'\)\{\s*if\(import\.meta\.env\.DEV&&localApiDemoActor\(\)&&localActiveCapabilitiesStatus!=='ready'\)\{\s*await loadLocalActiveCapabilities\(\);if\(!isCurrent\(\)\)return;\s*\}\s*if\(import\.meta\.env\.DEV&&localApiDemoActor\(\)&&localApiCanWrite\('claims\.write'\)&&localApiHasCapability\('clients\.read'\)\)\{\s*window\.go\?\.\('claims'\);if\(!isCurrent\(\)\)return;\s*requestAnimationFrame\(\(\)=>\{if\(!isCurrent\(\)\|\|document\.querySelector\('\.screen\.active'\)\?\.id!==\'claims\'\)return;const create=document\.querySelector\('#claims \[data-local-api-claims-new\]'\);if\(create\)create\.click\(\);else toast\(/,'dashboard Create claim must wait for local API capabilities, then use the same portfolio action that opens a complete claim form');
  assert.match(shortcut,/mode!=='workspace-unavailable'/);
  assert.match(shortcut,/await loadStaffClaimsPage\(\)/);
  assert.match(shortcut,/staffCapabilitiesVerified&&staffClaimsCanWrite&&staffClientsCanRead\)await openStaffClaimCreate\(\)/);
  assert.doesNotMatch(shortcut,/startLogin\(|\/v1\/auth\/oidc\/start/,'the shortcut never starts external authentication automatically');
});

test('quick New task opens the local CRUD form or the tenant-scoped task inbox',()=>{
  const clickBranch=html.match(/else if\(a==='new-task'\)\{[\s\S]*?\}else if\(a==='new-template'\)/)?.[0]||'';
  const shortcut=demo.match(/async function openNewTaskShortcut\(\)\{[\s\S]*?\n\}\nwindow\.ocsOpenNewTask/)?.[0]||'';
  assert.match(clickBranch,/typeof window\.ocsOpenNewTask==='function'/);
  assert.match(clickBranch,/event\.stopImmediatePropagation\(\);window\.ocsOpenNewTask\(\)/);
  assert.match(shortcut,/await staffAuthSession\.inspect\(\)/);
  assert.match(shortcut,/if\(mode==='demo'\)\{openForm\('new-task'\);return\}/);
  assert.match(shortcut,/mode!=='workspace-unavailable'/);
  assert.match(shortcut,/module\?\.openStaffTaskInbox\(staffAuthGateContext\(\),\{openCreate:true\}\)/);
  const taskInboxHelper=staffAuthGateView.match(/export async function openStaffTaskInbox\(context,\{[^\n]+\}=\{\}\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(taskInboxHelper,/createStaffTaskInbox\(\{client/);
  assert.match(taskInboxHelper,/context\.staffClaimsView='task-inbox';context\.renderStaffAuthGate\(\)/);
  assert.doesNotMatch(shortcut,/startLogin\(|\/v1\/auth\/oidc\/start/,'the shortcut never starts external authentication automatically');
});

test('Claims Group creates real semantic headings and keeps pagination scoped to claim rows',()=>{
  const grouping=claimsIndexView.match(/export function applyClaimGroupingView\([\s\S]*?\n\}/)?.[0]||'';
  const loader=demo.match(/function ensureClaimsIndexView\(\) \{[\s\S]*?\n\}/)?.[0]||'';
  const pagination=claimsIndexView.match(/export function applyClaimPaginationView\([\s\S]*?\n\}/)?.[0]||'';
  const projection=demo.match(/function applyClaimsIndexProjection\([\s\S]*?\n\}/)?.[0]||'';
  const viewState=demo.match(/window\.applyClaimsViewState = \(\) => \{[\s\S]*?applyClaimPagination\(\);\n  \};/)?.[0]||'';
  const groupAction=demo.match(/if \(action === 'group'\) \{[\s\S]*?return;\n      \}/)?.[0]||'';
  assert.match(grouping,/data-claim-group-heading/);
  assert.match(grouping,/cell\.scope = 'rowgroup'/);
  assert.match(grouping,/cell\.colSpan = headerCount/);
  assert.match(grouping,/tbody\.insertBefore\(heading, row\)/);
  assert.match(loader,/import\('\.\/claims-index-view\.js'\)/);
  assert.match(loader,/showClaimsIndexViewLoadError\(\)/);
  assert.match(demo,/data-claims-index-view-retry/);
  assert.doesNotMatch(demo,/^import .*claims-index-view\.js/m);
  assert.match(pagination,/!row\.hasAttribute\('data-claim-group-heading'\)/);
  assert.match(pagination,/heading\.hidden = !hasVisibleClaim/);
  assert.match(viewState,/applyClaimGrouping\(\);\n    applyClaimPagination\(\)/);
  assert.match(groupAction,/window\.applyClaimsViewState\?\.\(\)/);
  assert.match(projection,/if \(state\.claimSort\) module\.sortClaimRows\(tbody, state\.claimSort\)/);
  assert.doesNotMatch(grouping,/\.style\./);
});

test('modal and portal form visibility use the hidden state without duplicate style writes',()=>{
  const modalVisibility=demo.match(/function setModalPrimaryActionVisible\(visible\) \{[\s\S]*?\n\}/)?.[0]||'';
  const appointmentVisibility=demo.match(/const syncAppointmentFields=\(\)=>\{[\s\S]*?\};\s*category\.addEventListener/)?.[0]||'';
  assert.match(modalVisibility,/button\.hidden=!visible/);
  assert.match(appointmentVisibility,/dateField\.hidden=!active/);
  assert.match(appointmentVisibility,/appointmentNote\.hidden=!active/);
  assert.doesNotMatch(modalVisibility,/\.style\./);
  assert.doesNotMatch(appointmentVisibility,/\.style\./);
});

test('Claim screen access boundary snapshots only semantic visibility state',()=>{
  const boundary=demo.match(/function renderClaimScreenAccessBoundary\(\) \{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(boundary,/child\.dataset\.claimScreenHidden = String\(child\.hidden\)/);
  assert.match(boundary,/child\.hidden = true/);
  assert.match(boundary,/child\.hidden = child\.dataset\.claimScreenHidden === 'true'/);
  assert.doesNotMatch(boundary,/\.style\./);
});

test('signature status filters are accessible interactive tabs', () => {
  const start = html.indexOf('<section id="signatures"');
  const end = html.indexOf('</section>', start);
  const screen = html.slice(start, end);
  assert.match(screen, /role="tablist" aria-label="Signature packet views"/);
  assert.equal((screen.match(/<button type="button" class="tab(?: active)?" aria-selected="(?:true|false)">/g) || []).length, 5);
  assert.match(screen, /All envelopes <span class="count">3<\/span>/);
  assert.match(screen, /Needs my action <span class="count">0<\/span>/);
  assert.match(screen, /Waiting on signer <span class="count">1<\/span>/);
  assert.match(screen, /Completed <span class="count">1<\/span>/);
  assert.match(screen, /Declined \/ expired <span class="count">0<\/span>/);
  assert.match(demo, /runSignaturePacketDemoActionAfterLoad\(tab,module=>\{state\.signatureStatusFilter=module\.signatureStatusFilterFromLabel\(label\);save\(\);applySignaturePacketFilters\(\)/);
  assert.match(demo, /function applySignaturePacketFilters\(\)[\s\S]*?signaturePacketDemoModule\.signaturePacketMatchesFilters/);
});

test('signature demo table, counts, provider filter, and audit export follow local CRUD records', () => {
  assert.match(demo, /function renderSignaturePacketRows\(\)[\s\S]*?signaturePacketDemoModule\.renderSignaturePacketRows\(\{state,save,render,toast,logActivity,makeId,now,translatePortalPreviewText,applySignaturePacketFilters,scopeKey:currentSignatureDemoScopeKey\(\)\}\)/);
  assert.match(signatureDemo, /export function renderSignaturePacketRows\(\{ state, save, render, toast, logActivity, makeId, now, translatePortalPreviewText, applySignaturePacketFilters, scopeKey \} = \{\}\)[\s\S]*?activateSignatureDemoScope\(state,scopeKey,save\)[\s\S]*?state\.signatures\|\|\[\][\s\S]*?data-signature-local-row/);
  assert.match(signatureDemo, /data-signature-provider-filter/);
  assert.match(signatureDemo, /signaturePacketCounts\(records\)/);
  assert.match(demo, /const rows=\[\['Paquete','Claim \/ cliente','Documento','Firmante','Proveedor','Estado','Último movimiento'\],[\s\S]*?screen\.querySelectorAll\('tbody tr'\)/);
  assert.match(demo, /toast\('Actividad sintética descargada · solo filas visibles de la demo'\)/);
});

test('signature packets can reference only an available local document or template', () => {
  assert.match(demo, /\['documentId', 'Documento o template local', 'select', false, \[\]\]/);
  assert.match(demo, /function localSignatureDocumentChoices\(\)[\s\S]*?state\.documents[\s\S]*?state\.templates/);
  const resolverStart=demo.indexOf('function resolveLocalSignatureDocument(reference)');
  const resolverEnd=demo.indexOf('\nfunction upsert(',resolverStart);
  const resolver=demo.slice(resolverStart,resolverEnd);
  assert.ok(resolver.includes("['document','template'].includes(kind)"));
  assert.ok(resolver.includes('.find(item=>item.id===id)'));
  assert.match(demo, /if\(config\.kind==='signature'\)[\s\S]*?resolveLocalSignatureDocument\(values\.documentId\)[\s\S]*?No se guardó el paquete/);
  assert.match(demo, /values\.documentTitle=document\?\.title\|\|''/);
  assert.ok(demo.includes("emptyOption.textContent='Sin documento asociado'"));
});

test('signature packet list local rows follow the active language for fallbacks and dates', () => {
  assert.ok(signatureDemo.includes("translatePortalPreviewText('No document associated · demo',state.uiLanguage)"));
  assert.ok(signatureDemo.includes("state.uiLanguage==='es'?'cliente demo':'demo client'"));
  assert.ok(signatureDemo.includes("toLocaleDateString(state.uiLanguage==='es'?'es':'en')"));
  assert.ok(signatureDemo.includes("translatePortalPreviewText(item.provider||'OCS nativo · demo',state.uiLanguage)"));
});

test('selecting a locally created signature packet opens its own detail and deletion clears selection', () => {
  assert.ok(signatureDemo.includes("open.dataset.signatureOpen=item.id"));
  assert.ok(demo.includes("state.signatureSelectedPacketId=packet.id;save();render()"));
  assert.ok(signatureDemo.includes("find(item=>item.id===state.signatureSelectedPacketId)"));
  assert.ok(signatureDetail.includes("detail.className = 'card thirdcol signature-local-selected-detail'"));
  assert.ok(signatureDetail.includes("close.dataset.signatureClose = ''"));
  assert.ok(signatureDetail.includes("language === 'en' ? 'Back to packets' : 'Volver a paquetes'"));
  assert.ok(demo.includes("button.matches('[data-signature-close]')"));
  assert.ok(demo.includes("state.signatureSelectedPacketId='';save();render()"));
  assert.ok(demo.includes("state.signatureSelectedPacketId===id)state.signatureSelectedPacketId=''"));
  assert.ok(signatureDetail.includes("translate('Local demo · no legal signature, signed PDF, or external contact.', language)"));
  assert.ok(signatureDemo.includes("import('./signature-packet-detail-view.js')"));
});

test('signature demo states that providers are disconnected and labels reminders as simulations', () => {
  const start = html.indexOf('<section id="signatures"');
  const end = html.indexOf('</section>', start);
  const screen = html.slice(start, end);
  assert.match(screen, /OCS signing and DocuSign are disconnected; nothing is sent/);
  assert.match(screen, /Simulate reminder · demo only/);
  assert.match(screen, /data-signature-step aria-label="Registrar intención ficticia con consentimiento; no es firma legal"/);
  assert.match(demo, /if \(screenId === 'signatures' && \/simulate reminder\|send reminder\/i\.test\(label\)\)/);
  assert.match(demo, /toast\('Recordatorio registrado en demo · no se envió'\)/);
  assert.match(demo, /signaturePacketDemoStage/);
  assert.match(signatureDemo, /const projection=signatureDemoPacketProjection\(stage\)/);
  assert.match(signatureDemo, /const activityLabel = english[\s\S]*?confirmed a local demo intent · no legal signature[\s\S]*?confirmó una intención demo local · no es firma legal/);
  assert.match(signatureDemo, /logActivity\('signature-demo-intent-recorded', activityLabel, 'SP-0449'\)/);
  assert.match(demo, /signatureDemoIntentOpen=true;render\(\)/);
  assert.match(signatureDemo, /validateSignatureDemoIntent/);
  assert.match(signatureDetail, /function renderSignaturePacketPreview\(module, stage, setPrimaryActionVisible, language = 'es'\)[\s\S]*?Vista de paquete sintético[\s\S]*?module\.signatureDemoPacketProjection/);
  assert.match(demo, /preview packet · demo[\s\S]*?runSignaturePacketDemoActionAfterLoad\(button,module=>showSignaturePacketPreview\(module\)\)/);
  assert.doesNotMatch(demo, /if \(screenId === 'signatures' && \/preview packet · demo\/i\.test\(label\)\) \{ window\.go\?\.\('viewer'\)/);
});

test('signature controls load on demand with visible loading and retry states', () => {
  assert.doesNotMatch(demo, /from ['"]\.\/signature-packet-demo\.js['"]/);
  assert.match(demo, /if\(!screen\.classList\.contains\('active'\)\)return[\s\S]*?import\('\.\/signature-packet-demo\.js'\)/);
  assert.match(demo, /Cargando los controles de firma demo/);
  assert.match(demo, /No se pudieron cargar los controles de firma demo/);
  assert.match(demo, /retry\.textContent='Reintentar'/);
});

test('signature actions clicked during module loading replay only in the current role, agency, and screen', () => {
  const queuedAction = demo.match(/function runSignaturePacketDemoActionAfterLoad\(trigger,action\)\{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(queuedAction, /const scopeKey=currentSignatureDemoScopeKey\(\)/);
  assert.match(queuedAction, /scopeKey!==currentSignatureDemoScopeKey\(\)/);
  assert.match(queuedAction, /scopeKey!==state\.signatureDemoActiveScope/);
  assert.match(queuedAction, /trigger\.isConnected/);
  assert.match(queuedAction, /screen\.classList\.contains\('active'\)/);
  assert.match(queuedAction, /pending\.then\(run\)\.catch/);
  for (const expression of [
    /runSignaturePacketDemoActionAfterLoad\(tab,module=>\{state\.signatureStatusFilter=/,
    /runSignaturePacketDemoActionAfterLoad\(button,module=>\{if\(module\.normalizeSignatureDemoStage/,
    /runSignaturePacketDemoActionAfterLoad\(button,module=>showSignaturePacketPreview/,
    /runSignaturePacketDemoActionAfterLoad\(button,module=>\{if\(module\.normalizeSignatureDemoStage\(state\.signaturePacketDemoStage\)>=2\).*?state\.signatureDemoIntentOpen=true;render\(\)/,
  ]) assert.match(demo, expression);
});

test('a signature action is replayed after module load only while its original context remains active', async () => {
  const source = demo.match(/function runSignaturePacketDemoActionAfterLoad\(trigger,action\)\{[\s\S]*?\n\}/)?.[0];
  assert.ok(source, 'the deferred signature action helper exists');
  const deferred = () => {
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    return { promise, resolve };
  };
  const invoke = async ({ changeContext } = {}) => {
    const pending = deferred();
    const state = { roleDemo: 'Adjuster', agency: { id: 'agency-a' }, signatureDemoActiveScope: 'agency-a|Adjuster' };
    const screen = { classList: { contains: (name) => name === 'active' } };
    const trigger = { isConnected: true, closest: () => screen };
    let renderCount = 0;
    let actionCount = 0;
    const currentSignatureDemoScopeKey = () => `${state.agency.id}|${state.roleDemo}`;
    const runAction = new Function('state', 'currentSignatureDemoScopeKey', 'renderSignaturePacketRows', 'signaturePacketDemoModule', 'signaturePacketDemoModulePromise', `return (${source});`)(state, currentSignatureDemoScopeKey, () => { renderCount += 1; }, null, pending.promise);
    runAction(trigger, () => { actionCount += 1; });
    assert.equal(renderCount, 1, 'the click requests the module while it is still loading');
    if (changeContext === 'role') { state.roleDemo = 'Customer'; state.signatureDemoActiveScope = 'agency-a|Customer'; }
    if (changeContext === 'agency') { state.agency = { id: 'agency-b' }; state.signatureDemoActiveScope = 'agency-b|Adjuster'; }
    if (changeContext === 'screen') screen.classList.contains = () => false;
    if (changeContext === 'detached') trigger.isConnected = false;
    pending.resolve({ loaded: true });
    await pending.promise;
    await Promise.resolve();
    return actionCount;
  };
  assert.equal(await invoke(), 1, 'the original active click is replayed after loading');
  for (const context of ['role', 'agency', 'screen', 'detached']) {
    assert.equal(await invoke({ changeContext: context }), 0, `${context} changes discard the stale click`);
  }
});

test('route navigation closes transient modal state and clears form context', () => {
  const start = html.indexOf('function go(id,source){');
  const end = html.indexOf('\nwindow.go=go;', start);
  const navigation = html.slice(start, end);
  assert.notEqual(start, -1, 'the route function exists');
  assert.match(navigation, /modalBack\?\.classList\.contains\('show'\)\)\{modalBack\.classList\.remove\('show'\)/);
  for (const key of ['formAction', 'editId', 'emailId', 'phoneId', 'screenId']) {
    assert.ok(navigation.includes(`'${key}'`), `${key} is cleared when changing screens`);
  }
});

test('last authorized screen survives viewport reloads in the same browser session',()=>{
  assert.match(html,/sessionStorage\.setItem\(ocsLastScreenKey\(\),id\)/);
  assert.match(html,/window\.ocsLastScreen=\(\)=>\{try\{const id=sessionStorage\.getItem\(ocsLastScreenKey\(\)\);return names\[id\]\?id:''\}catch\{return ''\}\}/);
  assert.match(demo,/window\.ocsNavigationScope = \(\) => navigationSessionScope\(\{ agencyId: state\.roleDemo === 'Customer' \? LOCAL_PORTAL_DEMO_AGENCY_ID : staffAuthSession\.snapshot\.selectedAgency\?\.agencyId \|\| state\.agency\?\.id \|\| DEMO_AGENCY_ID, role: state\.roleDemo \}\)/);
  assert.match(html,/function ocsLastScreenKey\(\)\{const scope=window\.ocsNavigationScope\?\.\(\)\|\|'unscoped';return `ocs-last-screen:\$\{scope\}`\}/);
  assert.match(demo,/const rememberedRoute=window\.ocsLastScreen\?\.\(\);\s*const initialRoute=rememberedRoute&&demoRouteAccessDecision\(rememberedRoute,state\.roleDemo\)==='allowed'\?rememberedRoute:roleRoute;\s*window\.go\?\.\(initialRoute\)/);
});

test('route guard denies direct navigation before switching into a restricted screen',()=>{
  const start=demo.indexOf('const routedGo=');
  const end=demo.indexOf('routedGo.__ocsLocalApiPanelsWrapped=true',start);
  const routeGuard=demo.slice(start,end);
  assert.notEqual(start,-1,'the demo route wrapper exists');
  assert.match(routeGuard,/demoRouteAccessDecision\(requestedRoute,state\.roleDemo\)!=='allowed'\)/);
  assert.ok(routeGuard.indexOf("demoRouteAccessDecision(requestedRoute,state.roleDemo)!=='allowed'")<routeGuard.indexOf('originalGo(route,source)'),
    'unauthorized direct route requests must be stopped before original navigation changes the active screen');
  assert.match(routeGuard,/toast\(demoRouteAccessMessage\(requestedRoute,state\.roleDemo\)\);return false/);
  for(const role of ['Customer','Mitigation','Accounting']) assert.equal(demoRouteAccessDecision('approvals',role),'denied',`${role} cannot deep-link to agency approvals`);
  assert.equal(demoRouteAccessDecision('approvals','Adjuster'),'allowed','Adjuster remains authorized by the current product role matrix');
});

test('Branding navigation opens the Branding & language tab on desktop and mobile', () => {
  assert.match(html, /title="Branding de agencia y portal" data-screen="admin" data-admin-tab-target="branding"/);
  assert.match(html, /if\(item\.dataset\.adminTabTarget\)row\.dataset\.adminTabTarget=item\.dataset\.adminTabTarget/);
  assert.match(html, /if\(id==='admin'&&source\?\.dataset\?\.adminTabTarget\)document\.dispatchEvent\(new CustomEvent\('ocs:admin-tab'/);
  assert.match(demo, /document\.addEventListener\('ocs:admin-tab'/);
});

test('Users, roles and permissions navigation opens the Roles & permissions tab', () => {
  assert.match(html, /title="Usuarios, roles y permisos" data-screen="admin" data-admin-tab-target="roles"/);
  assert.match(html, /if\(item\.dataset\.adminTabTarget\)row\.dataset\.adminTabTarget=item\.dataset\.adminTabTarget/);
  assert.match(html, /if\(id==='admin'&&source\?\.dataset\?\.adminTabTarget\)document\.dispatchEvent\(new CustomEvent\('ocs:admin-tab'/);
  assert.match(demo, /document\.addEventListener\('ocs:admin-tab'/);
});

test('all Agency settings tabs wrap into a visible mobile grid without horizontal scrolling', () => {
  const settingsNav = html.match(/<div class="subnav" role="tablist" aria-label="Agency settings">([\s\S]*?)<\/div>/)?.[1] || '';
  assert.equal([...settingsNav.matchAll(/data-admin-tab="[^"]+"/g)].length, 11);
  assert.match(shellCss, /@media\(max-width:760px\)\{#admin \[role="tablist"\]\[aria-label="Agency settings"\]\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\);[^}]*overflow:visible/);
  assert.match(shellCss, /#admin \[role="tablist"\]\[aria-label="Agency settings"\]>button\{[^}]*white-space:normal/);
});

test('Properties navigation opens the Properties workspace view on desktop and compact navigation', () => {
  assert.match(html, /title="Propiedades, pólizas y carriers" data-screen="customdata" data-customdata-table="Properties"/);
  assert.match(html, /if\(item\.dataset\.customdataTable\)row\.dataset\.customdataTable=item\.dataset\.customdataTable/);
  assert.match(html, /if\(id==='customdata'&&source\?\.dataset\?\.customdataTable\)document\.dispatchEvent\(new CustomEvent\('ocs:customdata-table'/);
  assert.match(demo, /document\.addEventListener\('ocs:customdata-table'/);
  assert.match(demo, /find\(item=>item\.textContent\.trim\(\)===label\)/);
  assert.match(demo, /function renderCustomDataTable\(label\)/);
  assert.match(customDataView, /export function renderCustomDataTable\(label,context\)/);
  assert.match(customDataView, /\['Property address', 'Policyholder', 'Linked claim', 'Carrier', 'Region', 'Open claim'\]/);
  assert.match(demo, /module\.renderCustomDataTable\(label,context\);wrap\.removeAttribute\('aria-busy'\);applyModuleFilter\('customdata',state\.moduleFilters\?\.customdata\|\|''\)/);
  assert.match(customDataView, /state\.claims\.forEach\(\(claim\) => \{/);
  assert.match(customDataView, /property\.address, property\.policyholder, property\.claimId, property\.carrier, property\.region/);
});

test('Data workspace entity tabs render matching synthetic records instead of the Claims table',()=>{
  const fixtures=demo.match(/function customDataClaimFixtures\(\) \{[\s\S]*?\n\}/)?.[0]||'';
  const renderer=customDataView;
  assert.match(fixtures,/customDataClaimsTableMarkup/);
  assert.match(fixtures,/state\.claims\.forEach/);
  assert.match(renderer,/if \(label === 'Clients'\)[\s\S]*?\['Client', 'Primary property', 'Linked claims', 'Demo email', 'Open claim', 'Actions'\]/);
  assert.match(renderer,/if \(label === 'Participants'\)[\s\S]*?\['Participant', 'Demo role', 'Linked client', 'Claim', 'Open claim', 'Actions'\]/);
  assert.match(renderer,/if \(label === 'Tasks'\)[\s\S]*?\['Task', 'Linked client', 'Claim', 'Status \/ priority', 'Assignee', 'Due', 'Open claim', 'Actions'\]/);
  assert.match(renderer,/if \(label === 'Documents'\)[\s\S]*?\['Document', 'Type', 'Status \/ visibility', 'Data source', 'Actions'\]/);
  assert.match(demo,/function renderCustomDataEntityTable\(label, columns, records, emptyMessage\)/);
  assert.match(demo,/action\.dataset\.customerClaimId = record\.claimId/);
});

test('Data workspace entity tabs start unfiltered so valid rows are visible by default',()=>{
  const selection=demo.match(/if \(screenId === 'customdata'\) \{[\s\S]*?\n  \}\n  if \(screenId === 'automations'\)/)?.[0]||'';
  assert.match(selection,/const query = ''/);
  assert.match(selection,/state\.moduleFilters\.customdata = query/);
  assert.match(selection,/renderCustomDataTable\(label\)/);
});

test('Data workspace full-width Add Table tab opens its creation form',()=>{
  const selection=demo.match(/if \(screenId === 'customdata'\) \{[\s\S]*?\n  \}\n  if \(screenId === 'automations'\)/)?.[0]||'';
  assert.match(selection,/\/\^\[\+＋\]\?\\s\*table\$\/i\.test\(label\)/);
  assert.match(selection,/openForm\('new-table'\); return true/);
});

test('Data workspace CRUD actions use persisted demo entities and read-only relations route to their claim',()=>{
  const renderer=demo.match(/function renderCustomDataEntityTable\(label, columns, records, emptyMessage\) \{[\s\S]*?\n\}/)?.[0]||'';
  const tables=customDataView;
  assert.match(renderer,/columns\[index\] === 'Actions' && record\.recordId && record\.recordKind/);
  assert.match(renderer,/cell\.append\(safeButton\('Ver', 'btn sm', 'view', record\.recordId\), safeButton\('Editar', 'btn sm', 'edit', record\.recordId\), safeButton\('Eliminar', 'btn sm danger', 'delete', record\.recordId\)\)/);
  assert.doesNotMatch(renderer,/row\.append\(actions\)/);
  assert.match(renderer,/button\.dataset\.recordKind = record\.recordKind/);
  assert.match(renderer,/Clients: \['new-client', '＋ Nuevo cliente'\]/);
  assert.match(renderer,/Tasks: \['new-task', '＋ Nueva tarea'\]/);
  assert.match(renderer,/Documents: \['new-document', '＋ Nuevo documento'\]/);
  assert.match(renderer,/Participants: \['claims', 'Administrar en Claims'\]/);
  assert.match(tables,/recordKind: 'task', recordId: task\.id/);
  assert.match(tables,/recordKind: 'document'/);
  assert.match(demo,/recordButton\.closest\('\.full-demo-records'\)\?\.dataset\.kind \|\| recordButton\.dataset\.recordKind/);
  assert.match(demo,/if \(document\.querySelector\('\.screen\.active'\)\?\.id === 'customdata' && state\.activeDataTable\)[\s\S]*?applyModuleFilter\('customdata'/);
  assert.match(demo,/else if \(verb === 'delete'\) doDelete\(kind, item\.id\)/);
  assert.match(demo,/function doDelete\(kind, id\) \{[\s\S]*?askConfirmation\('Eliminar elemento de demo'/);
  assert.match(demo,/function doDeleteConfirmed\(kind, id\) \{[\s\S]*?state\[key\] = state\[key\]\.filter\(\(item\) => item\.id !== id\)/);
  assert.match(demo,/const activityType=existing\?`\$\{config\.kind\}-updated`:`\$\{config\.kind\}-created`[\s\S]*?if\(config\.kind==='report'\)logCommunicationActivity\(activityType,activityLabel,saved\.id\);else logActivity\(activityType,activityLabel,saved\.id\)/);
});

test('Data workspace reapplies the saved sort after rebuilding an entity table',()=>{
  const renderer=demo.match(/function renderCustomDataEntityTable\(label, columns, records, emptyMessage\) \{[\s\S]*?\n\}/)?.[0]||'';
  const sorter=demo.match(/function applyCustomDataTableSort\(\) \{[\s\S]*?\n\}/)?.[0]||'';
  const tables=customDataView;
  const clickHandler=demo.match(/const moduleFilterButton = event\.target\.closest\('\.screen:not\(#claims\) button\.filter'\);[\s\S]*?const staticApprove/)?.[0]||'';
  assert.match(renderer,/applyCustomDataTableSort\(\)/);
  assert.match(sorter,/state\.moduleSorts\?\.customdata === 'desc' \? -1 : 1/);
  assert.match(sorter,/querySelectorAll\('\[data-module-group-heading\]'\)\.forEach\(\(heading\) => heading\.remove\(\)\)/);
  assert.match(sorter,/if \(Number\.isInteger\(state\.moduleGroups\?\.customdata\)\) applyModuleGrouping/);
  assert.match(sorter,/sensitivity: 'base', numeric: true/);
  assert.match(demo,/const rowDirection=screenId==='customdata'&&state\.moduleSorts\?\.customdata==='desc'\?-1:1/);
  assert.match(tables,/wrap\.innerHTML = context\.getCustomDataClaimsTableMarkup\(\) \|\| ''\; applyCustomDataTableSort\(\)/);
  assert.match(tables,/applyCustomDataTableSort\(\);\s*if\(Number\.isInteger\(state\.moduleGroups\?\.customdata\)\)/);
  assert.match(clickHandler,/state\.moduleSorts \|\|= \{\}; state\.moduleSorts\[screen\.id\] = descending \? 'desc' : 'asc'/);
  assert.match(clickHandler,/if \(screen\.id === 'customdata'\) \{\s*applyCustomDataTableSort\(\); save\(\);/);
});

test('Data workspace saved views retain their source table and restore its matching tab',()=>{
  const activate=demo.match(/if \(tab\.dataset\.savedDataView\) \{[\s\S]*?return true;\s*\}/)?.[0]||'';
  const save=demo.match(/views\.unshift\(\{ id: makeId\('DV'\)[\s\S]*?\}\);/)?.[0]||'';
  const tableSelect=demo.match(/const table = document\.querySelector\('#customdata \.tabs \.tab\.active'\)\?\.textContent\.trim\(\) \|\| state\.activeDataTable \|\| 'Claims'/)?.[0]||'';
  assert.ok(tableSelect);
  assert.match(save,/table,/);
  assert.match(save,/query: state\.moduleFilters\?\.customdata \|\| ''/);
  assert.match(activate,/const table = view\.table \|\| 'Claims'/);
  assert.match(activate,/state\.activeDataTable = table/);
  assert.match(activate,/item\.textContent\.trim\(\) === table/);
  assert.match(activate,/renderCustomDataTable\(table\)/);
  assert.match(activate,/applyModuleFilter\('customdata', view\.query \|\| ''\)/);
});

test('Data workspace route synchronizes the persisted table to the visible entity tab',()=>{
  const sync=demo.match(/function syncCustomDataWorkspaceRoute\(\) \{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(sync,/const activeTab = document\.querySelector\('#customdata \.tabs \.tab\.active'\)/);
  assert.match(sync,/const changedTable = state\.activeDataTable !== table/);
  assert.match(sync,/if \(changedTable\) state\.moduleFilters\.customdata = ''/);
  assert.match(sync,/renderCustomDataTable\(table\)/);
  assert.match(sync,/applyModuleFilter\('customdata', state\.moduleFilters\.customdata \|\| ''\)/);
  assert.match(demo,/event\.detail\?\.id==='customdata'\)requestAnimationFrame\(syncCustomDataWorkspaceRoute\)/);
});

test('Data workspace saved views can be deleted only after local confirmation',()=>{
  const renderer=demo.match(/function renderSavedDataViews\(\) \{[\s\S]*?\n\}/)?.[0]||'';
  const handler=demo.match(/const savedViewRemove = event\.target\.closest\('#customdata \[data-remove-saved-data-view\]'\);[\s\S]*?const workflowDraftRemove/)?.[0]||'';
  const captureHandler=demo.match(/document\.addEventListener\('click', \(event\) => \{\n    if \(event\.target\.closest\('#customdata \[data-remove-saved-data-view\]'\)\) return;[\s\S]*?const tab = event\.target\.closest\('\.screen\.active \.tab,\.screen\.active \.subnav button'\);/)?.[0]||'';
  assert.match(renderer,/remove\.dataset\.removeSavedDataView = view\.id/);
  assert.match(renderer,/row\.className = 'saved-data-view-row'/);
  assert.match(renderer,/remove\.className = 'btn sm danger'/);
  assert.doesNotMatch(renderer,/\.style\./);
  assert.match(demoCss,/\.saved-data-view-row\{display:flex;grid-column:1\/\-1;align-items:center;gap:4px;min-width:0;width:100%\}/);
  assert.match(demoCss,/\[data-remove-saved-data-view\]\{flex:0 0 36px;width:36px;min-width:36px;padding:6px\}/);
  assert.match(captureHandler,/data-remove-saved-data-view/);
  assert.ok(captureHandler.indexOf('data-remove-saved-data-view') < captureHandler.indexOf("const tab = event.target.closest"));
  assert.match(renderer,/`Eliminar vista \$\{view\.name\}`/);
  assert.match(handler,/askConfirmation\('Eliminar vista guardada'/);
  assert.match(handler,/const views=activeSavedCollection\('savedDataViews'\);const index=views\.findIndex\(item=>item\.id===view\.id\);if\(index>=0\)views\.splice\(index,1\)/);
  assert.match(handler,/logCommunicationActivity\('data-view-deleted'/);
  assert.match(handler,/save\(\); renderSavedDataViews\(\)/);
});

test('non-Claims Group controls group local table rows instead of opening a filter dialog',()=>{
  const clickHandler=demo.match(/const moduleFilterButton = event\.target\.closest\('\.screen:not\(#claims\) button\.filter'\);[\s\S]*?const staticApprove/)?.[0]||'';
  const groupBranch=clickHandler.match(/if \(\/group\/i\.test\(label\)\)\{[\s\S]*?\n      \}/)?.[0]||'';
  const grouping=demo.match(/function applyModuleGrouping\(screenId,columnIndex,button=null\)\{[\s\S]*?\n\}/)?.[0]||'';
  const filtering=demo.match(/function applyModuleFilter\(screenId, query\) \{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(clickHandler,/if \(\/group\/i\.test\(label\)\)[\s\S]*?applyModuleGrouping\([\s\S]*?save\(\)/);
  assert.doesNotMatch(groupBranch,/openModuleFilterDialog/);
  assert.match(grouping,/headers=\[\.\.\.\(table\?\.tHead\?\.rows\?\.\[0\]\?\.cells\|\|\[\]\)\]/);
  assert.match(grouping,/groupRow\.dataset\.moduleGroupHeading='true'/);
  assert.doesNotMatch(grouping,/\.style\./);
  assert.match(demoCss,/tr\[data-module-group-heading\] > th\{text-align:left;background:var\(--surface-secondary, #f3f5f4\);font-weight:600\}/);
  assert.match(grouping,/state\.moduleGroups\[screenId\]=index/);
  assert.match(filtering,/filter\(\(row\)=>!row\.hasAttribute\('data-module-group-heading'\)\)/);
  assert.match(filtering,/groupHeadings\.forEach/);
});

test('Data workspace filter count reflects table records, not duplicated summary cards', () => {
  const filtering = demo.match(/function applyModuleFilter\(screenId, query\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(filtering, /if \(screenId === 'customdata'\) \{\s*const tableRows = \[\.\.\.screen\.querySelectorAll\('\.tablewrap tbody tr'\)\]\.filter\(\(row\) => !row\.hasAttribute\('data-module-group-heading'\)\);\s*visible = tableRows\.filter\(\(row\) => !row\.hidden\)\.length;/);
  assert.match(filtering, /Filtro local: \$\{query\} · \$\{visible\} resultados · Demo/);
});

test('row filtering, grouped headings, and column visibility use semantic hidden state instead of inline styles',()=>{
  const phoneFilters=demo.match(/function applyPhoneFilters\(\)[\s\S]*?\n\}/)?.[0]||'';
  const claimColumns=demo.match(/function applyClaimColumns\(\)[\s\S]*?\n\}/)?.[0]||'';
  const customColumns=demo.match(/function applyCustomDataColumns\(\)[\s\S]*?\n\}/)?.[0]||'';
  const moduleFilter=demo.match(/function applyModuleFilter\(screenId, query\) \{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(phoneFilters,/row\.hidden=!visible/);
  assert.match(claimColumns,/cell\.hidden = hidden\.has\(index\)/);
  assert.match(customColumns,/cell\.hidden = hidden\.has\(index\)/);
  assert.match(moduleFilter,/row\.hidden = !match/);
  assert.match(moduleFilter,/heading\.hidden=!hasVisibleRow/);
  for(const source of [phoneFilters,claimColumns,customColumns,moduleFilter])assert.doesNotMatch(source,/\.style\./);
  const columnToggleRenderers = demo.match(/columns\.forEach\(\((?:name, index|column)\) => \{[^\n]*column-toggle-label[^\n]*\}\);/g) || [];
  assert.equal(columnToggleRenderers.length,2);
  for (const renderer of columnToggleRenderers) assert.doesNotMatch(renderer,/\.style\./);
  assert.match(demoCss,/label\.field\.column-toggle-label\{display:flex;align-items:center;gap:8px\}/);
});

test('dashboard priority and approval preview layout use stylesheet classes instead of CSSOM writes',()=>{
  assert.match(demo,/section\.className='local-dashboard-priorities'/);
  assert.doesNotMatch(demo,/section\.style\.cssText=/);
  assert.match(demo,/preview\.className='smalltxt local-approval-preview'/);
  assert.doesNotMatch(demo,/preview\.style\.whiteSpace=/);
  assert.match(demoCss,/\.local-dashboard-priorities\{margin-top:18px;padding:14px;border:1px solid var\(--line\);border-radius:12px;background:var\(--white\)\}/);
  assert.match(demoCss,/\.local-approval-preview\{white-space:pre-wrap;overflow-wrap:anywhere\}/);
});

test('demo agency branding applies normalized values through a local theme stylesheet',()=>{
  const applyAgency=demo.match(/function applyAgency\(agency\) \{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(demo,/import \{ normalizeBrandColor \} from '\.\/brand-color\.js'/);
  assert.match(applyAgency,/const color = normalizeBrandColor\(agency\.color\)/);
  assert.match(applyAgency,/applyDemoAgencyTheme\(color\)/);
  assert.doesNotMatch(applyAgency,/\.style\.|setProperty\(/);
  assert.match(demo,/window\.ocsSetLocalDemoBrandingColor = \(color\) => applyDemoAgencyTheme\(color\)/);
});

test('agency onboarding has one submit owner so branding and routing run once',()=>{
  assert.doesNotMatch(html,/agencyForm\.addEventListener\(['"]submit['"]/);
  assert.equal((demo.match(/getElementById\('agencyForm'\)\?\.addEventListener\('submit'/g)||[]).length,1);
  assert.match(demo,/state\.agency = \{[\s\S]*?applyAgency\(state\.agency\)[\s\S]*?window\.go\?\.\('dashboard'\)/);
});

test('template preview zoom toggles an explicit data state instead of inline styles',()=>{
  const zoom=demo.match(/if \(screenId === 'templates' && \/\^zoom⌄\?\$\/i\.test\(label\)\) \{[^\n]*\}/)?.[0]||'';
  assert.match(html,/data-template-document-preview/);
  assert.match(zoom,/screen\.querySelector\('\[data-template-document-preview\]'\)/);
  assert.match(zoom,/preview\.dataset\.demoZoom = preview\.dataset\.demoZoom === '1\.1' \? '1' : '1\.1'/);
  assert.doesNotMatch(zoom,/\.style\./);
  assert.match(demoCss,/\.csp-static-6780014b52\{overflow:hidden\}/);
  assert.match(demoCss,/\.csp-static-fb68daa24e\[data-template-document-preview\]\[data-demo-zoom="1\.1"\]\{transform:scale\(1\.1\);transform-origin:top center\}/);
});

test('shell styles are same-origin CSS and production CSP denies inline style blocks',()=>{
  assert.doesNotMatch(html,/<style\b/i);
  assert.match(html,/<link rel="stylesheet" href="\.\/src\/index-shell\.css">/);
  for (const config of ['vite.config.js', 'scripts/vite.staff.config.js']) {
    assert.match(readFileSync(resolve(root,config),'utf8'),/plugins:\s*\[[^\]]*productionCspPlugin\(\)/);
  }
  const csp=readFileSync(resolve(root,'scripts/production-csp-plugin.js'),'utf8');
  assert.match(csp,/"style-src 'self' blob:"/);
  assert.match(csp,/"style-src-elem 'self' blob:"/);
  assert.match(csp,/"style-src-attr 'none'"/);
  assert.doesNotMatch(csp,/style-src[^\"]*unsafe-inline/);
});

test('visibility resets rely on the hidden property instead of inline display cleanup',()=>{
  assert.doesNotMatch(demo,/\.style\.removeProperty\(['"]display['"]\)|\.style\.display\s*=/);
  assert.match(demo,/child\.hidden=false;continue/);
  assert.match(demo,/child\.hidden=!visible/);
  assert.match(demo,/staticPanel\.hidden=false/);
  assert.match(demo,/seededPanel\.hidden=false/);
});

test('email inbox and intake demo states use classes rather than inline layout styles',()=>{
  const emailRender=emailWorkspaceView.match(/export function renderEmailWorkspace\(context\) \{[\s\S]*$/)?.[0]||'';
  const emailSetup=demo.match(/document\.querySelectorAll\('#email \.mailbox,#email \.mailthread'\)\.forEach\([\s\S]*?\n  \}\);/)?.[0]||'';
  assert.match(emailRender,/row\.classList\.toggle\('email-unread',isInboxMessage&&!isRead\)/);
  assert.match(emailRender,/mailbox\.querySelector\('\.mailbox-count, span'\)/);
  assert.match(emailRender,/badge\.classList\.add\('mailbox-count'\)/);
  assert.doesNotMatch(emailRender,/\.style\./);
  assert.match(emailSetup,/setAttribute\('role', 'button'\)/);
  assert.doesNotMatch(emailSetup,/\.style\./);
  assert.match(demoCss,/\.mailthread\.email-unread>b\{font-weight:750\}/);
  assert.match(demoCss,/\.mailbox-count\{float:right\}/);
  assert.match(emailIntakeDrafts,/actions\.className = 'row mt email-intake-draft-actions'/);
  assert.doesNotMatch(emailIntakeDrafts,/actions\.style\./);
  assert.match(demoCss,/\.email-intake-draft-actions\{justify-content:flex-end\}/);
  assert.match(demo,/wrap\.className = `field\$\{type === 'textarea' \? ' form-field-wide' : ''\}`/);
  assert.match(demoCss,/\.formgrid>\.form-field-wide\{grid-column:1\/1?\-1\}/);
  assert.match(demo,/image\.className = 'local-file-preview-image'/);
  assert.match(demoCss,/\.local-file-preview-image\{display:block;max-width:140px;max-height:90px;margin-top:8px;border-radius:8px\}/);
});

test('Email route renderer is loaded on demand with a visible retry after import failure',()=>{
  const loader=demo.match(/function emailWorkspaceViewContext\(\)[\s\S]*?function renderEmailWorkspace\(\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(loader,/import\('\.\/email-workspace-view\.js'\)/);
  assert.doesNotMatch(demo,/import\s+\{[^}]*renderEmailWorkspace[^}]*\}\s+from\s+['"]\.\/email-workspace-view\.js['"]/);
  assert.match(loader,/aria-busy/);
  assert.match(loader,/setAttribute\('role',emailWorkspaceViewError\?'alert':'status'\)/);
  assert.match(loader,/emailWorkspaceViewPromise=null;emailWorkspaceViewError='module-load'/);
  assert.match(loader,/retry\.addEventListener\('click',\(\)=>\{emailWorkspaceViewError='';renderEmailWorkspace\(\)\}\)/);
  assert.match(emailWorkspaceView,/export function renderEmailWorkspace\(context\)/);
});

test('calendar and customer role views use hidden for gated content instead of inline display overrides',()=>{
  const calendar=demo.match(/function renderLocalTaskCalendar\(\)\{[\s\S]*?(?=\n  function renderLocalCalendarSettings)/)?.[0]||'';
  const customers=demo.match(/function renderLocalCustomerWorkspace\(\)[\s\S]*?(?=\nfunction renderLocalCustomFields)/)?.[0]||'';
  assert.match(calendar,/head\.querySelectorAll\('button'\)\.forEach\(button=>\{button\.hidden=true\}\)/);
  assert.match(calendar,/child\.hidden=true/);
  assert.doesNotMatch(calendar,/\.style\.display/);
  assert.match(customers,/child\.hidden=!visible/);
  assert.match(customers,/child\.hidden=true/);
  assert.doesNotMatch(customers,/\.style\.display/);
  const mitigation=demo.match(/function renderLocalMitigationPortal\(\)[\s\S]*?(?=\nfunction )/)?.[0]||'';
  const roleControls=demo.match(/function syncRoleBoundControls\(\)[\s\S]*?(?=\n\})/)?.[0]||'';
  assert.match(mitigation,/staticPanel\.hidden=true/);
  assert.match(mitigation,/seededPanel\.hidden=true/);
  assert.doesNotMatch(mitigation,/setProperty\('display'/);
  assert.match(roleControls,/button\.hidden=!allowed/);
  assert.doesNotMatch(roleControls,/setProperty\('display'/);
});

test('Workflow template selector never becomes a row filter', () => {
  const filtering = demo.match(/function applyModuleFilter\(screenId, query\) \{[\s\S]*?\n\}/)?.[0] || '';
  const changeHandler = demo.match(/document\.addEventListener\('change', (?:async )?\(event\) => \{[\s\S]*?const input = event\.target\.closest\('input\[type="file"\]'\);/)?.[0] || '';
  assert.match(filtering, /if \(screenId === 'workflows'\) \{[\s\S]*?delete state\.moduleFilters\.workflows; save\(\);[\s\S]*?return;/);
  assert.match(changeHandler, /if \(event\.target\.closest\('#workflows \.boardhead select'\)\) return;/);
});

test('read-only formulas dialog has no submit action and restores modal controls after close',()=>{
  const formulas=demo.match(/if \(screenId === 'customdata' && \/\^formulas\$\/i\.test\(label\)\) \{[\s\S]*?return true;\s*\}/)?.[0]||'';
  const fields=demo.match(/if \(screenId === 'customdata' && \/\^fields⌄\?\$\/i\.test\(label\)\) \{[\s\S]*?return true;\s*\}/)?.[0]||'';
  const close=demo.match(/if \(event\.target\.closest\('#modalback \[data-close\]'\)\) \{[\s\S]*?\n    \}/)?.[0]||'';
  assert.match(formulas,/setModalPrimaryActionVisible\(false\)/);
  assert.match(formulas,/closeButton\.textContent = 'Cerrar'/);
  assert.match(fields,/setModalPrimaryActionVisible\(true\)/);
  assert.match(fields,/closeButton\.textContent = 'Cancel'/);
  assert.match(close,/setModalPrimaryActionVisible\(true\)/);
  assert.match(close,/closeButton\.textContent='Cancel'/);
  assert.match(close,/confirm\.textContent='Save draft'/);
});

test('Document Studio clears stale preview content after any mapping or selection edit', () => {
  assert.match(demo, /function invalidateDocumentStudioPreview\(\)\s*\{\s*state\.documentPreview = null;[\s\S]{0,220}El mapeo o claim cambió/);
  assert.match(documentStudioView, /const previewMatches = state\.documentPreview\.template === selectedTemplate[\s\S]{0,700}if \(!previewMatches\) state\.documentPreview = null/);
  assert.match(demo, /mapping\.pdfField = field\.value; invalidateDocumentStudioPreview\(\); save\(\)/);
  assert.match(demo, /mapping\.ocsField = field\.value; invalidateDocumentStudioPreview\(\); save\(\); renderDocumentStudio\(\)/);
  assert.match(demo, /if \(field === 'claim'\) state\.selectedDocumentClaim = event\.target\.value;\s*invalidateDocumentStudioPreview\(\); save\(\)/);
  assert.match(demo, /state\.documentMappings\.push\(\{ id: makeId\('MAP'\), pdfField: '', ocsField: 'Policyholder · nombre visible' \}\);\s*invalidateDocumentStudioPreview\(\)/);
  assert.match(demo, /state\.documentMappings = state\.documentMappings\.filter\([\s\S]*?invalidateDocumentStudioPreview\(\)/);
});

test('Document Studio generation downloads a local mapped PDF and records its synthetic metadata', () => {
  assert.doesNotMatch(demo, /import \{ renderMappedDocumentDemoPdf \} from '\.\/document-studio-pdf\.js'/);
  assert.match(demo, /async function generateDocumentStudioPdf\(preview\)[\s\S]{0,400}await import\('\.\/document-studio-pdf\.js'\)/);
  assert.match(demo, /renderMappedDocumentDemoPdf\(\{ template: preview\.template, claimId: preview\.claimId, fields: preview\.fields, language: state\.uiLanguage \}\)/);
  assert.match(demo, /new Blob\(\[artifact\.bytes\], \{ type: 'application\/pdf' \}\)/);
  assert.match(demo, /downloadLocalBlob\(new Blob\(\[artifact\.bytes\], \{ type: 'application\/pdf' \}\), artifact\.filename\)/);
  assert.match(demo, /mediaType: 'application\/pdf'[\s\S]{0,250}status: 'Generado · demo'/);
  assert.match(demo, /PDF demo descargado[\s\S]{0,80}no es legal ni se envió/);
  assert.match(documentStudioView, /button\.disabled = action === 'generate' && documentStudioPdfGenerating/);
  assert.match(demo, /state\.documentPreview !== preview \|\| document\.querySelector\('\.screen\.active'\)\?\.id !== 'templates'/);
  assert.match(demo, /catch \(error\) \{[\s\S]{0,180}No se pudo generar el PDF demo:/);
});

test('mobile layouts wrap saved-view tabs and stack integration cards', () => {
  assert.match(shellCss, /#customdata \.pagecols\{grid-template-columns:minmax\(0,1fr\)/);
  assert.match(shellCss, /#customdata \.pagecols>\.card:first-child\{display:block;overflow:visible\}/);
  assert.match(shellCss, /#customdata \.card\.flat\{[^}]*min-width:0/);
  assert.match(shellCss, /#customdata \.card\.flat>\.subnav\.mt\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(shellCss, /#integrations>\.grid[^}]*grid-template-columns:\s*minmax\(0,1fr\)!important/);
});

test('integration settings affordances stay noninteractive outside the agency Admin role', () => {
  const integrationScreen = html.match(/<section id="integrations"[\s\S]*?<\/section>/)?.[0];
  assert.ok(integrationScreen, 'integrations screen exists');
  for (const key of ['mailboxes', 'gmail-sync', 'resend-domain', 'sheet-ranges', 'vonage', 'calendar', 'migration-center', 'whatsapp', 'claude']) {
    assert.match(integrationScreen, new RegExp(`data-managed-integration-action="${key}"`));
    assert.match(integrationScreen, new RegExp(`data-managed-integration-indicator="${key}" hidden`));
  }
  assert.match(demo, /function renderIntegrationAdminActions\(\)/);
  assert.match(demo, /button\.hidden = !canManage/);
  assert.match(demo, /indicator\.dataset\.managedIntegrationIndicator/);
  assert.match(demo, /button\.dataset\.managedIntegrationAction/);
  assert.match(demo, /function renderWorkflowRoleAffordances\(\)/);
  assert.match(demo, /workflow-requirement-indicator/);
  assert.match(demo, /toggle\.removeAttribute\('role'\)/);
});

test('incoming email attachment policy is local, disabled by default, and Admin-only', () => {
  assert.match(demo,/const localEmailAttachmentPolicy=\{actor:'',request:0,policy:null/);
  assert.match(demo,/email-attachment-policy-card/);
  assert.match(demo,/Gmail is disconnected; no messages or files are read or sent\./);
  assert.match(demo,/if\(!import\.meta\.env\.DEV\)return/);
  assert.match(demo,/async function loadLocalEmailAttachmentPolicy\(\)/);
  assert.match(demo,/staffAuthSession\.snapshot\.mode==='pending'\).*await initialization/);
  assert.match(demo,/async function saveLocalEmailAttachmentPolicy\(payload\)/);
  assert.match(demo,/state\.roleDemo!=='Admin'/);
  assert.match(demo,/\['application\/pdf','PDF'\],\['image\/jpeg','JPEG'\],\['image\/png','PNG'\]/);
  assert.match(demo,/Extensiones globales permitidas/);
  assert.match(demo,/name='extension'/);
  assert.match(demo,/Extensiones por categoría de documento/);
  assert.match(demo,/name='categoryExtension'/);
  assert.match(demo,/simulator\.dataset\.emailAttachmentSimulator=''/);
  assert.match(demo,/Nombre ficticio \(no es un archivo\)/);
  assert.match(demo,/simCategory\.name='category'/);
  assert.match(demo,/Evaluar sin archivo/);
  assert.match(demo,/localCustomerRequest\('\/v1\/agency\/email-attachment-policy\/evaluate-demo'/);
  assert.match(demo,/if-match':`"\$\{policy\.version\}"`/);
  assert.doesNotMatch(demo,/evaluateIncomingAttachment\(policy,/);
  assert.match(demo,/No se leyó ni envió ningún archivo/);
  assert.match(demo,/const localEmailAttachmentPolicy=\{actor:'',request:0,policy:null,history:\[\]/);
  assert.match(demo,/async function loadLocalEmailAttachmentPolicyHistory/);
  assert.match(demo,/data-email-attachment-history-more/);
  assert.match(demo,/data-email-attachment-restore/);
  assert.match(demo,/async function restoreLocalEmailAttachmentPolicy/);
  assert.match(demo,/window\.confirm\(`¿Restaurar la versión/);
  assert.match(demo,/email-attachment-policy\/history\/\$\{version\}\/restore/);
  assert.match(demo,/No se leerán ni enviarán emails o adjuntos/);
});

test('attachment quarantine stores synthetic metadata only and labels every scan outcome as simulated',()=>{
  assert.doesNotMatch(demo,/import \{ mountAttachmentQuarantineWorkspace \} from '\.\/attachment-quarantine-workspace\.js'/,'the local admin workspace stays out of the initial demo bundle');
  assert.match(demo,/import\('\.\/attachment-quarantine-workspace\.js'\)/,'the local workspace loads on demand');
  assert.match(demo,/function localAttachmentQuarantineApi\(createApi=attachmentQuarantineApiFactory\)/);
  assert.match(demo,/if\(typeof createApi!=='function'\)throw new Error\(/);
  assert.match(demo,/createApi\(\{request:localCustomerRequest,assertAdmin:assertLocalAdmin/);
  assert.match(attachmentQuarantineApi,/async list\(cursor=null,\{status=null,ids=null\}=\{\}\)/);
  assert.match(attachmentQuarantineApi,/async create\(metadata,policy\)/);
  assert.match(attachmentQuarantineApi,/async transition\(record,command\)/);
  assert.match(demo,/attachmentQuarantineWorkspaceMount\(\{container:card,\.\.\.localAttachmentQuarantineApi\(\),canManage:\(\)=>import\.meta\.env\.DEV&&state\.roleDemo==='Admin'&&localApiHasCapability\('agency\.access\.manage'\),scopeKey:\(\)=>\[localApiDemoActor\(\),staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID,state\.roleDemo,localApiCapabilityDecision\('agency\.access\.manage'\)\]\.join\('\|'\),tenantId:staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID,intakeScopeKey:localEmailIntakeScopeKey,policy:\(\)=>localEmailAttachmentPolicy\.policy,translateText:value=>translatePortalPreviewText\(value,state\.uiLanguage\),evaluateMetadata:async\(metadata,policy\)=>\{/);
  assert.match(demo,/assertLocalAdmin=\(\)=>\{if\(!import\.meta\.env\.DEV\|\|state\.roleDemo!=='Admin'\|\|!localApiHasCapability\('agency\.access\.manage'\)\)throw Object\.assign\(new Error\([^)]*\),\{status:403\}\)\}/);
  assert.match(demo,/email-attachment-policy\/evaluate-demo/);
  assert.match(demo,/result\.body\.policyVersion!==policy\.version/);
  assert.match(demo,/listClaims:async cursor=>/);
  assert.match(demo,/registerClaimDocument:async\(record,claim\)=>/);
  assert.match(demo,/\/v1\/claims\/\$\{encodeURIComponent\(claim\.id\)\}\/documents/);
  assert.match(demo,/byteSize:null,classification:'internal'/);
  assert.match(demo,/openClaimDocument:claimId=>openLocalImportedClaim\(claimId,'documents'\)/);
  assert.match(attachmentQuarantineWorkspace,/const evaluation=await evaluateMetadata\(metadata,activePolicy\)/);
  assert.match(attachmentQuarantineWorkspace,/listQuarantineRecords,createQuarantineRecord,transitionQuarantineRecord/);
  assert.match(attachmentQuarantineWorkspace,/persistRemoteTransition\(button\.dataset\.recordId,\{type:'delete'\}\)/);
  assert.match(attachmentQuarantineWorkspace,/cleanupSoftDeletedAttachmentQuarantineAssociationDemo\(updated,\{storage\}\)/);
  assert.match(attachmentQuarantineWorkspace,/reconcileSoftDeletedAttachmentQuarantineAssociationsDemo\(\{storage,listDeletedRecords:ids=>listQuarantineRecords\(null,\{status:'deleted_local',ids\}\)\}\)/);
  assert.match(attachmentQuarantineWorkspace,/if\(!currentRequestContext\(requestScope\)\)\{clearRemoteContext\('Cambió el rol, permiso o agencia; se descartó la respuesta anterior\.'\);return\}/);
  assert.match(attachmentQuarantineWorkspace,/if\(isAuthorizationFailure\(error\)\|\|!currentRequestContext\(requestScope\)\)clearRemoteContext\('El acceso a cuarentena cambió; se borró la lista que ya no está autorizada\.'\)/);
  assert.match(attachmentQuarantineWorkspace,/function clearRemoteContext\(message\)\{remoteState\.items=\[\];remoteState\.nextCursor=null;remoteState\.annotationError='';claimChoices\.items=\[\];claimChoices\.nextCursor=null/);
  assert.match(attachmentQuarantineDemo,/export function cleanupSoftDeletedAttachmentQuarantineAssociationDemo\(record,/);
  assert.match(attachmentQuarantineDemo,/export async function reconcileSoftDeletedAttachmentQuarantineAssociationsDemo\(/);
  assert.match(attachmentQuarantineWorkspace,/load-more-records/);
  assert.match(attachmentQuarantineWorkspace,/No se muestran registros locales alternativos/);
  assert.match(attachmentQuarantineWorkspace,/disabled=true;feedback\.className='smalltxt'/);
  assert.match(attachmentQuarantineWorkspace,/finally\{submit\.disabled=false\}/);
  assert.match(attachmentQuarantineWorkspace,/Registrar metadatos en expediente demo/);
  assert.match(attachmentQuarantineWorkspace,/Abrir claim · Documentos/);
  assert.match(attachmentQuarantineWorkspace,/La elección es manual/);
  assert.match(attachmentQuarantineWorkspace,/beginAttachmentClaimDocumentRegistrationDemo/);
  assert.match(attachmentQuarantineWorkspace,/completeAttachmentClaimDocumentRegistrationDemo/);
  assert.match(attachmentQuarantineDemo,/documentRegistration:\{claimId,idempotencyKey/);
  assert.match(demo,/record\.documentRegistration\.idempotencyKey/);
  assert.match(attachmentQuarantineWorkspace,/La ficha metadata-only del expediente OCS se conservará/);
  assert.match(attachmentQuarantineWorkspace,/Solo metadatos ficticios/);
  assert.match(attachmentQuarantineWorkspace,/document\.createElement\('select'\);fileName\.name='fileName';for\(const value of SYNTHETIC_ATTACHMENT_FILE_NAMES\)/);
  assert.match(attachmentQuarantineFixtures,/SYNTHETIC_ATTACHMENT_FILE_NAMES=Object\.freeze\(\['policy-demo\.pdf','estimate-demo\.pdf','photo-demo\.jpg','invoice-demo\.pdf','correspondence-demo\.pdf','other-demo\.pdf'\]\)/);
  assert.match(attachmentQuarantineWorkspace,/no se guardan bytes y no se ejecuta ClamAV ni otro antivirus/);
  assert.match(attachmentQuarantineWorkspace,/Simular entrada de metadatos/);
  assert.match(demo,/const simName=document\.createElement\('select'\);simName\.name='fileName';for\(const value of SYNTHETIC_ATTACHMENT_FILE_NAMES\)/);
  assert.match(attachmentQuarantineWorkspace,/Simular resultado limpio/);
  assert.match(attachmentQuarantineWorkspace,/Crear borrador de clasificación/);
  assert.match(attachmentQuarantineWorkspace,/Aprobar clasificación demo/);
  assert.match(attachmentQuarantineWorkspace,/Rechazar clasificación demo/);
  assert.match(attachmentQuarantineWorkspace,/Vincular a intake demo/);
  assert.match(attachmentQuarantineWorkspace,/Desvincular borrador demo/);
  assert.match(attachmentQuarantineWorkspace,/no crea una relación real/);
  assert.match(attachmentQuarantineWorkspace,/liveIntake\.fields\.displayName/);
  assert.match(attachmentQuarantineWorkspace,/liveIntake\.reviewStatus==='pending_review'/);
  assert.match(attachmentQuarantineWorkspace,/Eliminar solo este registro ficticio de metadatos/);
  assert.doesNotMatch(attachmentQuarantineWorkspace,/type\s*=\s*['"]file['"]|fetch\s*\(|XMLHttpRequest|WebSocket/);
  assert.match(attachmentQuarantineDemo,/containsFileBytes:false/);
  assert.match(attachmentQuarantineDemo,/scannerEvidence:'simulation_only'/);
  assert.match(attachmentQuarantineDemo,/clientId:null,claimId:null,externalServices:false/);
  assert.match(attachmentQuarantineDemo,/metadataFingerprint/);
  assert.match(attachmentQuarantineDemo,/metadataFingerprint\(safeMetadata,evaluation\.policyVersion\)/);
  assert.doesNotMatch(attachmentQuarantineDemo,/evaluateIncomingAttachment/);
  assert.match(attachmentQuarantineDemo,/reviewAttachmentClassificationDraft/);
  assert.match(attachmentQuarantineDemo,/associateAttachmentClassificationDemo/);
  assert.match(attachmentQuarantineDemo,/clearAttachmentClassificationAssociationDemo/);
  assert.match(attachmentQuarantineDemo,/listIntakeLinkedAttachmentDemo/);
  assert.match(demo,/listIntakeDrafts:\(\)=>localEmailIntakeDrafts\?\.list\(\)\?\?null,loadIntakeDrafts:\(\)=>ensureLocalEmailIntakeDrafts\(\)/);
  assert.match(emailIntakeDrafts,/list: \(\) => listScoped\(\)/);
  assert.match(emailIntakeDrafts,/Adjuntos ficticios vinculados:/);
  assert.match(emailIntakeDrafts,/INCOMING_ATTACHMENT_CATEGORIES\[attachment\.category\]/);
  assert.match(emailIntakeDrafts,/solo metadatos, sin archivo ni asociación real/);
  assert.match(attachmentQuarantineDemo,/Solo se admiten cuatro campos de metadatos ficticios; no se aceptan archivos ni bytes/);
});

test('Welcome template history is paginated, tenant-bound, confirmed, and local-only',()=>{
  assert.match(demo,/welcome-template\/history\?\$\{query\}/);
  assert.match(demo,/async function loadLocalCustomerWelcomeHistory/);
  assert.match(demo,/dataset\.welcomeTemplateHistoryMore/);
  assert.match(demo,/dataset\.welcomeTemplateRestore/);
  assert.match(demo,/async function restoreLocalCustomerWelcomeTemplate/);
  assert.match(demo,/no se envía ningún email/);
  assert.match(demo,/welcome-template\/history\/\$\{version\}\/restore/);
});

test('email Starred and Archived menu actions persist locally and drive their folders', () => {
  assert.match(demo,/emailThreadFlagsForAgency\(\{scopedFlags:state\.emailThreadFlagsByAgency,legacyState:state,agencyId:activeCommunicationMatchAgencyId\(\),demoAgencyId:DEMO_AGENCY_ID\}\)/);
  assert.match(demo,/activeEmailThreadFlag\('archived',source\)/);
  assert.match(emailWorkspaceView,/Starred: \(row\) => row\.dataset\.starred === 'true'/);
  assert.match(emailWorkspaceView,/Archived: \(row\) => row\.dataset\.archived === 'true'/);
  assert.match(demo,/function updateLocalEmailThreadFlag\(flag,threadId\)/);
  assert.match(demo,/\[data-email-thread-action\]/);
  assert.match(demo,/Archivar hilo/);
  assert.match(demo,/Restaurar a Inbox/);
  assert.match(demo,/activeEmailThreadFlag\('read',threadId\)/);
  assert.match(demo,/Marcar no leído/);
  assert.match(emailWorkspaceView,/mailHead\.querySelector\('\.smalltxt'\)/);
  assert.match(emailWorkspaceView,/row\.dataset\.unread=String\(isInboxMessage&&!isRead\)/);
  assert.match(emailWorkspaceView,/folder==='Inbox'\?`· \$\{visibleCount\} mensajes demo · \$\{unreadCount\} sin leer`/);
});

test('integration activity log is informational and cannot reuse a previous modal action', () => {
  const logAction = demo.match(/if \(screenId === 'integrations' && \/integration activity log\/i\.test\(label\)\) \{([\s\S]*?)\n  \}/)?.[1];
  assert.ok(logAction, 'integration activity log action exists');
  assert.match(logAction, /delete body\.dataset\.formAction/);
  assert.match(logAction, /setModalPrimaryActionVisible\(false\)/);
  assert.doesNotMatch(logAction, /setModalPrimaryActionVisible\(true\)/);
});

test('integration requirement dialogs cannot retain a prior modal primary action', () => {
  const handler = demo.match(/if \(screenId === 'integrations'\) \{([\s\S]*?)\n  \}/)?.[1];
  assert.ok(handler, 'integration requirement dialog exists');
  assert.match(handler, /setModalPrimaryActionVisible\(false\)/);
  assert.match(handler, /Solo información · sin API, OAuth ni cuentas reales\./);
  assert.match(handler, /permanece desconectada/);
});

test('every sidebar link resolves to a rendered screen and first view is agency setup', () => {
  const screenIds = new Set([...html.matchAll(/<section id="([^"]+)" class="[^"]*screen[^"]*"/g)]
    .map(([, id]) => id));
  const links = sidebarGroups().flatMap(([, items]) => items);
  const missing = [...new Set(links.map(([, route]) => route))].filter((route) => !screenIds.has(route));
  assert.deepEqual(missing, []);
  assert.match(html, /<section id="create-agency" class="screen active"/);
});

test('workspace top navigation only highlights its matching top-level screen', () => {
  assert.match(html, /const topSection=\['dashboard','claims','workflows','integrations'\]\.includes\(id\)\?id:null/);
  assert.match(html, /\.topnav button\[data-screen\].*classList\.toggle\('active',button\.dataset\.screen===topSection\)/);
});

test('sidebar shortcuts preserve the selected subsection when they share a screen', () => {
  const buttonAttributes = (title) => {
    const escaped = title.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&');
    return html.match(new RegExp(`<button class="railbtn" title="${escaped}"([^>]*)>`))?.[1] || '';
  };
  const expectedAttributes = [
    ['Bandeja de prioridades', 'data-dashboard-focus', 'priorities'],
    ['Actividad reciente', 'data-dashboard-focus', 'activity'],
    ['Archivo de claims cerrados', 'data-claims-status', 'closed'],
    ['Tareas / To-dos', 'data-task-view', 'list'],
    ['Tablero Kanban', 'data-task-view', 'kanban'],
    ['Email workspace', 'data-email-folder', 'Inbox'],
    ['Otros emails sin relación', 'data-email-folder', 'Unrelated emails'],
    ['Mirror contable · Dashboard', 'data-accounting-nav', 'all'],
    ['Leads', 'data-accounting-nav', 'Leads'],
    ['Transactions', 'data-accounting-nav', 'Transactions'],
    ['Gastos', 'data-accounting-nav', 'Gastos'],
    ['Entradas', 'data-accounting-nav', 'Entradas'],
  ];

  for (const [title, attribute, value] of expectedAttributes) {
    assert.match(buttonAttributes(title), new RegExp(`${attribute}="${value}"`), `${title} keeps its own view context`);
  }

  assert.match(demo, /source\?\.dataset\?\.dashboardFocus==='activity'/);
  assert.match(demo, /\[data-dashboard-focus="priorities"\]/);
  assert.match(html, /ocs:claims-route/);
  assert.match(html, /ocs:tasks-view/);
  assert.match(html, /ocs:email-folder/);
  assert.match(html, /ocs:accounting-view/);
  assert.match(demo, /document\.addEventListener\('ocs:claims-route',event=>\{hydrateLocalClaimsIndexPreferences\(localApiDemoActor\(\)\);localClaimsIndex\.status=event\.detail\?\.status\|\|''/);
  assert.match(demo, /document\.addEventListener\('ocs:tasks-view',event=>\{const view=event\.detail\?\.view/);
  assert.match(demo, /document\.addEventListener\('ocs:email-folder',event=>\{const folder=event\.detail\?\.folder/);
  assert.match(demo, /document\.addEventListener\('ocs:accounting-view',event=>\{const source=event\.detail\?\.source/);
});

test('sidebar claim detail opens a permission-checked API claim in local development',()=>{
  assert.match(html,/title="Detalle de claim" data-screen="claim" data-local-api-claim-detail/);
  assert.match(html,/data-screen\]'.*window\.go\?\.\(el\.dataset\.screen,el\)/);
  assert.match(html,/item\.dataset\.localApiClaimDetail\)row\.dataset\.localApiClaimDetail=''/);
  assert.match(html,/window\.go\?\.\(item\.dataset\.screen,row\)/);
  assert.match(demo,/navigateLocalApiClaimDetail=async function\(\)[\s\S]*?localApiCapabilityDecision\('claims\.read'\)!=='allowed'[\s\S]*?await loadLocalClaimsIndex\(\)[\s\S]*?const claim=localClaimsIndex\.items\[0\][\s\S]*?openLocalApiClaimInWorkspace\(claim,false,'tasks'\)/);
  assert.match(demo,/document\.addEventListener\('click',event=>\{\s*const trigger=event\.target\?\.closest\?\.\('\[data-local-api-claim-detail\]'\)/);
});

test('customer directory distinguishes masked duplicate profiles with stable local IDs', () => {
  assert.match(demo, /customerDirectoryOptionLabels\(localClientDirectory\.items\)/);
  assert.match(demo, /clientSelect\.append\(option\)/);
});

test('claim creation guides users to the missing client relationship before opening a form', () => {
  const shortcut=demo.match(/async function openNewClaimShortcut\(\)[\s\S]*?(?=\n\}\nwindow\.ocsOpenNewClaim)/)?.[0]||'';
  assert.match(shortcut,/if\(mode==='demo'\)\{\s*if\(import\.meta\.env\.DEV&&localApiDemoActor\(\)&&localActiveCapabilitiesStatus!=='ready'\)\{\s*await loadLocalActiveCapabilities\(\);if\(!isCurrent\(\)\)return;\s*\}\s*if\(import\.meta\.env\.DEV&&localApiDemoActor\(\)&&localApiCanWrite\('claims\.write'\)&&localApiHasCapability\('clients\.read'\)\)\{\s*window\.go\?\.\('claims'\);if\(!isCurrent\(\)\)return;\s*requestAnimationFrame\(\(\)=>\{if\(!isCurrent\(\)\|\|document\.querySelector\('\.screen\.active'\)\?\.id!==\'claims\'\)return;const create=document\.querySelector\('#claims \[data-local-api-claims-new\]'\);if\(create\)create\.click\(\);else toast\(/,'the dashboard shortcut must await local API capabilities and use the same portfolio action to open the complete claim form');
  assert.match(demo, /localCustomerWorkspace\.tab='properties';localCustomerWorkspace\.editing=false;localCustomerWorkspace\.message='Este cliente no tiene una propiedad activa\. Se abrió Propiedades/);
  assert.match(demo, /localCustomerWorkspace\.tab='claims';localCustomerWorkspace\.editing=false;localCustomerWorkspace\.message='Este cliente necesita un policyholder activo/);
  assert.match(demo, /localCustomerWorkspace\.tab='claims';localCustomerWorkspace\.editing=\{kind:'claims',id:'new',selectedPropertyId:firstProperty\?\.id\|\|''/,'successful claim intake must select the Claims tab before rendering its form');
  const start=demo.indexOf('function startLocalApiClaimCreate()');
  const end=demo.indexOf('\n}',start);
  const flow=demo.slice(start,end);
  assert.ok(flow.indexOf('await loadLocalClientDirectory(true)')<flow.indexOf('await openLocalClaimCreateForm({sequence,actor,role,agencyContext:localCustomerWorkspace.agencyContext,clientId:localCustomerWorkspace.clientId,requestContextVersion:localCustomerRequestContext.version})'));
  assert.match(flow,/clientId:''/,'the dashboard create context must not pin the empty client selection before directory hydration');
  assert.match(flow,/await loadLocalClientDirectory\(true\);\s*if\(!isDirectoryCurrent\(\)\)return;[\s\S]*?context\.clientId=localCustomerWorkspace\.clientId;if\(!isCurrent\(\)\)return/,'the flow must validate actor, role and agency while loading the directory, then pin and validate the selected client');
  assert.match(demo,/customerClaimCreateContextIsCurrent\(expected,/);
  assert.match(demo,/agencyContext:currentLocalCustomerAgencyContext\(\),clientId:localCustomerWorkspace\.clientId,requestContextVersion:localCustomerRequestContext\.version/);
  assert.match(demo,/agencyContext===currentLocalCustomerAgencyContext\(\)&&localCustomerWorkspace\.clientId===clientId/);
  assert.match(demo,/if\(localCustomerWorkspace\.editing\?\.kind==='claims'&&localCustomerWorkspace\.editing\.id==='new'\)localCustomerWorkspace\.message='Borrador de claim cancelado; no se creó ningún registro\.'/,'cancelling a claim draft must clear its stale form status and confirm that nothing was created');
  assert.match(demo,/if\(event\.detail\?\.id!=='customer'\)localClaimCreateRequestSequence\+\+;/);
  assert.match(flow,/if\(!localClientDirectory\.items\.some\(item=>item\.id===localCustomerWorkspace\.clientId\)\)localCustomerWorkspace\.clientId=localClientDirectory\.items\[0\]\.id/);
  const createForm=demo.match(/async function openLocalClaimCreateForm\(context\)[\s\S]*?(?=\nfunction |\nasync function )/)?.[0]||'';
  assert.match(createForm,/localCustomerWorkspace\.data\.claims\|\|=\{body:\{items:\[\],nextCursor:null\}\};[\s\S]*?localCustomerWorkspace\.data\.properties=properties/,'a directory refresh must not leave the Claims panel without the data shell required to render the completed create form');
});

test('Customer 360 CRUD mutations stay tied to the current role and recover stale entity versions', () => {
  assert.match(demo,/function captureLocalCustomerMutationContext\(tab,capability\)/);
  assert.match(demo,/const isWorkspaceCurrent=\(\)=>Boolean\(actor\).*localCustomerWorkspace\.clientId===clientId&&isRequestContextCurrent\(localCustomerRequestContext,contextVersion\)/);
  assert.match(demo,/agencyContext===currentLocalCustomerAgencyContext\(\)/);
  assert.match(demo,/isCurrent:\(\)=>isWorkspaceCurrent\(\)&&localCustomerWorkspace\.tab===tab&&localApiCanWrite\(capability\)/);
  const save=demo.match(/async function saveLocalCustomerEntity\(form\)[\s\S]*?(?=\nfunction )/)?.[0]||'';
  assert.match(save,/const isSameWorkspace=\(\)=>context\.isWorkspaceCurrent\(\)/,'late save responses cannot clear a new agency workspace');
  assert.match(save,/if\(error\.status===412&&edit\)\{localCustomerEntityCreateAttempts\.clear\(mutationScope,mutationPayload\)/);
  assert.match(demo,/if\(error\.status===412&&edit\)\{localCustomerEntityCreateAttempts\.clear\(mutationScope,mutationPayload\);[\s\S]*?invalidateLocalCustomerRelationReadModels\(context,\{affectsClaims:true,affectsMortgages:kind==='properties',propertyId:kind==='properties'\?id:'',reload:false\}\);await loadLocalCustomerTab\(kind\)/);
  assert.match(demo,/El registro cambió en otra sesión\. Se cargaron los valores y la versión actuales/);
  assert.match(demo,/El registro cambió en otra sesión\. Se actualizaron las vistas del cliente/);
  assert.match(demo,/El perfil cambió en otra sesión\. Se cargó su versión actual/);
  const deletion=demo.match(/async function deleteLocalCustomerProfile\([\s\S]*?\n\}/)?.[0]||'';
  assert.match(deletion,/captureLocalCustomerMutationContext\('profile','clients\.write'\)/);
  assert.match(deletion,/method:'DELETE',[\s\S]*?'if-match':`"\$\{client\.version\}"`/);
  assert.match(deletion,/reconcileCustomerRelationMutation\(\{expectedAgencyId:agencyId[\s\S]*?affectsClientDirectory:true,deletedClient:true/);
  assert.match(deletion,/ya no aparece en las listas/);
  assert.match(deletion,/if\(error\.status===412\)\{await loadLocalCustomerTab\('profile'\);if\(!context\.isCurrent\(\)\)return;localCustomerWorkspace\.message='El perfil cambió en otra sesión/);
  assert.match(demo,/remove\.dataset\.localCustomerDelete='';remove\.textContent='Eliminar cliente'/);
});

test('mobile avatar exposes the demo role picker and its dismiss behavior', () => {
  assert.match(html, /<button id="rolePickerToggle"[^>]*aria-label="Cambiar rol demo"[^>]*aria-expanded="false"/);
  assert.match(shellCss, /@media\(max-width:760px\)\{\.demo-role-label\.mobile-open/);
  assert.match(html, /event\.key==='Escape'\)closeRolePicker\(\)/);
  assert.match(html, /roleSelect\.addEventListener\('change',\(\)=>\{closeRolePicker\(\)/);
});

test('import lineage offers local CSV export through all authorized cursor pages',()=>{
  assert.match(importStudioView,/Descargar trazabilidad CSV · demo local/);
  assert.match(demo,/exportLocalImportRecords\(button\)/);
  assert.match(demo,/while\(cursor\)/);
  assert.match(demo,/if\(next&&seenCursors\.has\(next\)\)/);
  assert.match(demo,/button\.dataset\.importRecordsExport/);
  assert.match(demo,/downloadImportLineageCsv\(records,/);
});

test('Import Center lineage reserves its in-flight read before waiting for demo identity',()=>{
  const records=demo.match(/async function refreshLocalImportRecords\(reset=true\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(records,/localImportRecords\.busy\)return/);
  assert.match(records,/localImportRecords\.context=context;localImportRecords\.busy=true;localImportRecords\.error='';/);
  assert.ok(records.indexOf('localImportRecords.busy=true')<records.indexOf('await staffAuthInitializationPromise'));
  assert.match(records,/document\.querySelector\('\.screen\.active'\)\?\.id!=='import'/);
  assert.match(records,/state\.roleDemo===role&&localImportBatches\.actor===selectedActor/);
  assert.match(records,/context===localImportWorkspaceContextKey\(selectedActor\)/);
});

test('Import Center approval and reversal refresh the applied lineage in the same view',()=>{
  const action=demo.match(/async function actOnLocalImportBatch\(button\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(action,/\['approve','reverse'\]\.includes\(action\)/);
  assert.match(action,/localImportRecords\.loaded=false/);
  assert.match(action,/Promise\.all\(\[refreshLocalImportBatches\(\),refreshLocalImportRecords\(true\)\]\)/);
});

test('Import Center previews exclude previously imported source rows and explain their status',()=>{
  assert.match(importStudioView,/already_imported:'Ya importada'/);
  assert.match(importStudioView,/\.counts\.already_imported/);
  assert.match(demo,/already_imported:0/);
  assert.match(api,/JOIN import_batches b ON b\.agency_id=isr\.agency_id AND b\.id=isr\.batch_id/);
  assert.match(api,/prior\.status!=='reversed'\|\|!sourceVersion\|\|prior\.source_version===sourceVersion/);
});

test('applied imports expose a guarded reversal action with dependency checks and retained lineage',()=>{
  assert.match(importStudioView,/Evaluar reversibilidad/);
  assert.match(importStudioView,/Revertir importación/);
  assert.match(demo,/trazabilidad se conservará/);
  assert.match(demo,/reversal-preview/);
  assert.match(api,/import-batch\.reverse/);
  assert.match(api,/lockImportReversalEntities/);
  assert.match(api,/import_batch\.reversed/);
  assert.match(api,/Only applied imports can be checked for reversal/);
  assert.match(reversal,/taskCount:'tarea\(s\)'/);
  assert.match(reversal,/record\.claimVersion!==record\.claimVersionAtImport/);
  assert.match(api,/status='reversed'/);
  assert.match(reversal,/cancelledApprovalCount/);
  assert.match(importStudioView,/quedarán conservadas y desvinculadas del claim/);
  assert.match(importStudioView,/Su historial no se elimina/);
});

test('all forty-one sidebar destinations are recognized by the role-aware route guard', () => {
  const roles = ['Adjuster', 'Assistant', 'Admin', 'Accounting', 'Customer', 'Mitigation', 'Superadmin'];
  const links = sidebarGroups().flatMap(([, items]) => items);
  for (const [title, route] of links) {
    assert.ok(roles.some((role) => demoRouteAccessDecision(route, role) === 'allowed'), `${title} → ${route} must be reachable by at least one role`);
  }
});

test('delegated screen navigation preserves the exact module link as active when routes are shared', () => {
  assert.match(html, /if\(btn\.dataset\.screen\)\{go\(btn\.dataset\.screen,btn\);return\}/);
});

test('mobile navigation marks only the selected module current when several modules share a screen', () => {
  assert.match(demo, /const currentModule = document\.querySelector\('\.railbtn\.active\[data-screen\]'\)/);
  assert.match(demo, /if \(source === currentModule\) \{ item\.classList\.add\('is-current'\); item\.setAttribute\('aria-current', 'page'\); \}/);
});

test('mobile navigation closes when viewport expands beyond the mobile breakpoint',()=>{
  assert.match(demo,/window\.addEventListener\('resize',\s*\(\)\s*=>\s*\{/);
  assert.match(demo,/window\.innerWidth\s*<=\s*760\s*\|\|\s*!document\.body\.classList\.contains\('mobile-nav-open'\)/);
  assert.match(demo,/document\.body\.classList\.remove\('mobile-nav-open'\)/);
  assert.match(demo,/setAttribute\('aria-expanded',\s*'false'\)/);
  assert.match(demo,/document\.getElementById\('sidebarToggle'\)\?\.focus\(\)/);
});

test('sidebar returns to its expanded default when the viewport crosses back to desktop',()=>{
  assert.match(html,/const desktopSidebarBreakpoint=window\.matchMedia\('\(max-width:760px\)'\)/);
  assert.match(html,/desktopSidebarBreakpoint\.addEventListener\('change',event=>\{/);
  assert.match(html,/if\(event\.matches\)return;/);
  assert.match(html,/if\(toggle&&!document\.body\.classList\.contains\('sidebar-expanded'\)\)toggle\.click\(\)/);
});

test('mobile navigation retains every area and module while route access remains role guarded',()=>{
  const start=demo.indexOf("const areaNames = ['Inicio', 'Claims y clientes'");
  const end=demo.indexOf("popover.classList.add('show')",start);
  const renderer=demo.slice(start,end);
  assert.match(renderer,/const areaNames = \['Inicio', 'Claims y clientes', 'Operaciones', 'Comunicaciones', 'Expedientes y portales', 'Finanzas e inteligencia', 'Configuración y administración'\]/);
  assert.match(renderer,/group\.querySelectorAll\('\.railbtn\[data-screen\]'\)\.forEach\(\(source\) => \{/);
  assert.doesNotMatch(renderer,/demoRouteAccessDecision\(source\.dataset\.screen,\s*state\.roleDemo\) !== 'allowed'\) return/);
  assert.match(renderer,/if \(routeAccess !== 'allowed'\) \{/);
  assert.match(renderer,/item\.setAttribute\('aria-description', demoRouteAccessMessage\(source\.dataset\.screen, state\.roleDemo\)\)/);
  assert.match(renderer,/if \(!items\.childElementCount\) section\.hidden = true/);
  assert.equal(demoRouteAccessDecision('claims','Superadmin'),'denied');
  assert.equal(demoRouteAccessDecision('claims','Admin'),'allowed');
  assert.equal(demoRouteAccessDecision('approvals','Accounting'),'denied');
  assert.equal(demoRouteAccessDecision('accounting','Accounting'),'allowed');
  assert.equal(demoRouteAccessDecision('approvals','Admin'),'allowed');
});

test('mobile navigation handles area expansion before the sheet outside-click closer',()=>{
  const toggleStart=demo.indexOf("const mobileGroupToggle = event.target.closest('#navPopover .mobile-nav-group > button')");
  const toggleEnd=demo.indexOf("if (document.body.classList.contains('mobile-nav-open') && !event.target.closest('#navPopover'))",toggleStart);
  assert.ok(toggleStart>=0&&toggleEnd>toggleStart,'mobile area buttons must be handled in the capture listener before outside-click handling');
  const handler=demo.slice(toggleStart,toggleEnd);
  assert.match(handler,/event\.stopImmediatePropagation\(\)/);
  assert.match(handler,/items\.hidden = !opening/);
  assert.match(handler,/setAttribute\('aria-expanded', String\(opening\)\)/);
});

test('mobile navigation traps keyboard focus in its modal sheet and restores focus on close',()=>{
  assert.match(demo,/popover\.setAttribute\('role', 'dialog'\); popover\.setAttribute\('aria-modal', 'true'/);
  assert.match(demo,/if \(event\.key === 'Tab'\) \{/);
  assert.match(demo,/const focusable = \[\.\.\.popover\.querySelectorAll/);
  assert.match(demo,/filter\(\(element\) => !element\.hidden && element\.getClientRects\(\)\.length > 0\)/);
  assert.match(demo,/event\.shiftKey && document\.activeElement === first/);
  assert.match(demo,/!event\.shiftKey && document\.activeElement === last/);
  assert.match(demo,/if \(event\.key === 'Escape'\)[\s\S]*?trigger\?\.focus\(\)/);
  assert.match(demo,/item\.addEventListener\('click', \(\) => \{ source\.click\(\);[\s\S]*?trigger\.focus\(\); \}\)/);
});

test('closed-claims navigation applies the closed status and ordinary claims navigation clears it', () => {
  assert.match(html, /title="Archivo de claims cerrados" data-screen="claims" data-claims-status="closed"/);
  assert.match(html, /ocs:claims-route/);
  assert.match(demo, /document\.addEventListener\('ocs:claims-route',event=>\{hydrateLocalClaimsIndexPreferences\(localApiDemoActor\(\)\);localClaimsIndex\.status=event\.detail\?\.status\|\|'';localClaimsIndex\.q='';localClaimsIndex\.items=\[\];localClaimsIndex\.nextCursor=null;localClaimsIndex\.loaded=false;\}\)/);
});

test('task list and Kanban routes select distinct persisted-data presentations with allowed transitions', () => {
  assert.match(html, /title="Tareas \/ To-dos" data-screen="tasks" data-task-view="list"/);
  assert.match(html, /title="Tablero Kanban" data-screen="tasks" data-task-view="kanban"/);
  assert.match(html, /ocs:tasks-view/);
  assert.match(demo, /localTasksIndex\.view==='kanban'/);
  assert.match(demo, /const transitionMap=\{open:\['in_progress','blocked','done','cancelled'\],in_progress:\['blocked','done','cancelled'\],blocked:\['open','in_progress','done','cancelled'\]\}/);
  assert.match(demo, /data-local-api-task-view/);
});

test('email workspace and unrelated-email route open distinct local folders', () => {
  assert.match(html, /title="Email workspace" data-screen="email" data-email-folder="Inbox"/);
  assert.match(html, /title="Otros emails sin relación" data-screen="email" data-email-folder="Unrelated emails"/);
  assert.match(html, /ocs:email-folder/);
  assert.match(demo, /document\.addEventListener\('ocs:email-folder',event=>\{const folder=event\.detail\?\.folder;if\(!\['Inbox','Unrelated emails'\]\.includes\(folder\)\)return;state\.emailFolder=folder;state\.activeEmail='';save\(\);renderEmailWorkspace\(\);\}\)/);
  assert.match(emailWorkspaceView, /'Unrelated emails': \(row\) => row\.dataset\.archived!=='true'&&!emailMatchFor\(row\.dataset\.emailId\) && \/no claim created\/i\.test\(row\.innerText\)/);
  assert.match(html, /data-email-folder="Inbox"/);
  assert.match(demo, /state\.emailFolder = mailbox\.dataset\.emailFolder/);
  assert.match(demo, /state\.selectedMailbox = mailbox\.dataset\.emailMailbox/);
  assert.doesNotMatch(demo.match(/const mailbox = event\.target\.closest\('#email \.mailbox'\);[\s\S]*?save\(\); renderEmailWorkspace\(\); return;/)?.[0]||'', /mailbox\.textContent/);
  assert.match(html, /if\(item\.dataset\.emailFolder\)row\.dataset\.emailFolder=item\.dataset\.emailFolder/);
  assert.match(emailWorkspaceView, /status\.textContent=matched\?`Asociado localmente · \$\{emailClaimMatchLabel\(matched\)\}`:unmatched\?'Sin asociación · pendiente de clasificar'/);
  assert.match(emailWorkspaceView, /association\.textContent=`Asociado a \$\{emailClaimMatchLabel\(matchedClaim\)\} · demo`/);
  assert.match(emailWorkspaceView, /const name = firstThread\.querySelector\('b'\)/);
  assert.match(emailWorkspaceView, /const sourceMailbox=name==='New lead form'\?'info@example\.invalid'/);
  assert.match(emailWorkspaceView, /const avatar=content\?\.querySelector\('\.row\.mt \.miniavatar'\)/);
  assert.match(emailWorkspaceView, /const attachmentCount=Number\(firstThread\.querySelector\('small'\)/);
  assert.match(emailWorkspaceView, /if\(attachment\)\{attachment\.hidden=attachmentCount===0/);
  assert.match(emailWorkspaceView, /else \{const content=screen\.querySelector\('\.mailcontent'\);if\(content\)content\.hidden=true;\}/);
  assert.match(emailWorkspaceView, /folder==='Inbox'\?`· \$\{visibleCount\} mensajes demo · \$\{unreadCount\} sin leer`:`· \$\{visibleCount\} mensajes demo`/);
  assert.match(emailWorkspaceView,/unreadCount=threads\.filter\(row=>!row\.hidden&&row\.dataset\.unread==='true'&&row\.dataset\.archived!=='true'\)\.length/);
  assert.match(demo, /renderEmailWorkspace\(\); toast\('Email asociado localmente · no se movió ni envió'\)/);
  assert.match(demo, /\^\(change claim\|match to claim\)\$/i);
});

test('email claim matching can reach authorized records beyond the first cursor page',()=>{
  const loader=demo.match(/async function loadEmailClaimMatchChoices\(body,select,\{next=false,query=localEmailMatchClaims\.query\}=\{\}\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(loader,/\/v1\/claims\?limit=50\$\{queryPart\}\$\{cursor\?`&cursor=\$\{encodeURIComponent\(cursor\)\}`:''\}/);
  assert.match(loader,/next\?appendCursorPage\(\{items:localEmailMatchClaims\.items,nextCursor:cursor\},result\.body\):result\.body/);
  assert.match(loader,/localEmailMatchClaims\.hasMore=Boolean\(localEmailMatchClaims\.cursor\)/);
  assert.match(loader,/const queryPart=searchQuery\?`&q=\$\{encodeURIComponent\(searchQuery\)\}`:''/);
  assert.match(loader,/more\.dataset\.emailMatchNext=''/);
  assert.match(demo,/if\(nextEmailMatches\).*loadEmailClaimMatchChoices\(body,select,\{next:true\}\)/);
  assert.match(demo,/searchLabel\.textContent='Buscar por número o cliente'/);
  assert.match(demo,/searchInput\.dataset\.volatileInput='true'/);
  assert.match(demo,/data-email-match-search/);
  assert.match(demo,/if\(searchEmailMatches\).*loadEmailClaimMatchChoices\(body,select,\{query:body\.querySelector\('input\[type="search"\]'\)\?\.value\|\|''\}\)/);
  assert.match(demo,/localEmailMatchClaims\.request\+\+;localEmailMatchClaims\.actor='';localEmailMatchClaims\.items=\[\];localEmailMatchClaims\.cursor='';localEmailMatchClaims\.hasMore=false/);
});

test('Customer 360 mortgages uses the tenant-scoped paginated mortgage collection',()=>{
  const mortgagesTab=demo.match(/else if\(tab==='mortgages'\)\{([\s\S]*?)\n    \}else if\(tab==='activity'/)?.[1]||'';
  assert.match(mortgagesTab,/value=await page\(`\/v1\/clients\/\$\{clientId\}\/mortgages\?status=active&limit=100`\)/);
  assert.match(demo,/if\(body\.nextCursor\)\{const more=document\.createElement\('button'\);[\s\S]{0,300}more\.dataset\.customerApiMore=''/);
  assert.match(api,/app\.get\('\/v1\/clients\/:clientId\/mortgages'/);
  assert.match(api,/canReadMortgageInScope\(db,request\.actor\)/);
});

test('Customer 360 renders mortgages once and distinguishes loading from an empty property list',()=>{
  const renderer=demo.match(/function renderLocalCustomerWorkspace\(\)[\s\S]*?\nfunction renderLocalCustomFields/)?.[0]||'';
  assert.match(renderer,/if\(localCustomerWorkspace\.tab==='mortgages'\)\{renderLocalMortgagePanel\(content\);return\}/);
  assert.doesNotMatch(renderer,/name\.textContent=item\.lenderName/);
  const mortgagePanel=demo.match(/function renderLocalMortgagePanel\(\)[\s\S]*?\nfunction appendLocalMortgagePager/)?.[0]||'';
  const customerLoader=demo.match(/async function loadLocalCustomerTab\([\s\S]*?\nasync function loadMoreLocalPolicyDocuments/)?.[0]||'';
  assert.match(mortgagePanel,/const propertySnapshot=localCustomerWorkspace\.data\.properties/);
  assert.match(mortgagePanel,/Cargando propiedades vinculadas para consultar hipotecas/);
  assert.match(mortgagePanel,/if\(propertySnapshot\.error\)/);
  assert.doesNotMatch(mortgagePanel,/loadLocalCustomerTab\('properties'\)/,'rendering a mortgage panel must not start a background request');
  assert.match(customerLoader,/else if\(tab==='mortgages'\)\{\s*if\(!localCustomerWorkspace\.data\.properties\|\|localCustomerWorkspace\.data\.properties\.error\)\{\s*try\{const properties=await localCustomerRequest\(`\/v1\/properties\?clientId=\$\{clientId\}&status=active&limit=100`,\{\},actor\);if\(!customerRecordsBelongToClient\(properties\.body\?\.items,clientId\)\)/);
  const mortgageTab=customerLoader.match(/else if\(tab==='mortgages'\)\{([\s\S]*?)\n    \}else if\(tab==='activity'/)?.[1]||'';
  assert.match(mortgageTab,/if\(isLatest\(\)&&isSameContext\(\)\)localCustomerWorkspace\.data\.properties=properties/,'a late success cannot repopulate another client or role cache');
  assert.match(mortgageTab,/catch\(error\)\{if\(isLatest\(\)&&isSameContext\(\)\)localCustomerWorkspace\.data\.properties=\{error:error\.message\}\}/,'a stale failure cannot overwrite the current client tab state');
  assert.match(customerLoader,/value=await page\(`\/v1\/clients\/\$\{clientId\}\/mortgages\?status=active&limit=100`\)/);
});

test('Customer 360 rejects document pages that do not belong to the selected client',()=>{
  const customerLoader=demo.match(/async function loadLocalCustomerTab\([\s\S]*?\nasync function loadMoreLocalPolicyDocuments/)?.[0]||'';
  assert.match(customerLoader,/else if\(tab==='documents'\)[\s\S]*?await localDocumentListWorkspace\(\)[\s\S]*?validateDocumentListPage\(response\.body,25\);if\(!customerRecordsBelongToClient\(pageData\.items,clientId\)\)throw new Error\('La API devolvió documentos que no corresponden al cliente seleccionado; se ocultaron por seguridad\.'\)/);
});

test('claim-linked detail loader validates every response against the selected claim before caching',()=>{
  assert.match(demo,/import \{ beginClaimDetailTabRequest, beginCustomerClaimDetailOperation, claimDetailResponseBelongsToClaim, claimMutationReadModelScopeMatches, claimPropertyPolicyBelongsToClaim, claimPublicationRecipientsBelongToClaim, isCurrentClaimDetailTabRequest, isCurrentCustomerClaimDetailOperation, isSameCustomerClaimDetailOperationContext, reconcileCommittedScopedMutation, runScopedCustomerClaimMutation \} from '\.\/claim-detail-response-scope\.js'/);
  const loader=demo.match(/async function loadLocalClaimLinkedDetail\([\s\S]*?\nasync function refreshLocalClaimDetailConflict/)?.[0]||'';
  assert.match(loader,/result=await localCustomerRequest\(`[\s\S]*?if\(!isCurrent\(\)\)return;if\(!claimDetailResponseBelongsToClaim\(tab,result\.body,claimId,claimRecord\?\.propertyId\)\)throw new Error\('La API devolvió datos que no corresponden al claim seleccionado; se ocultaron por seguridad\.'\);[\s\S]*?detail\.data\[tab\]=result/);
  assert.match(loader,/if\(tab==='propertyPolicy'\)[\s\S]*?claimPropertyPolicyBelongsToClaim\(body,claimRecord\)[\s\S]*?detail\.data\[tab\]=result/);
  assert.match(loader,/const requestId=beginClaimDetailTabRequest\(detail,tab\);let operation;try\{operation=beginCustomerClaimDetailOperation\(\{actor,role,agencyContext,clientId,claimId,tab,requestContextVersion:contextVersion\}\)\}catch\{const message='No se pudo validar el contexto del claim/);
  assert.match(loader,/isCurrentCustomerClaimDetailOperation\(operation,\{actor:localApiDemoActor\(\),role:state\.roleDemo,agencyContext:currentLocalCustomerAgencyContext\(\),clientId:localCustomerWorkspace\.clientId,claimId:detail\.claimId,tab:detail\.tab,requestContextVersion:localCustomerRequestContext\.version,canRead:localClaimDetailAllowed\(tab\)&&localClaimDetailCanRead\(tab\)\}\)/);
  assert.match(loader,/finally\{if\(isCurrent\(\)&&detail\.busy===tab\)\{detail\.busy='';renderLocalCustomerWorkspace\(\)\}\}/);
});

test('mortgage mutations stay bound to the client, property, role, agency, and request context that started them',()=>{
  assert.match(demo,/function localMortgageMutationContextIsCurrent\(context\)\{[\s\S]*?context\.actor===localApiDemoActor\(\)[\s\S]*?context\.agencyContext===currentLocalCustomerAgencyContext\(\)[\s\S]*?context\.clientId===localCustomerWorkspace\.clientId[\s\S]*?context\.propertyId===localMortgagePropertyId[\s\S]*?context\.agencyId===[\s\S]*?isRequestContextCurrent\(localCustomerRequestContext,context\.customerRequestVersion\)/);
  const submit=demo.match(/async function submitLocalMortgage\(form\)[\s\S]*?\n\}/)?.[0]||'';
  const archive=demo.match(/async function archiveLocalMortgage\(button\)[\s\S]*?\n\}/)?.[0]||'';
  const remove=demo.match(/async function deleteLocalMortgage\(button\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(submit,/context=\{actor,role:state\.roleDemo,agencyContext:localCustomerWorkspace\.agencyContext,clientId:localCustomerWorkspace\.clientId,propertyId:localMortgagePropertyId,agencyId:[\s\S]*?customerRequestVersion:localCustomerRequestContext\.version\}/);
  assert.match(submit,/`\/v1\/properties\/\$\{context\.propertyId\}\/mortgages/);
  assert.match(submit,/reconcileMortgageMutation\(\{expectedAgencyId:context\.agencyId[\s\S]*?if\(reconciled\.status!==\'applied\'\)return/);
  assert.match(archive,/`\/v1\/properties\/\$\{context\.propertyId\}\/mortgages\/\$\{form\.dataset\.mortgageId\}`[\s\S]*?,context\.actor\)/);
  assert.match(archive,/reconcileMortgageMutation\(\{expectedAgencyId:context\.agencyId[\s\S]*?if\(reconciled\.status!==\'applied\'\)return/);
  assert.match(remove,/method:'DELETE'/);
  assert.match(remove,/window\.confirm\(/);
  assert.match(remove,/reconcileMortgageMutation\(\{expectedAgencyId:context\.agencyId[\s\S]*?if\(reconciled\.status!==\'applied\'\)return/);
  assert.match(remove,/estados de cuenta/);
  assert.match(demo,/data-local-client-select[\s\S]*?invalidateRequestContext\(localCustomerRequestContext\);invalidateRequestContext\(localMortgageRequestContext\);localCustomerWorkspace\.busy='';localMortgageBusy=false;localMortgagePropertyId='';localMortgageLoadedPropertyId='';localMortgageItems=\[\]/);
});

test('staff claim mortgage reads and mutations are invalidated when client, claim, agency, or visibility changes',()=>{
  const context=readFileSync(resolve(root,'src/staff-mortgage-context.js'),'utf8');
  const read=demo.match(/async function loadStaffPropertyMortgages\([\s\S]*?\n\}/)?.[0]||'';
  const save=demo.match(/async function saveStaffMortgage\([\s\S]*?\n\}/)?.[0]||'';
  const archive=demo.match(/async function changeStaffMortgageStatus\([\s\S]*?\n\}/)?.[0]||'';
  const clear=demo.match(/function clearStaffClientRecords\([\s\S]*?\nfunction /)?.[0]||'';
  assert.match(demo,/function currentStaffMortgageContext\(propertyId\)[\s\S]*?staffClaimsSelectedClientId!==clientId[\s\S]*?propertyIds:staffClientRecords\?\.properties\?\.items/);
  assert.match(context,/latest\.agencyId === context\.agencyId && latest\.claimGeneration === context\.claimGeneration/);
  assert.match(read,/const context=currentStaffMortgageContext\(propertyId\)[\s\S]*?const isCurrent=\(\)=>staffMortgageRequests\.get\(propertyId\)===requestId&&staffMortgageContextCurrent\(context\)/);
  assert.match(read,/const client=await staffClaimsClientForSession\(\);if\(!isCurrent\(\)\)return;const page=await client\.readMortgages/);
  assert.match(read,/if\(!isCurrent\(\)\)return;const floor=current\?\.confirmed;[\s\S]*?row\.version<floor\.version/);
  assert.match(save,/staffClaimMutationHelpers\.saveStaffMortgageWithContext\(currentStaffAuthGateContext\(\),propertyId,form\)/);
  assert.match(archive,/staffClaimMutationHelpers\.changeStaffMortgageStatusWithContext\(currentStaffAuthGateContext\(\),propertyId,mortgage\)/);
  const mutations=readFileSync(resolve(root,'src/staff-mortgage-mutations.js'),'utf8');
  assert.match(mutations,/const client = await context\.staffClaimsClientForSession\(\);\s*if \(!active\(\) \|\| !canWrite\(context, propertyId\)\) return/);
  assert.match(mutations,/context\.staffClientCanWrite = false/);
  assert.match(mutations,/attempt\.fields, attempt\.key/);
  assert.match(mutations,/if \(active\(\)\)/);
  assert.match(clear,/staffMortgageRequests\.clear\(\)/);
});

test('staff policy draft async work is invalidated when the active claim opening changes',()=>{
  assert.match(demo,/function isCurrentStaffPolicyContext\(clientId,claimId,agencyId,claimGeneration\)\{[\s\S]*?staffClaimsGeneration===claimGeneration/);
  const policyOperations=demo.match(/async function uploadStaffPolicyDocument\([\s\S]*?\nasync function loadMoreStaffClientRecords/)?.[0]||'';
  assert.match(policyOperations,/generation=staffClaimsGeneration/,'one complete policy scope captures the claim generation');
  assert.match(policyOperations,/isCurrentStaffPolicyContext\(clientId,claimId,agencyId,generation\)/);
  assert.doesNotMatch(policyOperations,/isCurrentStaffPolicyContext\(clientId,claimId,agencyId\)/);
  for(const name of ['saveStaffPolicyDraft','submitStaffPolicyDraft','reviewStaffPolicyDraft','loadStaffPolicyApplyTargets','applyStaffPolicyDraft']){
    const operation=demo.match(new RegExp(`async function ${name}\\([\\s\\S]*?\\n\\}`))?.[0]||'';
    assert.match(operation,/currentStaffPolicyDraftScope\(documentId\)/,[name,'captures full owner plus read generation'].join(' '));
    assert.match(operation,/if\(!scope\.current\(\)/,[name,'checks the captured full scope before proceeding'].join(' '));
    assert.doesNotMatch(operation,/isCurrentStaffPolicyContext\(clientId,claimId,agencyId\)/,[name,'must not use the incomplete context guard'].join(' '));
  }
});

test('opening a different staff claim invalidates any pending activity response',()=>{
  const openClaim=demo.match(/function beginStaffClaimDetailRead\(claimId,clientId\)\{[\s\S]*?\n\}/)?.[0]||'';
  const activity=readFileSync(resolve(root,'src/staff-activity-reader.js'),'utf8');
  assert.match(openClaim,/staffActivityPage=null;staffActivityLoading=false;staffActivityError='';staffActivityGeneration\+\+/);
  assert.match(demo,/staffClaimMutationHelpers\.loadStaffActivityWithContext\(currentStaffAuthGateContext\(\),cursor\)/);
  assert.match(activity,/context\[generationField\] === generation/);
  assert.match(activity,/captureStaffClaimMutationScope\(context\)/);
});

test('claim-create pagination stays bound to its captured client, query, agency and generation',()=>{
  const more=demo.match(/async function loadMoreStaffClaimCreate\(kind\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(more,/const cursor=.*?const clientId=staffClaimCreate\.clientId;const query=staffClaimCreate\.query;const agencyId=staffAuthSession\.snapshot\.selectedAgency\?\.agencyId/);
  assert.match(more,/const client=await staffClaimsClientForSession\(\);if\(generation!==staffClaimCreate\.generation\)return/);
  assert.match(more,/client\.readClients\(\{q:query,cursor,limit:100\}\)/);
  assert.match(more,/client\.readProperties\(clientId,cursor\)/);
  assert.match(more,/client\.readPolicies\(clientId,cursor\)/);
  assert.match(more,/client\.readPolicyholders\(clientId,\{cursor,limit:100\}\)/);
  assert.equal((more.match(/agencyId!==staffAuthSession\.snapshot\.selectedAgency\?\.agencyId/g)||[]).length,3);
  assert.equal((more.match(/clientId!==staffClaimCreate\.clientId/g)||[]).length,3);
});

test('claim-create entrypoints bind reviewed hosts to current agency role Client and generation before dispatch',()=>{
 const relationship=demo.match(/async function createStaffClaimCreateRelationship\(kind,form\)[\s\S]*?\n\}/)?.[0]||'';
 const related=demo.match(/async function ensureStaffClaimRelatedPreparation\([\s\S]*?\n\}/)?.[0]||'';
 const clientCreate=demo.match(/async function ensureStaffClaimClientIntake\([\s\S]*?\n\}/)?.[0]||'';
 const claimCreate=demo.match(/async function saveStaffClaimCreation\(form\)[\s\S]*?\n\}/)?.[0]||'';
 for(const host of[related,clientCreate]){assert.match(host,/const current=\(\)=>staffAuthSession.snapshot===snapshot&&state.roleDemo===role&&generation===staffClaimCreate.generation&&clientId===staffClaimCreate.clientId/);assert.match(host,/await staffClaimsClientForSession\(\);if\(!current\(\)\)return null/)}
 assert.match(relationship,/host.startPolicyholder\(fields\)/);
 assert.match(claimCreate,/const host=await ensureStaffClaimCreateReview\(\);if\(!host\?\.current\(\)\)return/);
 assert.doesNotMatch(relationship,/client.createPolicyholder|prepareClaimCreateRelationshipRetry/);
 assert.doesNotMatch(claimCreate,/client\.createClaim/);
});

test('Property Mortgage and Policyholder preparation delegate to reviewed shared recovery without any legacy direct writer',()=>{
 const relationship=demo.match(/async function createStaffClaimCreateRelationship\(kind,form\)[\s\S]*?\n\}/)?.[0]||'';
 assert.match(relationship,/host.startProperty\(fields\)/);assert.match(relationship,/host.startPolicyholder\(fields\)/);
 assert.doesNotMatch(relationship,/client.createProperty|client.createMortgage|client.createPolicyholder|prepareClaimCreateRelationshipRetry/);
 assert.match(demo,/await ensureStaffClaimRelatedPreparation\(\);if\(generation!==staffClaimCreate.generation\)return/);
});

test('claim creation retains its idempotency key while an ambiguous submission is retried',()=>{
  const claimCreate=demo.match(/async function saveStaffClaimCreation\(form\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(claimCreate,/host.start\(staffClaimCreate.values\)/);
  assert.match(demo,/createStaffClaimCreateReview\(\{client,clientId/);
  assert.doesNotMatch(claimCreate,/prepareClaimCreateRetry|createClaim/);
  assert.match(demo,/claimRetry:null/);
  assert.match(demo,/if\(staffClaimCreate\.clientId!==clientId\)\{staffClaimCreate\.policyUpload=\{busy:false,error:'',message:'',file:null,idempotencyKey:'',document:null\};staffClaimCreate\.relationshipDrafts=\{property:null,policyholder:null\};staffClaimCreate\.claimRetry=null\}/);
  assert.match(demo,/staffClaimCreate\.claimRetry=null/);
});

test('Claim preparation Client creation delegates to shared intake and its actor scoped durable recovery',()=>{
 const create=demo.match(/async function createStaffClaimCreateClient\(\)\{([\s\S]*?)\n\}/)?.[1]||'';
 assert.match(create,/ensureStaffClaimClientIntake\(\{open:true\}\)/);
 assert.doesNotMatch(create,/prepareClaimCreateClientRetry|client\.createClient/);
 assert.match(demo,/const host=createStaffClaimClientIntake\(\{client,getContext:/);
 assert.match(demo,/if\(open\|\|host.active\(\)\)\{staffClaimCreate.clientFormOpen=true;await host.open\(\)\}/);
 assert.match(staffClaimCreateView,/if\(staffClaimClientIntake\?\.active\(\)\)\{staffClaimClientIntake.mount\(section\);return section;\}/);
 assert.match(demo,/staffClaimCreate.clients=\[row,/);
 assert.match(demo,/loadStaffClaimCreateClient\(row.id\)/);
});

test('agency Welcome delegates to scoped draft editor while retaining exact original PATCH retry contract',()=>{
 const editor=readFileSync(resolve(root,'src/staff-welcome-template-editor.js'),'utf8');
 const save=demo.match(/async function saveStaffWelcomeTemplate\(\)[\s\S]*?\n\}/)?.[0]||'';
 assert.match(save,/saveStaffWelcomeTemplateEditor/);assert.match(save,/retryable:retryableMutationOutcome/);assert.match(save,/if\(!owner.current\(\)\)return/);
 assert.match(editor,/prepareWelcomeTemplateRetry\(pending,/);assert.match(editor,/if-match[^}]*retry\.version/);assert.match(editor,/idempotency-key':retry\.idempotencyKey/);assert.match(editor,/body:JSON\.stringify\(retry\.payload\)/);
 assert.match(editor,/readCapabilitiesSnapshot\(\)/);assert.match(editor,/caps\.capabilities\.includes\('claims.read'\)/);assert.match(editor,/caps\.capabilities\.includes\('approvals.write'\)/);
 assert.match(staffClaimCreateView,/renderStaffWelcomeTemplate/);
 const fields=['subject','body','subjectEs','bodyEs'],fieldAttributes=['data-staff-welcome-subject','data-staff-welcome-body','data-staff-welcome-subject-es','data-staff-welcome-body-es'];
 const labels={es:['Asunto · inglés','Contenido · inglés','Asunto · español','Contenido · español'],en:['Subject · English','Content · English','Subject · Spanish','Content · Spanish']};
 for(const [uiLanguage,retryLabel,retryNotice,readOnlyNotice] of [
  ['es','Reintentar guardado','La respuesta pudo perderse. Reintenta para resolver el mismo guardado; la plantilla está bloqueada.','Acceso de solo lectura: se necesita approvals.write para cambiar esta plantilla.'],
  ['en','Retry save','The response may have been lost. Retry to resolve the same save; the template is locked.','Read-only access: approvals.write is required to change this template.'],
 ]){
  const doc=sourceDocument(uiLanguage),owner={agencyId:'agency-a',actorId:'member-a',role:'agency_admin',current:()=>true};
  const saved={subject:'Saved subject EN',body:'Saved body EN',subjectEs:'Asunto guardado ES',bodyEs:'Contenido guardado ES',version:3,externalServices:false};
  const payload={subject:'Reviewed subject EN',body:'Reviewed body EN',subjectEs:'Asunto revisado ES',bodyEs:'Contenido revisado ES'};
  let saves=0,refreshes=0;
  const makeView=state=>{
   const root=renderStaffWelcomeTemplate({document:doc,state,owner,save:()=>{saves++},refresh:()=>{refreshes++},render:()=>{},uiLanguage});
   doc.body.append(root);
   return root;
  };
  const retryState={welcomeTemplate:saved,welcomeCanWrite:true,welcomeLoading:false,welcomeSaving:false,welcomeRetry:{agencyId:owner.agencyId,actorId:owner.actorId,role:owner.role,version:3,payload},welcomeConflict:false,welcomeConflictReady:true,welcomeError:''};
  const retryView=makeView(retryState),retryNodes=retryView.querySelectorAll('*');
  const retryFields=fieldAttributes.map(attribute=>retryNodes.find(node=>node.getAttribute(attribute)!==null));
  const actions=Object.fromEntries(retryNodes.filter(node=>node.dataset.staffWelcomeTemplateAction).map(node=>[node.dataset.staffWelcomeTemplateAction,node]));
  assert.ok(retryFields.every(Boolean));
  assert.deepEqual(retryFields.map(node=>node.getAttribute('aria-label')),labels[uiLanguage]);
  assert.deepEqual(retryFields.map(node=>node.value),fields.map(key=>payload[key]));
  assert.ok(retryFields.every(node=>node.disabled&&!node.readOnly),'A pending retry locks all reviewed fields.');
  assert.equal(actions.save.textContent,retryLabel);
  assert.equal(actions.save.disabled,false,'The retry action remains available.');
  assert.equal(actions.refresh.disabled,true,'A fresh read cannot replace the pending retry.');
  assert.ok(sharedText(retryView).includes(retryNotice));
  actions.save.events.click();actions.refresh.events.click();
  assert.equal(saves,1);assert.equal(refreshes,0,'The retry and disabled refresh controls keep their view bindings.');

  const readOnlyState={welcomeTemplate:saved,welcomeCanWrite:false,welcomeLoading:false,welcomeSaving:false,welcomeRetry:null,welcomeConflict:false,welcomeConflictReady:true,welcomeError:''};
  const readOnlyView=makeView(readOnlyState),readOnlyNodes=readOnlyView.querySelectorAll('*');
  const readOnlyFields=fieldAttributes.map(attribute=>readOnlyNodes.find(node=>node.getAttribute(attribute)!==null));
  const readOnlyActions=Object.fromEntries(readOnlyNodes.filter(node=>node.dataset.staffWelcomeTemplateAction).map(node=>[node.dataset.staffWelcomeTemplateAction,node]));
  assert.ok(readOnlyFields.every(Boolean));
  assert.deepEqual(readOnlyFields.map(node=>node.getAttribute('aria-label')),labels[uiLanguage]);
  assert.deepEqual(readOnlyFields.map(node=>node.value),fields.map(key=>saved[key]));
  assert.ok(readOnlyFields.every(node=>node.tagName==='textarea'&&!node.disabled&&node.readOnly&&node.tabIndex===0),
   'Saved bilingual content stays keyboard-readable without granting editing.');
  assert.ok(sharedText(readOnlyView).includes(readOnlyNotice));
  assert.equal(readOnlyActions.save.disabled,true);
  assert.equal(readOnlyActions.refresh.disabled,false);
  readOnlyActions.save.events.click();readOnlyActions.refresh.events.click();
  assert.equal(saves,1,'The disabled read-only save action cannot call the writer.');
  assert.equal(refreshes,1,'The accessible read-only view still offers an explicit refresh.');
 }
});

test('dedicated Staff role capabilities has its own authority-gated launcher beside the other admin surfaces', () => {
  const entry = readFileSync(resolve(root, 'src/staff-entry.js'), 'utf8');
  const adapter = readFileSync(resolve(root, 'src/staff-entry-role-capabilities-admin.js'), 'utf8');
  assert.match(entry, /roleCapabilitiesManage=selectedAgency\.role==='agency_admin'&&snapshot\.role==='agency_admin'[\s\S]*?snapshot\.capabilities\.includes\('agency\.access\.manage'\)/);
  assert.match(entry, /if\(roleCapabilitiesManage\)add\(t\('Roles y permisos','Role permissions'\),openRoleCapabilitiesAdmin\)\.dataset\.staffRoleCapabilitiesOpen=''/);
  assert.match(entry, /if\(customFieldsManage\)add\(t\('Alcance y visibilidad','Access scope and visibility'\),openAccessPoliciesAdmin\)\.dataset\.staffAccessPoliciesOpen=''/);
  assert.match(entry, /Plantilla de bienvenida · ES\/EN/);
  assert.match(entry, /Logo y marca del Portal/);
  assert.match(adapter, /requireAuthority\(\)[\s\S]*?client\[name\][\s\S]*?requireAuthority\(\)/);
});

test('Welcome template ownership binds preparation and authenticated actor rather than the selected Client',()=>{
 const owner=demo.match(/function currentStaffWelcomeTemplateOwner\(\)[\s\S]*?\n\}/)?.[0]||'';
 for(const part of['staffClaimCreate===preparation','staffAuthSession.snapshot===snapshot','agencyId===agencyId','membershipId===actorId','role===role','state.roleDemo===demoRole'])assert.ok(owner.includes(part),part);
 assert.doesNotMatch(owner,/clientId|generation/);
 const editor=readFileSync(resolve(root,'src/staff-welcome-template-editor.js'),'utf8');
 assert.match(editor,/editors\.get\(state\)===entry/);assert.match(editor,/entry\.saving===token/);assert.match(editor,/entry\.reading===token/);
 assert.match(demo,/if\(templateOwner.current\(\)\)await readStaffWelcomeTemplate/);
});

test('opening a different staff claim clears and invalidates relationship history immediately',()=>{
  const openClaim=demo.match(/function beginStaffClaimDetailRead\(claimId,clientId\)\{[\s\S]*?\n\}/)?.[0]||'';
  const history=readFileSync(resolve(root,'src/staff-relationship-history-reader.js'),'utf8');
  assert.match(openClaim,/staffRelationshipHistoryPage=null;staffRelationshipHistoryLoading=false;staffRelationshipHistoryError='';staffRelationshipHistoryGeneration\+\+/);
  assert.match(openClaim,/staffRelationshipRestoreConfirmation=null;staffRelationshipRestoreBusy=false;staffRelationshipHistoryMessage=''/);
  assert.match(demo,/staffClaimMutationHelpers\.loadStaffRelationshipHistoryWithContext\(currentStaffAuthGateContext\(\),cursor\)/);
  assert.match(history,/captureStaffHistoryScope\(context, 'staffRelationshipHistoryGeneration'\)/);
  assert.match(history,/if \(!active\(\)\) return/);
});

test('staff claim hydration binds auth/Claim-client before every asynchronous boundary',()=>{
  const reset=demo.match(/function beginStaffClaimDetailRead\(claimId,clientId\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(reset,/staffClaimDocumentPanel\?\.dispose\?\.\(\);staffClaimDocumentPanel=null/);
  assert.match(staffCoreClaimModule,/const client=await context\.staffClaimsClientForSession\(\);if\(!scope\.current\(\)\)return/);
  assert.match(staffCoreClaimModule,/await client\.read\(claimId,clientId\);if\(!scope\.current\(\)\)return/);
  assert.match(staffCoreClaimModule,/await client\.readCapabilitiesSnapshot\(\);if\(!scope\.current\(\)\)return/);
  assert.match(staffCoreClaimModule,/const module=await context\.loadStaffClaimDocumentModule\(\);if\(!documentCurrent\(\)/);
  assert.match(staffCoreClaimModule,/documentGeneration=context\.staffDocumentReadGeneration\?\?0/,'document epoch also fences retired imports');
  assert.match(staffCoreClaimModule,/onAuthError:async error=>\{if\(!current\(\)\)return;[\s\S]*?context\.redactStaffDocumentsAfterDeniedRead\(error\.message\);return\}context\.staffCapabilitiesVerified=false;await redactStaffClaimScopeAfterDeniedRead/);
  assert.match(staffCoreClaimModule,/disable\(context\);context\.staffClaimsEditMessage=/);
});

test('staff client record pagination keeps its cursor bound to the client and claim that created it',()=>{
  assert.match(demo,/staffClaimMutationHelpers\.loadMoreStaffClientRecordsWithContext\(currentStaffAuthGateContext\(\),kind\)/);
  assert.match(staffDossierModule,/cursor=record\.nextCursor/);
  assert.match(staffDossierModule,/context\.staffClientRecords\?\.\[kind\]===record/);
  assert.match(staffDossierModule,/const parent=kind==='claimDocuments'\?scope\.claimId:scope\.clientId/);
  assert.match(staffDossierModule,/const client=await context\.staffClaimsClientForSession\(\);if\(!current\(\)\)return/);
});

test('Customer 360 links the selected client to its authorized paginated claims',()=>{
  const hydrate=demo.match(/async function loadStaffClientRecords\(\)[\s\S]*?\n\}/)?.[0]||'';
  const view=staffAuthGateView.match(/if\(context\.staffCanReadWorkflow\)\{const claimsSection=[\s\S]*?recordsPanel\.append\(claimsSection\)\}/)?.[0]||'';
  const createFromClient=demo.match(/async function openStaffClaimCreateForClient\(clientId\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(hydrate,/staffClaimMutationHelpers\.loadStaffClientRecordsWithContext/);
  assert.match(staffDossierModule,/kind!=='claims'\|\|context\.staffCanReadWorkflow/);
  assert.match(staffDossierModule,/client\.list\(\{clientId:scope\.clientId,sort:'updated_desc'/);
  assert.match(view,/Abrir expediente/);assert.match(view,/context\.loadStaffClaimDetail\(claim\.id,claim\.clientId\)/);
  assert.match(view,/Cargar más claims/);assert.match(staffCoreClaimModule,/staffCanReadWorkflow:'claims\.read'/);
  assert.match(staffAuthGateView,/context\.staffClaimsCanWrite&&context\.staffClientsCanRead[\s\S]{0,260}Nuevo claim para este cliente[\s\S]{0,200}context\.openStaffClaimCreateForClient\(context\.staffClientProfile\.id\)/);
  assert.match(createFromClient,/const profile=staffClientProfile,expectedGeneration=staffClaimsGeneration\+1/);
  assert.match(createFromClient,/snapshot===snapshot[\s\S]*?selectedAgency\?\.agencyId===agencyId/);
  assert.match(createFromClient,/staffClaimsGeneration!==expectedGeneration/);
  assert.match(createFromClient,/await loadStaffClaimsPage\(null\);if\(!isCurrent\(\)\|\|/);
  assert.match(createFromClient,/await openStaffClaimCreate\(\);if\(!isCurrent\(\)\|\|/);
  assert.match(createFromClient,/await loadStaffClaimCreateClient\(clientId\)/);
  assert.match(demo,/get openStaffClaimCreateForClient\(\)\{return openStaffClaimCreateForClient\}/);
});

test('phone and SMS workspace filters synthetic activity and persists scoped local claim associations', () => {
  assert.match(html, /id="phoneActivityFilter" data-phone-filter="activity"/);
  assert.match(html, /id="phoneOwnerFilter" data-phone-filter="owner"/);
  assert.match(html, /id="phoneDateFilter" data-phone-filter="date"/);
  assert.match(html, /id="phoneSearch" data-phone-search/);
  assert.match(html, /data-phone-id="phone-demo-sms-unmatched" data-phone-activity="inbound-sms"/);
  assert.match(html, /data-phone-id="phone-demo-call-maria"/);
  assert.match(html, /data-phone-id="phone-demo-sms-maria"/);
  assert.match(html, /data-phone-thread><div class="cardtitle">SMS thread/);
  assert.match(demo, /function applyPhoneFilters\(\)/);
  assert.match(demo, /select\.id='phone-match-claim';select\.dataset\.field='relatedClaim';select\.dataset\.volatileInput='true';select\.required=true/);
  assert.match(demo, /placeholder\.value='';placeholder\.textContent='Selecciona un claim';placeholder\.disabled=true;placeholder\.selected=true;select\.append\(placeholder\)/);
  assert.match(demo, /confirm\.disabled=!select\.checkValidity\(\)/);
  assert.match(demo, /select\.addEventListener\('change',\(\)=>\{if\(confirm\)confirm\.disabled=!select\.checkValidity\(\)\}\)/);
  assert.match(demo, /if\(row\.dataset\.phoneId==='phone-demo-sms-unmatched'\|\|localPhoneMatchRecords\.loaded\)/);
  assert.match(demo, /const searchText=\[\.\.\.row\.cells\]\.slice\(0,7\)/);
  assert.match(demo, /const visible=activityOk&&ownerOk&&dateOk&&\(!query\|\|searchText\.includes\(query\)\);row\.hidden=!visible/);
  assert.match(api, /app\.get\('\/v1\/phone-matches'/);
  assert.match(api, /app\.get\('\/v1\/phone-matches\/:sourceActivityId'/);
  assert.match(api, /app\.put\('\/v1\/phone-matches\/:sourceActivityId'/);
  assert.match(demo, /state\.phoneMatches\[sourceActivityId\]=result\.body\.claimId/);
  assert.match(demo, /Change match/);
  assert.match(demo, /Remove match/);
  assert.match(demo, /async function clearLocalPhoneMatch\(sourceActivityId,claimId\)/);
  assert.match(demo,/function phoneMatchFor\(phoneId\)[\s\S]*?localCommunicationDemoMatch\('phone',phoneId\)[\s\S]*?return state\.phoneMatches\?\.\[phoneId\]\|\|''/);
  assert.match(demo,/if\(body\.dataset\.phoneMatchLocalOnly==='true'\)\{if\(!setLocalCommunicationDemoMatch\('phone',sourceActivityId,select\.value\)\)/);
  assert.match(demo,/localStorage demo · Vonage desconectado; no se inició llamada ni SMS/);
  assert.match(demo, /askConfirmation\('Retirar asociación telefónica','La actividad quedará sin claim asociado y podrás vincularla de nuevo\. Solo se modificará la demo local\./);
  assert.match(demo, /if\(phoneMatchFor\(phoneId\)!==claimId\)\{toast\('La asociación cambió mientras se confirmaba; vuelve a revisar la actividad'\);return;}void clearLocalPhoneMatch\(phoneId,claimId\)/);
  assert.doesNotMatch(demo, /screenId === 'phone' && \/remove match\/i\.test\(label\)\)\{[^\n]*window\.confirm/);
  assert.match(demo, /phone-activity-unmatched/);
  assert.match(demo, /row\.cells\[3\]\.textContent='Unmatched'/);
  assert.match(demo, /Asociar actividad · demo/);
  assert.match(demo, /No se inicia una llamada ni se envía SMS/);
  assert.match(demo, /no se creó una llamada real|sin llamada ni SMS/);
  assert.match(demo, /if\(isSms\)\{const thread=screen\.querySelector\('\[data-phone-thread\]'\);if\(thread\)\{thread\.tabIndex=-1;thread\.focus\(\{preventScroll:true\}\);thread\.scrollIntoView\(\{behavior:'smooth',block:'center'\}\);toast\('Hilo sintético abierto/);
  assert.match(demo, /setModalPrimaryActionVisible\(false\)/);
  assert.match(demo, /Save association/);
  assert.match(demo, /#modalback \.row\.mt \[data-close\]/);
  assert.match(demo, /cancel\.textContent='Cancel'/);
});

test('call details create and persist private local demo notes without sending communication', () => {
  assert.match(demo,/phoneCallNotes:\s*\[\]/);
  assert.match(demo,/function openPhoneCallDetail\(activityId,summary\)/);
  assert.match(demo,/add\.dataset\.phoneCallNoteOpen=activityId/);
  assert.match(demo,/Notas internas locales · \$\{notes\.length\}/);
  assert.match(demo,/function openPhoneCallNoteForm\(activityId,summary,editing=null\)/);
  assert.match(demo,/textarea\.required=true;textarea\.maxLength=500/);
  assert.match(demo,/Nota interna ficticia: se guarda en localStorage de este navegador y no se envía por SMS, email ni a Vonage\./);
  assert.match(demo,/function savePhoneCallNote\(form\)/);
  assert.match(demo,/state\.phoneCallNotes=existing\?\(state\.phoneCallNotes\|\|\[\]\)\.map\(item=>item\.id===noteId\?record:item\):\[record,\.\.\.\(state\.phoneCallNotes\|\|\[\]\)\]\.slice\(0,200\)/);
  assert.match(demo,/phone-call-note-created/);
  assert.match(demo,/phone-call-note-updated/);
  assert.match(demo,/function deletePhoneCallNote\(noteId\)/);
  assert.match(demo,/askConfirmation\('Eliminar nota de llamada demo','La nota interna local se quitará de este navegador/);
  assert.match(demo,/toast\(`\$\{existing\?'Nota actualizada':'Nota guardada'\} solo en localStorage · no enviada`\)/);
  assert.match(demo,/if\(!\['Admin','Adjuster','Assistant'\]\.includes\(state\.roleDemo\)\)/);
});

test('phone search remains the single source of filtering for activity rows',()=>{
  const phoneFilters=demo.match(/function applyPhoneFilters\(\)[\s\S]*?\n\}/)?.[0]||'';
  const moduleFilter=demo.match(/function applyModuleFilter\(screenId, query\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(phoneFilters,/const visible=activityOk&&ownerOk&&dateOk&&\(!query\|\|searchText\.includes\(query\)\)/);
  assert.match(phoneFilters,/row\.hidden=!visible/);
  assert.doesNotMatch(phoneFilters,/row\.style\.display/);
  assert.match(phoneFilters,/demo-module-filter-note/);
  assert.match(moduleFilter,/if\(screenId==='phone'\)/);
  assert.match(moduleFilter,/state\.phoneFilters\.query=phoneQuery/);
  assert.match(moduleFilter,/applyPhoneFilters\(\);return/);
});

test('Support queue is API backed with local CRUD controls, filters, concurrency, and no external sends',()=>{
  assert.match(demo,/function renderLocalSupportWorkspace\(\{load=false\}=\{\}\)/);
  assert.match(demo,/queue\.replaceWith\(host\)/,'the static fixture queue is replaced when the local API workspace loads');
  assert.match(demo,/import\('\.\/support-ticket-workspace\.js'\)/,'support workspace code is loaded only when its module opens');
  assert.doesNotMatch(demo,/^import\s+\{\s*createSupportTicketWorkspace\s*\}\s+from\s+'\.\/support-ticket-workspace\.js'/m,'support workspace is not part of the initial application chunk');
  assert.match(demo,/Cargando la cola de soporte/);
  assert.match(demo,/Reintentar/,'a failed lazy import remains recoverable');
  assert.match(demo,/localSupportWorkspaceKey!==key\|\|key!==`\$\{localApiDemoActor\(\)\}/,'a late module load cannot populate a different agency or actor context');
  assert.match(supportWorkspace,/request\(`\/v1\/support-tickets\?/);
  assert.match(supportWorkspace,/method: 'POST'/);
  assert.match(supportWorkspace,/method: 'PATCH'/);
  assert.match(supportWorkspace,/if-match.*ticket\.version/);
  assert.match(supportWorkspace,/\['unassigned', 'Sin responsable'\]/,'the supported unassigned owner filter is exposed in the queue');
  assert.match(supportWorkspace,/support\.tickets\.assign/);
  assert.match(supportWorkspace,/No se envió ninguna notificación/);
  assert.match(supportWorkspace,/No hay tickets que coincidan con estos filtros/);
});

test('claim dossier exposes tenant-scoped phone associations with a route back to Phone',()=>{
  assert.match(demo,/\['phone','Calls & SMS'\]/);
  assert.match(demo,/phone:`\/v1\/phone-matches\?claimId=\$\{encodeURIComponent\(claimId\)\}&limit=25`/);
  assert.match(demo,/item\.sourceActivityId\]||'Actividad telefónica · demo'/);
  assert.match(demo,/phoneClaimOpen=event\.target\.closest\?\.\('\[data-phone-claim-open\]'\)/);
  assert.match(demo,/detail\.tab==='phone'\)\{const note=document\.createElement\('p'\);note\.className='module-note';note\.textContent='Puedes revisar la actividad telefónica sintética y buscar este claim para asociar registros existentes\. No inicia ni envía llamadas o SMS\.'/);
  assert.match(demo,/open\.dataset\.phoneClaimOpen=claim\.claimNumber\|\|claimDisplayReference\(claim\);open\.textContent='Abrir Phone & SMS de la demo'/);
  assert.match(demo,/open\.dataset\.phoneClaimOpen=item\.claimReference\|\|claimDisplayReference\(claim\);open\.textContent='Abrir actividad en Phone'/,'the route-back uses the same persisted claim reference that labels its linked activity row');
  assert.match(api,/claimId:uuid/);
  assert.match(api,/\(\$7::uuid IS NULL OR pm\.claim_id=\$7\)/);
});

test('claim dossier exposes tenant-scoped email associations with a route back to Email',()=>{
  assert.match(demo,/\['email','Email'\]/);
  assert.match(demo,/email:`\/v1\/email-matches\?claimId=\$\{encodeURIComponent\(claimId\)\}&limit=25`/);
  assert.match(demo,/Object\.entries\(emailDemoSourceMessageIds\)\.find\(\(\[,sourceId\]\)=>sourceId===item\.sourceMessageId\)/);
  assert.match(demo,/detail\.tab==='email'\)\{const note=document\.createElement\('p'\);note\.className='module-note';note\.textContent='Revisa el inbox sintético para clasificar mensajes y asociarlos a este claim\. No se conecta Gmail ni se envía correo\.'/);
  assert.match(demo,/open\.dataset\.emailClaimOpenContext=claim\.id;open\.dataset\.emailClaimReference=claim\.claimNumber\|\|claimDisplayReference\(claim\);open\.textContent='Abrir inbox filtrado por este claim'/);
  assert.match(emailWorkspaceView,/Inbox: \(row\) => !row\.dataset\.localThread&&!row\.dataset\.approvalDraft&&row\.dataset\.archived!=='true'&&\(!emailClaimContext\|\|emailMatchFor\(row\.dataset\.emailId\)===emailClaimContext\.claimId\)/);
  assert.match(demo,/emailClaimContext=\{claimId:emailContextOpen\.dataset\.emailClaimOpenContext,reference:emailContextOpen\.dataset\.emailClaimReference/);
  assert.match(demo,/data-email-claim-context-clear/);
  assert.match(demo,/emailClaimOpen=event\.target\.closest\?\.\('\[data-email-claim-open\]'\)/);
  assert.match(api,/app\.get\('\/v1\/email-matches'.*claimId:uuid/);
  assert.match(api,/\(\$7::uuid IS NULL OR em\.claim_id=\$7\)/);
});

test('compact navigation copies route, focus, and exact module identity into each popover item', () => {
  assert.match(html, /row\.dataset\.screen=item\.dataset\.screen;row\.dataset\.navTitle=item\.title/);
  assert.match(html, /if\(item\.dataset\.dashboardFocus\)row\.dataset\.dashboardFocus=item\.dataset\.dashboardFocus/);
  assert.match(html, /if\(item\.dataset\.claimsStatus\)row\.dataset\.claimsStatus=item\.dataset\.claimsStatus/);
  assert.match(html, /source\?\.dataset\?\.navTitle\?\[\.\.\.document\.querySelectorAll\('\.railbtn\[data-screen\]'\)\]\.find\(b=>b\.title===source\.dataset\.navTitle\)/);
});

test('compact and mobile rails retain one area trigger per group while module links live in the full popover', () => {
  assert.match(shellCss, /\.railnav \.navgroup \.railbtn:not\(\.area-trigger\)\{display:none\}/);
  assert.doesNotMatch(html, /\.railnav \.navgroup \.railbtn:not\(:nth-of-type\(2\)\)/);
  assert.match(html, /group\.querySelectorAll\('\.railbtn:not\(\.area-trigger\)'\)/);
  assert.match(demoCss, /body\.sidebar-expanded \.railnav \.navgroup\.open>\.railbtn:not\(\.area-trigger\)\{display:flex!important/);
  assert.match(demoCss, /body\.sidebar-expanded \.railnav \.navgrouphead\{display:block!important/);
});

test('local claims index supports server-backed sort options and resets pagination on filter changes', () => {
  assert.match(demo, /localClaimsIndex=\{actor:'',items:\[\],nextCursor:null,q:'',status:'',sort:'updated_desc'/);
  assert.match(demo, /hydrateLocalClaimsIndexPreferences\(actor\)/);
  assert.match(demo, /persistLocalClaimsIndexPreferences\(\);localClaimsIndex\.items=\[\];localClaimsIndex\.nextCursor=null/);
  assert.match(demo, /new URLSearchParams\(\{limit:'25',sort:request\.sort\}\)/);
  assert.match(demo, /sort\.name='sort';\[\['updated_desc','Actualizados recientemente'\],\['loss_date_desc','Fecha de pérdida: más reciente'\],\['loss_date_asc','Fecha de pérdida: más antigua'\],\['client_asc','Nombre del cliente: A–Z'\]\]/);
  assert.match(demo, /localClaimsIndex\.sort=String\(values\.get\('sort'\)\|\|'updated_desc'\);persistLocalClaimsIndexPreferences\(\);localClaimsIndex\.items=\[\];localClaimsIndex\.nextCursor=null/);
  assert.match(demo, /if\(localClaimsIndex\.nextCursor\)\{const more=document\.createElement\('button'\)[\s\S]*?data-local-api-claims-more/);
});

test('local claims index ignores stale responses after role, agency, or filter changes', () => {
  const loader=demo.match(/async function loadLocalClaimsIndex\(append=false\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(loader,/const requestToken=\+\+localClaimsIndex\.requestToken/);
  assert.match(loader,/sameClaimsIndexRequest\(request,/);
  assert.match(loader,/localCustomerRequest\(`\/v1\/claims\?\$\{params\}`,\{\},actor\)/);
  assert.match(loader,/if\(!isCurrent\(\)\)return;[\s\S]*?localClaimsIndex\.items=/);
  assert.match(loader,/catch\(error\)\{if\(isCurrent\(\)\)/);
  assert.match(demo,/if\(event\.target\?\.id!=='roleSwitcher'\)return;\s*localClaimsIndex\.requestToken\+\+;localClaimsIndex\.actor='';localClaimsIndex\.items=\[\][\s\S]*?localClaimsIndex\.preferenceScope='';localClaimsIndex\.q='';localClaimsIndex\.status='';localClaimsIndex\.sort='updated_desc';if\(document\.querySelector\('\.screen\.active'\)\?\.id==='claims'\)renderLocalClaimsIndex\(\)/);
  const renderer=demo.match(/renderLocalClaimsIndex=function\(\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(renderer,/currentScope!==localClaimsIndex\.preferenceScope\)[\s\S]*?localClaimsIndex\.items=\[\][\s\S]*?void loadLocalClaimsIndex\(\);return/);
});

test('local task index sends the selected server sort and resets its cursor with changed filters', () => {
  assert.match(demo, /localTasksIndex=\{[\s\S]*?sort:'updated_desc'/);
  assert.match(demo, /new URLSearchParams\(\{limit:'25',sort:localTasksIndex\.sort\}\)/);
  assert.match(demo, /if\(localTasksIndex\.taskId\)params\.set\('taskId',localTasksIndex\.taskId\)/);
  assert.match(demo, /sort\.name='sort';\[\['updated_desc','Actualizadas recientemente'\],\['title_asc','Título A–Z'\]\]/);
  assert.match(demo, /localTasksIndex\.sort=String\(values\.get\('sort'\)\|\|'updated_desc'\);localTasksIndex\.items=\[\];localTasksIndex\.nextCursor=null;loadLocalTasksIndex\(\)/);
  assert.match(demo, /if\(localTasksIndex\.nextCursor\)\{const more=document\.createElement\('button'\)[\s\S]*?localApiTasksAction='more'/);
});

test('dashboard task links open the exact authorized task detail and list rows can open or close it', () => {
  assert.match(demo, /localTasksIndex\.detailTaskId=localTasksIndex\.taskId/);
  assert.match(demo, /dataset\.localApiTaskDetail=item\.id/);
  assert.match(demo, /data-local-api-task-detail-close/);
  assert.match(demo, /localTasksIndex\.items\.find\(item=>item\.id===localTasksIndex\.detailTaskId\)/);
  assert.match(demo, /function renderLocalTaskDetailPanel\(item\)/);
  assert.match(demo, /details\.className='local-api-task-detail-list'/);
  assert.match(demo, /field\.className='local-api-task-detail-field'/);
  assert.match(demo, /term\.className='local-api-task-detail-term'/);
  assert.match(demo, /description\.className='local-api-task-detail-description'/);
  assert.doesNotMatch(demo, /details\.style\.cssText|field\.style\.cssText|term\.style\.cssText|description\.style\.cssText/);
  assert.match(demo, /if\(localApiHasCapability\('claims\.read'\)\)fields\.push\(\['Claim',item\.claimId\.slice\(0,8\)\]\)/);
  assert.match(demo, /if\(!localApiHasCapability\('tasks\.read'\)\)\{toast\('Este rol no puede ver el detalle de tareas\.'\);return\}/);
  assert.match(demo, /localTasksIndex\.taskId='';localTasksIndex\.detailTaskId='';localTasksIndex\.status=/);
});

test('task rows expose labels and stack as mobile cards without a horizontal table scroller', () => {
  assert.match(demo, /taskCell\.dataset\.label='Tarea'/);
  for (const label of ['Asociación de tarea', 'Responsable demo', 'Vencimiento', 'Prioridad', 'Estado', 'Acciones']) {
    assert.ok(demo.includes(`dataset.label='${label}'`), `mobile task card exposes ${label}`);
  }
  assert.match(demoCss, /@media\(max-width:620px\)\{#tasks \.local-api-tasks-panel \.tablewrap\{overflow:visible\}#tasks \.local-api-tasks-table\{display:block;width:100%;min-width:0\}/);
});

test('task list and status mutations discard results after role or permission context changes', () => {
  const loadStart=demo.indexOf('loadLocalTasksIndex=async function(append=false){');
  const loadEnd=demo.indexOf('\n  async function loadLocalTaskClaims',loadStart);
  const load=demo.slice(loadStart,loadEnd);
  assert.match(load,/const request=\+\+localTasksIndex\.request/);
  assert.match(load,/localTasksRequestContext\.version/);
  assert.match(load,/localApiDemoActor\(\)===actor&&localTasksIndex\.actor===actor/);
  assert.match(load,/if\(!isCurrent\(\)\)return/);
  assert.match(load,/finally\{(?:try\{)?if\(isCurrent\(\)\)/);

  const updateStart=demo.indexOf('async function updateLocalTask(');
  const updateEnd=demo.indexOf('\n  function renderLocalTaskChecklistPanel',updateStart);
  const update=demo.slice(updateStart,updateEnd);
  assert.match(update,/if\(!localApiCanWrite\('tasks\.write'\)\)/);
  assert.match(update,/const contextVersion=localTasksRequestContext\.version/);
  assert.match(update,/state\.roleDemo===role&&localTasksIndex\.actor===actor/);
  assert.match(update,/if\(!isCurrent\(\)\)return/);
  assert.match(update,/finally\{(?:try\{)?if\(isCurrent\(\)\)/);
  assert.match(demo,/function clearLocalTasksForAuthorizationChange\(\)\{\s*invalidateRequestContext\(localTasksRequestContext\);\s*localTasksIndex\.request\+\+;\s*localTasksIndex\.checklistRequest\+\+;\s*localTasksIndex\.activityRequest\+\+;\s*localTaskFormAttempts\.clearAll\(\);\s*Object\.assign\(localTasksIndex,/);
  assert.match(demo,/function applyDemoRole\(role(?:,\{notifyRoleListeners=false\}=\{\})?\)\s*\{[\s\S]*?clearLocalTasksForAuthorizationChange\(\)/);
  assert.match(demo,/id==='tasks'\)\{renderLocalTasksIndex\(\);if\(localApiCapabilityDecision\('tasks\.read'\)==='allowed'&&\(!localTasksIndex\.loaded\|\|localTasksIndex\.actor!==localApiDemoActor\(\)\)\)void loadLocalTasksIndex\(\)\}/);
});

test('checklist reads and writes stay bound to the current task, actor, and permission snapshot', () => {
  assert.match(demo,/function captureLocalTaskAuthContext\(\)[\s\S]*?isCurrent:.*?state\.roleDemo===role&&localApiDemoActor\(\)===actor&&localTasksAgencyContext===agencyContext&&currentLocalTasksAgencyContext\(\)===agencyContext&&localTasksIndex\.actor===actor&&isRequestContextCurrent\(localTasksRequestContext,version\)/);
  const loadStart=demo.indexOf('async function loadLocalTaskChecklist(');
  const loadEnd=demo.indexOf('\n  async function loadLocalTaskActivity',loadStart);
  const load=demo.slice(loadStart,loadEnd);
  assert.match(load,/checklistRequest/);
  assert.match(load,/localTasksIndex\.checklistTaskId===taskId/);
  assert.match(load,/if\(!isCurrent\(\)\)return/);

  const activityStart=demo.indexOf('async function loadLocalTaskActivity(');
  const activityEnd=demo.indexOf('\n  async function ',activityStart+1);
  const activity=demo.slice(activityStart,activityEnd);
  assert.match(activity,/activityRequest/);
  assert.match(activity,/localTasksIndex\.activityTaskId===taskId/);
  assert.match(activity,/if\(!isCurrent\(\)\)return/);

  for(const name of ['updateLocalTaskChecklistItem','submitLocalTaskChecklistForm']){
    const start=demo.indexOf(`async function ${name}(`);
    const end=demo.indexOf('\n  async function ',start+1);
    const body=demo.slice(start,end);
    assert.match(body,/localApiCanWrite\('tasks\.write'\)/,`${name} rechecks write capability`);
    assert.match(body,/captureLocalTaskAuthContext\(\)/,`${name} captures the authorization context`);
    assert.match(body,/if\(!isCurrent\(\)\)return/,`${name} discards stale results`);
    assert.match(body,/finally\{if\(context\.isCurrent\(\)\)/,`${name} only releases its own busy state`);
  }
});

test('calendar reads and event writes stay bound to the current actor, route filters, and permissions', () => {
  assert.match(demo,/function captureLocalCalendarAuthContext\(\)[\s\S]*?isCurrent:.*?state\.roleDemo===role&&localApiDemoActor\(\)===actor&&localTasksAgencyContext===agencyContext&&currentLocalTasksAgencyContext\(\)===agencyContext&&isRequestContextCurrent\(localCalendarRequestContext,version\)/);
  assert.match(demo,/function currentLocalTasksAgencyContext\(\)[\s\S]*?agencyId:staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID[\s\S]*?capabilities:[\s\S]*?accessPolicy:localActiveAccessPolicy/);
  assert.match(demo,/function syncLocalTasksAgencyContext\(\)[\s\S]*?clearLocalTasksForAuthorizationChange\(\)/);
  assert.match(demo,/import \{ calendarDateKey, calendarDateTimeInput, calendarInputToUtc \} from '\.\/calendar-time\.js'/);
  assert.match(demo,/parse:value=>calendarInputToUtc\(value,localCalendarSettings\.timeZone\)/);
  assert.match(demo,/calendarDateTimeInput\(editing\.startsAt,formTimeZone\)/);
  assert.match(demo,/invalidateRequestContext\(localCalendarRequestContext\);[\s\S]*?localTaskCalendar\.request\+\+;[\s\S]*?localCalendarEvents\.request\+\+;localCalendarEvents\.mutation\+\+/);
  for(const [name,capability,stateName] of [['loadLocalTaskCalendar','tasks.read','localTaskCalendar'],['loadLocalCalendarEvents','calendar.read','localCalendarEvents']]){
    const start=demo.indexOf(`async function ${name}(`);const end=demo.indexOf('\n  async function ',start+1);const body=demo.slice(start,end);
    assert.ok(body.includes(`localApiHasCapability('${capability}')`),`${name} checks read permission`);
    assert.match(body,new RegExp(`${stateName}\\.request`),`${name} has an independent request sequence`);
    assert.match(body,/captureLocalCalendarAuthContext\(\)/,`${name} binds the actor and policy context`);
    assert.match(body,/if\(!isCurrent\(\)\)return/,`${name} ignores stale results`);
    assert.match(body,/finally\{(?:try\{)?if\(isCurrent\(\)\)/,`${name} only clears its current loading state`);
  }
  for(const name of ['submitLocalCalendarEvent','cancelLocalCalendarEvent']){
    const start=demo.indexOf(`async function ${name}(`);const end=demo.indexOf(name==='cancelLocalCalendarEvent'?'\n  function renderLocalTaskCalendar':'\n  async function ',start+1);const body=demo.slice(start,end);
    assert.match(body,/localApiCanWrite\('calendar\.write'\)/,`${name} checks write permission`);
    assert.match(body,/persistLocalCalendarMutation\(newLocalCalendarMutation\(/,`${name} captures a stable scoped attempt`);assert.match(demo,/function newLocalCalendarMutation[\s\S]*?captureLocalCalendarAuthContext\(\)/);
    assert.match(demo,/current:op=>op\.isCurrent\(\)/,`${name} delegates stale response fencing`);
  }
});

test('navigation keeps section headings visible and copies every module into the responsive menu', () => {
  assert.match(demoCss, /body\.sidebar-expanded \.railnav \.navgrouphead\{display:block!important/i);
  assert.match(html, /setSidebar\(true\)/);
  assert.match(demo, /group\.querySelectorAll\('\.railbtn\[data-screen\]'\)/);
});

test('agency membership UI is admin-gated, tenant API-backed, and wired for update and pagination', () => {
  assert.match(demo, /async function loadLocalAccessPolicies\(\)[\s\S]*?localApiFetch\(`\/v1\/agency\/members\?\$\{membersQuery\}`/);
  assert.match(demo, /data-local-membership-filter/);
  assert.match(demo, /async function filterLocalAgencyMembers\(status\)[\s\S]*?status!=='all'\)query\.set\('status',status\)/);
  assert.match(demo, /statusLabel=\{active:'activas',suspended:'suspendidas',revoked:'revocadas'\}\[status\]/);
  assert.match(demo, /No hay membresías con este estado en la agencia demo/);
  assert.match(demo, /membershipFilter=event\.target\.closest\?\.\('\[data-local-membership-filter\]'\)/);
  assert.match(demo, /data-local-membership-save/);
  assert.match(demo, /data-local-members-more/);
  assert.match(demo, /if\(button\.hasAttribute\('data-local-membership-save'\)\)\{saveLocalAgencyMembership\(button\);return true\}/);
  assert.match(demo, /if\(button\.hasAttribute\('data-local-members-more'\)\)\{loadMoreLocalAgencyMembers\(button\);return true\}/);
  assert.match(demo, /member\.id===currentMembership/);
  assert.match(demo, /if\(!import\.meta\.env\.DEV\|\|state\.roleDemo!=='Admin'\|\|localApiAccessBusy\)return/);
  assert.match(demo, /'if-match':`"\$\{member\.version\}"`/);
  assert.match(demo, /'idempotency-key':crypto\.randomUUID\(\)/);
  assert.match(demo, /localAgencyMembers=localAgencyMembers\.flatMap\(item=>\{if\(item\.id!==membershipId\)return\[item\];if\(localAgencyMembersStatusFilter!=='all'&&body\.status!==localAgencyMembersStatusFilter\)return\[\]/);
  assert.doesNotMatch(demo.slice(demo.indexOf('async function loadLocalAccessPolicies'), demo.indexOf('async function saveLocalRoleCapabilities')), /userId|email|phone/);
});

test('local access-scope and role-capability saves are Admin-only and reject concurrent submissions', () => {
  const roleStart=demo.indexOf('async function saveLocalRoleCapabilities(');
  const scopeStart=demo.indexOf('async function saveLocalAccessPolicy(');
  const roleBody=demo.slice(roleStart,scopeStart);
  const scopeBody=demo.slice(scopeStart,demo.indexOf('\nasync function loadMoreLocalAgencyMembers',scopeStart));
  assert.match(roleBody,/if\(!import\.meta\.env\.DEV\|\|state\.roleDemo!=='Admin'\|\|localApiAccessBusy\)return/);
  assert.match(scopeBody,/if\(!import\.meta\.env\.DEV\|\|state\.roleDemo!=='Admin'\|\|localApiAccessBusy\)return/);
  assert.match(roleBody,/method:'PATCH'[\s\S]*?'if-match':`"\$\{policy\.version\}"`/);
  assert.match(scopeBody,/method:'PATCH'[\s\S]*?'if-match':`"\$\{policy\.version\}"`/);
});

test('local access policy history is tenant-bound, paginated, and restored only after explicit Admin confirmation', () => {
  const renderStart=demo.indexOf('function renderLocalAccessPolicyPanel()');
  const renderEnd=demo.indexOf('\nasync function loadLocalAccessPolicies()',renderStart);
  const renderBody=demo.slice(renderStart,renderEnd);
  const loadStart=demo.indexOf('async function loadLocalAccessPolicyHistory(');
  const restoreStart=demo.indexOf('async function restoreLocalAccessPolicyHistory(');
  const restoreEnd=demo.indexOf('\nasync function loadLocalSupportAccessData',restoreStart);
  const loadBody=demo.slice(loadStart,restoreStart);
  const restoreBody=demo.slice(restoreStart,restoreEnd);
  assert.match(renderBody,/dataset\.localAccessHistory=/);
  assert.match(renderBody,/dataset\.localAccessHistoryMore=/);
  assert.match(renderBody,/dataset\.localAccessRestore=/);
  assert.match(renderBody,/dialog\.showModal\(\)/);
  assert.match(renderBody,/dataset\.localAccessRestoreConfirm='confirm'/);
  assert.match(renderBody,/dataset\.localAccessRestoreConfirm='cancel'/);
  assert.match(loadBody,/state\.roleDemo!=='Admin'/);
  assert.match(loadBody,/\/v1\/agency\/access-policies\/\$\{role\}\/history/);
  assert.match(loadBody,/query\.set\('cursor',history\.cursor\)/);
  assert.match(loadBody,/actor!==localApiDemoActor\(\)/);
  assert.match(restoreBody,/state\.roleDemo!=='Admin'/);
  assert.match(restoreBody,/\/history\/\$\{version\}\/restore/);
  assert.match(restoreBody,/confirmed:true/);
  assert.match(restoreBody,/'if-match':`"\$\{policy\.version\}"`/);
  assert.match(restoreBody,/idempotency-key/);
  assert.match(demo,/button\.dataset\.localAccessRestoreConfirm==='cancel'/);
  assert.match(demo,/button\.dataset\.localAccessRestoreConfirm==='confirm'/);
  assert.match(demo,/button\.hasAttribute\('data-local-access-history-more'\)/);
  assert.doesNotMatch(restoreBody,/window\.confirm/);
});

test('suspending or revoking a membership requires an in-page accessible confirmation before the versioned API write', () => {
  const start=demo.indexOf('async function saveLocalAgencyMembership(');
  const end=demo.indexOf('\nfunction renderLocalMortgagePanel',start);
  const body=demo.slice(start,end);
  assert.match(body,/localAgencyMembershipConfirmation=\{membershipId,role,status,displayLabel,version:member\.version\}/);
  assert.match(demo,/dialog\.showModal\(\)/);
  assert.match(demo,/setAttribute\('aria-labelledby','local-membership-confirm-title'\)/);
  assert.match(demo,/confirm\.dataset\.localMembershipConfirm='confirm'/);
  assert.match(demo,/cancel\.dataset\.localMembershipConfirm='cancel'/);
  assert.match(demo,/if\(button\.dataset\.localMembershipConfirm==='confirm'\)[\s\S]*?applyLocalAgencyMembershipChange\(pending\)/);
  assert.match(demo,/if\(button\.dataset\.localMembershipConfirm==='cancel'\)[\s\S]*?localAgencyMembershipConfirmation=null/);
  assert.match(body,/async function applyLocalAgencyMembershipChange\(pending\)[\s\S]*?member\.version!==version\)return/);
  assert.doesNotMatch(body,/window\.confirm/);
});

test('private claim export history uses actor-bound cursor pages and de-duplicates appended items', () => {
  const start=demo.indexOf('async function loadLocalClaimExports(');
  const end=demo.indexOf('\nasync function loadLocalClaimExportAssignees',start);
  const body=demo.slice(start,end);
  assert.match(body,/query\.set\('cursor',localClaimExports\.nextCursor\)/);
  assert.match(body,/body\.nextCursor===null\|\|typeof body\.nextCursor==='string'/);
  assert.match(body,/localClaimExports\.items=append\?\[\.\.\.localClaimExports\.items,\.\.\.body\.items\.filter\(item=>!localClaimExports\.items\.some\(existing=>existing\.id===item\.id\)\)\]/);
  assert.match(demo,/data-claim-exports-more/);
  assert.match(demo,/moreExports\.hidden=!localClaimExports\.nextCursor;moreExports\.disabled=localClaimExports\.loading/);
});

test('authenticated claim notes enforce read, write, and classification capabilities', () => {
  assert.match(staffAuthGateView, /if\(!context\.staffCapabilitiesVerified\|\|!context\.staffNotesRead\)/);
  assert.match(staffAuthGateView, /context\.staffNotesWrite&&\(context\.staffNotesStatus==='active'\|\|staffNoteForEditing\(context,context\.staffNotesEditingId\)\?\.status==='active'\)&&/);
  assert.match(staffAuthGateView, /context\.staffNotesAccess==='all'/);
  assert.match(staffAuthGateView, /content\.textContent=note\.body/);
  const mutations=readFileSync(resolve(root,'src/staff-notes-mutations.js'),'utf8');
  assert.match(mutations, /reviewRequired:true/);
  assert.match(mutations, /export async function confirmStaffNoteReview/);
  assert.match(mutations, /status:restore\?'active':'archived'/);
  assert.match(mutations, /client\.updateNote\(scope\.claimId, attempt\.noteId, attempt\.version, attempt\.fields, attempt\.attemptKey\)/);
  assert.match(demo, /changeStaffNoteStatus\(currentStaffAuthGateContext\(\),note,false\)/);
  assert.match(demo, /changeStaffNoteStatus\(currentStaffAuthGateContext\(\),note,true\)/);
  assert.match(staffAuthGateView, /restore\.textContent='Restaurar'/);
});

test('claim detail reads and document downloads discard results after permission or claim context changes', () => {
  const detailStart=demo.indexOf('async function loadLocalClaimLinkedDetail(');
  const detailEnd=demo.indexOf('\nfunction transitionLabel',detailStart);
  const detail=demo.slice(detailStart,detailEnd);
  assert.match(detail,/const contextVersion=localCustomerRequestContext\.version/);
  assert.match(detail,/beginCustomerClaimDetailOperation\(\{actor,role,agencyContext,clientId,claimId,tab,requestContextVersion:contextVersion\}\)/);
  assert.match(detail,/isCurrentCustomerClaimDetailOperation\(operation,\{actor:localApiDemoActor\(\),role:state\.roleDemo,agencyContext:currentLocalCustomerAgencyContext\(\),clientId:localCustomerWorkspace\.clientId,claimId:detail\.claimId,tab:detail\.tab,requestContextVersion:localCustomerRequestContext\.version,canRead:localClaimDetailAllowed\(tab\)&&localClaimDetailCanRead\(tab\)\}\)/);
  assert.match(detail,/if\(!isCurrent\(\)\)return/);
  assert.match(detail,/finally\{if\(isCurrent\(\)&&detail\.busy===tab\)/);

  const downloadStart=demo.indexOf('async function downloadLocalClaimDocument(');
  const downloadEnd=demo.indexOf('\nasync function saveLocalClaimLinkedForm',downloadStart);
  const download=demo.slice(downloadStart,downloadEnd);
  assert.match(download,/beginCustomerClaimDetailOperation\(\{actor,role,agencyContext,clientId,claimId,tab:'documents',requestContextVersion:localCustomerRequestContext\.version\}\)/);
  assert.match(download,/localApiCanReadDocuments\(\)&&isCurrentLocalClaimDetailOperation\(operation\)/);
  assert.match(download,/localApiFetch\(`\/v1\/claims\/\$\{claimId\}\/documents\/\$\{item\.id\}\/content`,\{\},operation\.actor\)/,'the download uses the actor captured when authorization was checked');
  assert.match(download,/if\(!isCurrent\(\)\)return;const blob=await response\.blob\(\);if\(!isCurrent\(\)\)return/,'permission and document status are checked both before and after consuming bytes');
  assert.match(download,/if\(isCurrent\(\)\)renderLocalCustomerWorkspace\(\)/);

  const recipients=demo.match(/async function loadLocalClaimPublicationPolicyholders\(claim\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(recipients,/syncLocalCustomerAgencyContext\(\);const detail=.*agencyContext=localCustomerWorkspace\.agencyContext/);
  assert.match(recipients,/isCurrentLocalClaimDetailOperation\(operation\)/);
  assert.match(recipients,/detail\.publicationPolicyholdersRequest===requestId/);
  const publish=demo.match(/async function saveLocalClaimDocumentPublication\(form\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(publish,/localApiHasCapability\('documents\.publish'\)&&isCurrentLocalClaimDetailOperation\(operation\)/);
  assert.match(publish,/isSourceCurrent\(\)/,'publishing begins only from the current visibility revision');
  assert.match(publish,/reconcileCommittedScopedMutation\(\{isCurrent,invalidate:[\s\S]*?apply:/,'post-write cache invalidation always runs but UI effects remain fenced by current authorization');
  assert.match(publish,/invalidateLocalClaimLinkedReadModels\(\{agencyId,clientId,claimId,kind:'documents'\}\)/);
});

test('Customer 360 profile saves stay bound to the client, role, and policy snapshot that opened the form', () => {
  const start=demo.indexOf('async function saveLocalCustomerProfile(');
  const end=demo.indexOf('\nasync function deleteLocalCustomerProfile',start);
  const body=demo.slice(start,end);
  assert.match(body,/if\(!localApiCanWrite\('clients\.write'\)\)/);
  assert.match(body,/captureLocalCustomerMutationContext\('profile','clients\.write'\),clientId=localCustomerWorkspace\.clientId/);
  assert.match(body,/context\.isCurrent\(\)/,'profile write is bound to captured actor, role, client, agency, access, and request scope');
  assert.match(demo,/function captureLocalCustomerMutationContext\(tab,capability\)[\s\S]*?localCustomerWorkspace\.clientId===clientId&&isRequestContextCurrent\(localCustomerRequestContext,contextVersion\)/);
  assert.match(body,/reconcileCustomerRelationMutation\(\{expectedAgencyId:agencyId/,'a committed profile write is reconciled even when the UI context changes');
  assert.match(body,/affectsClientDirectory:true/);
  assert.doesNotMatch(body,/localCustomerWorkspace\.data\.profile\?\.body!==current/,'a concurrent profile GET cannot make a successful PATCH look stale');
  assert.match(body,/finally\{if\(isCurrent\(\)\)\{/);
});

test('Customer 360 document and note links open the authorized claim workspace', () => {
  assert.match(demo,/if\(detailOpen\)\{event\.preventDefault\(\);event\.stopImmediatePropagation\(\);if\(\['documents','notes'\]\.includes\(localCustomerWorkspace\.tab\)\)void openLocalDocumentClaim\(detailOpen\.dataset\.customerApiOpenClaim,localCustomerWorkspace\.tab\);else loadLocalClaimLinkedDetail\(detailOpen\.dataset\.customerApiOpenClaim,'tasks'\);return\}/);
  assert.match(demo,/customerNoteLinkedClaimId\(item,\(\)=>localApiHasCapability\('claims\.read'\)\)/);
  assert.match(demo,/async function openLocalDocumentClaim\(claimId,targetTab='documents'\)\{[\s\S]*?localCustomerRequest\(`\/v1\/claims\/\$\{encodeURIComponent\(claimId\)\}`,[\s\S]*?openLocalDocumentClaimInWorkspace\(result\.body,false,targetTab\)/);
  assert.match(demo,/openLocalDocumentClaim\(detailOpen\.dataset\.customerApiOpenClaim,localCustomerWorkspace\.tab\)/);
});

test('claim document sharing requires a clean shareable file, linked policyholder, confirmation, and current visibility version',()=>{
  const renderer=demo.match(/function renderLocalClaimLinkedDetails\(claim\)[\s\S]*?\nfunction createLocalClaimLinkedForm/)?.[0]||'';
  assert.match(renderer,/localApiHasCapability\('documents\.publish'\)/);
  assert.match(renderer,/item\.status==='available_internal'&&item\.scanStatus==='clean'&&item\.classification==='customer_shareable'/);
  assert.match(renderer,/detail\.publicationPolicyholdersBusy/);
  assert.match(renderer,/confirm\.required=true/);
  const submit=demo.match(/async function saveLocalClaimDocumentPublication\(form\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(submit,/item\.documentType==='generated_template'/);
  assert.match(submit,/values\.get\('confirmed'\)!=='on'/);
  assert.match(submit,/if-match.*item\.visibilityRevision/);
  assert.match(submit,/\/publication/);
  assert.match(submit,/error\.status===412/);
  assert.match(api,/CASE WHEN \$10::boolean THEN d\.policyholder_id ELSE NULL::uuid END AS "policyholderId"/);
  assert.equal([...api.matchAll(/const canPublishDocuments=await lockCurrentAgencyCapability\(db,request\.actor,'documents\.publish'\)/g)].length,2,'claim document list and detail lock current publication capability before projecting the policyholder');
});

test('Customer 360 claim creation offers server-validated initial assignment by property region',()=>{
  assert.match(demo,/data-local-claim-assignee/);
  assert.match(demo,/\/v1\/agency\/claim-assignees\?\$\{query\}/);
  assert.match(demo,/validateClaimAssigneePage\(result\.body,normalized\)/);
  assert.match(demo,/if\(localApiCanWrite\('claims\.assign'\)\)void loadLocalCustomerClaimAssignees\(form\.elements\.region\.value\)/);
  assert.match(demo,/if\(assigneeMembershipId\)payload\.assigneeMembershipId=assigneeMembershipId/);
  assert.match(demo,/result\.body\.assigneeMembershipId!==payload\.assigneeMembershipId/);
  assert.match(demo,/Claim creado y asignación confirmada por el API local/);
});

test('staff note reads capture identity, Claim and frozen filters before awaiting the API client',()=>{
  const load=demo.match(/async function loadStaffNotes\(cursor=null\)[^\n]*/)?.[0]||'';
  const reader=readFileSync(resolve(root,'src/staff-notes-reader.js'),'utf8');
  assert.match(load,/staffClaimMutationHelpers\.loadStaffNotesWithContext\(currentStaffAuthGateContext\(\),cursor\)/);
  assert.match(reader,/captureStaffClaimMutationScope\(context\)/);
  assert.match(reader,/context\.staffNotesGeneration\+\+;const scope = captureStaffNotesScope\(context\)/);
  assert.match(reader,/const client = await context\.staffClaimsClientForSession\(\);if \(!scope\.current\(\)\) return/);
  assert.match(reader,/await client\.readNotes\(scope\.claimId, scope\.filters\);if \(!scope\.current\(\)\) return/);
  assert.match(reader,/redactStaffClaimScopeAfterDeniedRead\(context, error/);
});

test('staff authentication refresh rechecks the initiating view before clearing workspace state',()=>{
  const expectations={
    loadStaffClaimsPage:/staffClaimMutationHelpers\?\.loadStaffClaimsPageWithContext\(currentStaffAuthGateContext\(\),cursor\)/,
    openStaffClaimCreate:/await staffAuthSession\.inspect\(\);if\(generation!==staffClaimCreate\.generation\)return/,
    loadStaffClaimCreateAssignees:/await staffAuthSession\.inspect\(\);if\(generation!==staffClaimCreate\.assigneeGeneration\)return/,
    loadStaffTaskChecklist:/staffClaimMutationHelpers\?\.loadStaffTaskChecklistWithContext\(currentStaffAuthGateContext\(\),taskId,archived,cursor\)/,
    loadStaffClientProfile:/staffClaimMutationHelpers\.loadStaffClientProfileWithContext\(currentStaffAuthGateContext\(\)\)/,
    uploadStaffPolicyDocument:/writer=await ensureStaffPolicyUploadWriter\('detail'\);if\(!writer\?\.current\(\)\|\|!file\)return/,
    loadStaffPolicyDrafts:/if\(await handleStaffPolicyDraftDenied\(documentId,scope,error\)\)return;if\(!scope\.current\(\)\)return/,
    handleStaffPolicyDraftDenied:/if\(!scope\.current\(\)\)return false;[\s\S]*if\(error\.status===403&&error\.clientParentDenied===true\)\{redactStaffClientDossierAfterDeniedRead[\s\S]*?return true\}if\(!redactStaffPolicyDraftRead\(documentId,scope,error\)\)return false;[\s\S]*renderStaffAuthGate\(\);if\(error\.status===401&&scope\.owner\(\)\)await staffAuthSession\.inspect\(\);return true/,
    loadMoreStaffClientRecords:/staffClaimMutationHelpers\.loadMoreStaffClientRecordsWithContext\(currentStaffAuthGateContext\(\),kind\)/
  };
  for(const [name,pattern] of Object.entries(expectations)){
    const operation=demo.match(new RegExp(`async function ${name}\\([\\s\\S]*?\\n(?:async )?function `))?.[0]||'';
    assert.match(operation,pattern,`${name} rejects a stale response after auth refresh`);
  }
});

test('note writes and conflict recovery delegate to scoped immutable controllers',()=>{
  const module=readFileSync(resolve(root,'src/staff-notes-mutations.js'),'utf8');
  for(const name of ['saveStaffNote','archiveStaffNote','restoreStaffNote']){
    const body=demo.match(new RegExp(`async function ${name}\\([^\\n]*`))?.[0]||'';
    assert.match(body,/staffClaimMutationHelpers\.(saveStaffNoteWithContext|changeStaffNoteStatus)\(currentStaffAuthGateContext\(\)/);
  }
  assert.match(module,/const scope = attempt\.scope/);
  assert.match(module,/const owned = \(\) => scope\.owner\(\) && context\.staffNotesMutationToken === token/);
  assert.match(module,/if \(!owned\(\) \|\| !scope\.permitted\(\) \|\| !staffNotesWritable\(context\)\) return/);
  assert.match(module,/if \(error\.status === 412\)[^\n]*await loadStaffNotesWithContext\(context\)/);
});

test('confirmed current note write invalidates the authorized same-agency Customer 360 projection',()=>{
  assert.match(demo,/function invalidateCustomerClaimNotesAfterStaffWrite\(\{agencyId,clientId,claimId\}=\{\}\)\{if\(!agencyId\|\|!clientId\|\|!claimId\)return false;return invalidateLocalClaimLinkedReadModels\(\{agencyId,clientId,claimId,kind:'notes'\}\)\}/);
  const module=readFileSync(resolve(root,'src/staff-notes-mutations.js'),'utf8');
  assert.match(module,/if \(!owned\(\) \|\| !scope\.permitted\(\)\) return;[\s\S]*context\.invalidateCustomerClaimNotesAfterStaffWrite\(\{agencyId: scope\.agencyId, clientId: scope\.clientId, claimId: scope\.claimId\}\)/);
});

test('claim and profile recovery delegate to form-bound scoped controllers',()=>{
  assert.match(demo,/staffClaimMutationHelpers\.saveStaffClaimEditWithContext\(currentStaffAuthGateContext\(\),form\)/);
  assert.match(demo,/staffClaimMutationHelpers\.saveStaffClientProfileWithContext\(currentStaffAuthGateContext\(\),form\)/);
  assert.match(staffClaimEditModule,/bound\.scope\.current\(\)/);
  assert.match(staffClaimEditModule,/await Promise\.allSettled\(reads\)/);
  assert.match(staffClientProfileEditModule,/bound\.scope\.current\(\)/);
  assert.match(staffClientProfileEditModule,/context\.staffCapabilitiesVerified/);
  assert.match(staffClientProfileEditModule,/attempt\.flow\.write\(client,\{clientId:scope\.clientId,version,fields:attempt\.fields,key:attempt\.idempotencyKey\}\)/);
  assert.match(staffClientProfileEditModule,/if\(scope\.current\(\)\)\{context\.staffClientSaving=false/);
  assert.match(staffClientProfileEditModule,/Promise\.allSettled/);
});

test('Customer 360 fences stale tab reads and refreshes derived claim views after a profile save',()=>{
  const start=demo.indexOf('async function saveLocalCustomerProfile(');const end=demo.indexOf('\nasync function ',start+1);const body=demo.slice(start,end);
  assert.match(body,/reconcileCustomerRelationMutation\(\{expectedAgencyId:agencyId[\s\S]*?invalidateLocalCustomerEntityMutationReadModels\(\{agencyId,clientId,affectsClaims:true,affectsClientDirectory:true\}/);
  assert.match(body,/await loadLocalCustomerTab\(localCustomerWorkspace\.tab\);[\s\S]*?Perfil actualizado y sus relaciones recargadas/);
  assert.doesNotMatch(body,/data\.profile\?\.body!==current/,'a late profile read cannot discard the confirmed API write');
  assert.match(body,/if\(error\.status===412\)\{\s*localCustomerEntityCreateAttempts\.clear\(mutationScope,payload\);\s*await loadLocalCustomerTab\('profile'\)/);
  assert.match(body,/upsertCustomerDirectoryRecord\(localClientDirectory\.items,refreshed\)/);
  assert.match(body,/revisa el formulario antes de guardar de nuevo/);
  assert.match(body,/no se pudo cargar la versión vigente\. Usa Actualizar para reintentar/);
});

test('Customer 360 keeps the readable profile visible when custom-field access is denied',()=>{
  const loader=demo.match(/async function loadLocalCustomerTab\(tab=localCustomerWorkspace\.tab,append=false\)[\s\S]*?\nfunction localPolicyUploadSessionStorage/)?.[0]||'';
  assert.match(loader,/const profile=await localCustomerRequest\(`\/v1\/clients\/\$\{clientId\}`\)/);
  assert.match(loader,/try\{profile\.customFields=await localCustomerRequest\(`\/v1\/clients\/\$\{clientId\}\/custom-fields`\)\}/);
  assert.match(loader,/catch\(error\)\{profile\.customFields=\{error:error\.message\}\}/);
  assert.match(demo,/if\(snapshot\.error\)[\s\S]*?retry\.dataset\.localCustomFieldsRetry=entityType/);
});

test('Customer 360 fails closed when a profile or client-scoped list response belongs to another client',()=>{
  const loader=demo.match(/async function loadLocalCustomerTab\(tab=localCustomerWorkspace\.tab,append=false\)[\s\S]*?\nfunction localPolicyUploadSessionStorage/)?.[0]||'';
  assert.match(demo,/import \{ customerRecordMatchesId, customerRecordsBelongToClient \} from '\.\/customer-record-scope\.js'/);
  assert.match(loader,/const page=async\(path,assertClientScope=false\)=>\{[\s\S]*?if\(assertClientScope&&!customerRecordsBelongToClient\(result\.body\?\.items,clientId\)\)throw new Error/);
  assert.match(loader,/if\(!customerRecordMatchesId\(profile\.body,clientId\)\)throw new Error/);
  assert.match(loader,/customerClaimsQuery\(\{clientId,filters:localCustomerWorkspace\.claimFilters\}\);value=await page\(`\/v1\/claims\?\$\{query\}`,true\)/);
  assert.match(loader,/\/v1\/properties\?clientId=\$\{clientId\}[^\n]*,true\)/);
  assert.match(loader,/\/v1\/policies\?clientId=\$\{clientId\}[^\n]*,true\)/);
  assert.match(loader,/\/v1\/clients\/\$\{clientId\}\/policy-documents\?limit=100`\);if\(!customerRecordsBelongToClient\(documents\.body\?\.items,clientId\)\)/);
  assert.match(loader,/\/v1\/properties\?clientId=\$\{clientId\}&status=active&limit=100`,\{\},actor\);if\(!customerRecordsBelongToClient\(properties\.body\?\.items,clientId\)\)/);
});

test('Customer 360 cursor tabs deduplicate overlapping rows and preserve the next cursor',()=>{
  const loader=demo.match(/async function loadLocalCustomerTab\(tab=localCustomerWorkspace\.tab,append=false\)[\s\S]*?\nfunction localPolicyUploadSessionStorage/)?.[0]||'';
  assert.match(loader,/const page=async\(path,assertClientScope=false\)=>\{const previous=append\?localCustomerWorkspace\.data\[tab\]\?\.body:null;[\s\S]*?if\(assertClientScope&&!customerRecordsBelongToClient\(result\.body\?\.items,clientId\)\)throw new Error\([\s\S]*?if\(previous\)result\.body=appendCursorPage\(previous,result\.body\);return result\}/);
  assert.match(loader,/else if\(tab==='claims'\)\{const query=customerClaimsQuery\(\{clientId,filters:localCustomerWorkspace\.claimFilters\}\);value=await page\(/);
  assert.match(loader,/else if\(tab==='properties'\)value=await page\(/);
  assert.match(loader,/else if\(tab==='policies'\)\{\s*value=await page\(/);
  assert.match(loader,/else if\(tab==='activity'\|\|tab==='notes'\)\{[\s\S]*?value=await page\(/);
});

test('Customer 360 preserves prior cursor rows and offers a retry after the next page fails',()=>{
  const loader=demo.match(/async function loadLocalCustomerTab\(tab=localCustomerWorkspace\.tab,append=false\)[\s\S]*?\nfunction localPolicyUploadSessionStorage/)?.[0]||'';
  const renderer=demo.match(/function renderLocalCustomerWorkspace\(\)[\s\S]*?\nfunction renderLocalCustomFields/)?.[0]||'';
  assert.match(loader,/const previousData=append\?localCustomerWorkspace\.data\[tab\]:null/);
  assert.match(loader,/if\(append&&previousData\?\.body&&Array\.isArray\(previousData\.body\.items\)\)localCustomerWorkspace\.pageErrors\[tab\]=error\.message/);
  assert.doesNotMatch(loader,/catch\(error\)\{if\(isLatest\(\)&&isSameContext\(\)\)\{localCustomerWorkspace\.data\[tab\]=\{error:error\.message\}/);
  assert.match(renderer,/Las filas anteriores siguen disponibles/);
  assert.match(renderer,/pageError\?'Reintentar página siguiente':'Cargar siguientes'/);
  assert.match(renderer,/if\(loadingCurrentTab&&\(!data\|\|data\.error\)\)/);
});

test('Customer 360 API tab errors expose an accessible retry for the selected tab',()=>{
  const renderer=demo.match(/function renderLocalCustomerWorkspace\(\)[\s\S]*?\nfunction renderLocalCustomFields/)?.[0]||'';
  assert.match(renderer,/if\(data\.error\)\{const error=document\.createElement\('p'\);error\.className='module-note';error\.setAttribute\('role','alert'\);error\.textContent=translateCustomerPolicyIntakeText\(data\.error,state\.uiLanguage\);content\.append\(error\);const retry=document\.createElement\('button'\);retry\.type='button';retry\.className='btn sm';retry\.dataset\.customerApiRefresh='';retry\.textContent=translateCustomerPolicyIntakeText\('Reintentar pestaña',state\.uiLanguage\);retry\.setAttribute\('aria-label',`\$\{translateCustomerPolicyIntakeText\('Reintentar la carga de',state\.uiLanguage\)\} \$\{translateCustomerPolicyIntakeText\(localCustomerTabs\.find\(\(\[key\]\)=>key===localCustomerWorkspace\.tab\)\?\.\[1\]\|\|'la pestaña actual',state\.uiLanguage\)\}`\);content\.append\(retry\)/);
  assert.match(demo,/const customerAction=event\.target\.closest\?\.\('\[data-customer-api-refresh/);
});

test('claim detail refreshes stale notes and tasks before reopening the editor, and reloads stale workflow transitions',()=>{
  const recovery=demo.match(/async function refreshLocalClaimDetailConflict\([\s\S]*?\n\}/)?.[0]||'';
  assert.match(recovery,/detail\.data\[tab\]=null/);
  assert.match(recovery,/await loadLocalClaimLinkedDetail\(claimId,tab\)/);
  assert.match(recovery,/detail\.editItem=current/);
  assert.match(recovery,/revisa los valores actuales antes de guardar/);
  const save=demo.match(/async function saveLocalClaimLinkedForm\([\s\S]*?\n\}/)?.[0]||'';
  assert.match(save,/error\.status===412&&editing/);
  assert.match(save,/refreshLocalClaimDetailConflict\(detail,kind,form\.dataset\.itemId,true\)/);
  const archive=demo.match(/async function archiveLocalClaimLinkedItem\([\s\S]*?\n\}/)?.[0]||'';
  assert.match(archive,/error\.status===412/);
  assert.match(archive,/refreshLocalClaimDetailConflict\(detail,kind,item\.id,false\)/);
  const workflow=demo.match(/async function executeLocalClaimTransition\([\s\S]*?\n\}/)?.[0]||'';
  assert.match(workflow,/error\.status===412/);
  assert.match(workflow,/detail\.data\.workflow=null/);
  assert.match(workflow,/await loadLocalClaimLinkedDetail\(claimId,'workflow'\)/);
  assert.match(workflow,/runScopedCustomerClaimMutation\(\{/);
  assert.match(workflow,/getCurrent:\(\)=>currentLocalClaimDetailOperationContext\(operation\)/);
  assert.match(workflow,/Recargué la etapa y las transiciones disponibles/);
  const taskRecovery=demo.match(/async function refreshLocalTaskConflict\([\s\S]*?\n  \}/)?.[0]||'';
  assert.match(taskRecovery,/await loadLocalTasksIndex\(\)/);
  assert.match(taskRecovery,/localTasksIndex\.editing=current/);
  assert.match(taskRecovery,/revisa sus valores antes de guardar/);
  const taskForm=demo.match(/async function persistLocalTaskFormMutation\([\s\S]*?\n  \}/)?.[0]||'';
  assert.match(taskForm,/error\.status===412&&operation\.editing/);
  assert.match(taskForm,/refreshLocalTaskConflict\(operation\.taskId,true\)/);
  const taskUpdate=demo.match(/async function updateLocalTask\([\s\S]*?\n  \}/)?.[0]||'';
  assert.match(taskUpdate,/error\.status===412/);
  assert.match(taskUpdate,/refreshLocalTaskConflict\(taskId/);
  assert.match(demo,/let renderLocalTasksIndex=\(\)=>\{\};[\s\S]*?renderLocalTasksIndex=function\(\)/);
  assert.match(demo,/let loadLocalTasksIndex=async\(\)=>\{\};[\s\S]*?loadLocalTasksIndex=async function\(append=false\)/);
});

test('claim linked document, task, and note mutations discard stale actor, role, and tab results',()=>{
  const save=demo.match(/async function saveLocalClaimLinkedForm\([\s\S]*?\n\}/)?.[0]||'';
  assert.match(save,/const claimId=form\.dataset\.claimId/);
  assert.match(save,/const actor=localApiDemoActor\(\);const role=state\.roleDemo;const contextVersion=localCustomerRequestContext\.version/);
  assert.match(save,/localCustomerWorkspace\.claimDetail===detail&&detail\.claimId===claimId&&localApiDemoActor\(\)===actor&&state\.roleDemo===role&&isRequestContextCurrent\(localCustomerRequestContext,contextVersion\)&&localClaimDetailCanCreate\(kind\)/);
  assert.match(save,/const saved=await localCustomerRequest\(path,[\s\S]*?reconcileCommittedScopedMutation\(\{isCurrent,invalidate:[\s\S]*?invalidateLocalClaimLinkedReadModels\(\{agencyId,clientId,claimId,kind\}\)/);
  assert.match(save,/const previewOnlyFile=kind==='documents'&&!editing\?values\.get\('contentFile'\):null/);
  assert.match(save,/Metadata ficticia creada; el archivo se descartó en el navegador y no se envió ni guardó/);
  assert.doesNotMatch(save,/\/v1\/claims\/\$\{claimId\}\/documents\/\$\{saved\.body\.id\}\/content/);
  assert.match(save,/if\(detail\.tab!==detailTab\)\{if\(detail\.busy===kind\)detail\.busy='';detail\.message=/);
  assert.match(save,/catch\(error\)\{if\(!isCurrent\(\)\)return;if\(await handleLocalCustomerMutationDenied\(error,\{isWorkspaceCurrent:isCurrent\}/);
  assert.match(save,/if\(error\.status===412&&editing\)\{if\(kind==='documents'\)invalidateLocalDocumentReadModels\(localCustomerWorkspace\.clientId,claimId\);if\(detail\.tab!==kind\)/);

  const archive=demo.match(/async function archiveLocalClaimLinkedItem\([\s\S]*?\n\}/)?.[0]||'';
  assert.match(archive,/const claimId=detail\.claimId;const clientId=localCustomerWorkspace\.clientId;const agencyId=staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID;const actor=localApiDemoActor\(\);const role=state\.roleDemo;const contextVersion=localCustomerRequestContext\.version/);
  assert.match(archive,/localClaimDetailCanCreate\(kind\)/);
  assert.match(archive,/\}\);if\(!reconcileCommittedScopedMutation\(\{isCurrent,invalidate:[\s\S]*?invalidateLocalClaimLinkedReadModels\(\{agencyId,clientId,claimId,kind\}\)\}\)\)return/);
  assert.match(archive,/catch\(error\)\{if\(!isCurrent\(\)\)return;if\(await handleLocalCustomerMutationDenied\(error,\{isWorkspaceCurrent:isCurrent\}/);
  assert.match(archive,/if\(error\.status===412\)/);
  assert.match(save,/if\(detail\.tab!==kind\)\{detail\.data\[kind\]=null;delete detail\.data\.activity;if\(detail\.busy===kind\)detail\.busy='';detail\.message=/);
  assert.match(archive,/if\(detail\.tab!==kind\)\{detail\.data\[kind\]=null;delete detail\.data\.activity;if\(detail\.busy===kind\)detail\.busy='';detail\.message=/);
  assert.match(save,/if\(detail\.tab!==detailTab\)\{if\(detail\.busy===kind\)detail\.busy='';detail\.message=/);
  assert.match(archive,/detail\.data\[kind\]=null;delete detail\.data\.activity;if\(detail\.tab!==kind\)\{if\(detail\.busy===kind\)detail\.busy='';detail\.message=/);
});

test('claim dossier tabs expose a linked tabpanel and keyboard navigation',()=>{
  const render=demo.match(/function renderLocalClaimLinkedDetails\(claim\)[\s\S]*?\nfunction createLocalClaimLinkedForm/)?.[0]||'';
  assert.match(render,/b\.id=`claim-detail-tab-\$\{key\}`;b\.dataset\.claimDetailTab=key;b\.setAttribute\('role','tab'\);b\.setAttribute\('aria-controls','claim-detail-tabpanel'\);b\.setAttribute\('aria-selected',String\(detail\.tab===key\)\);b\.tabIndex=detail\.tab===key\?0:-1/);
  assert.match(render,/panel\.id='claim-detail-tabpanel';panel\.setAttribute\('role','tabpanel'\);panel\.setAttribute\('aria-labelledby',`claim-detail-tab-\$\{detail\.tab\}`\)/);
  assert.match(render,/cachedTabItems=detail\.data\[detail\.tab\]\?\.body\?\.items;const isRecordCountMessage=[\s\S]*?Array\.isArray\(cachedTabItems\)\?`\$\{cachedTabItems\.length\} registro\(s\) · scope del claim aplicado\.`/);
  assert.match(demo,/\.local-customer-api-tabs \[role="tab"\], #customer \.local-claim-linked-tabs \[role="tab"\]/);
  assert.match(demo,/customerTabKeyboardTarget\(enabled,\s*current\.dataset\[attribute\],\s*event\.key\)/);
});

test('claim dossier keeps prior pages and exposes retries when a linked list request fails',()=>{
  const render=demo.match(/function renderLocalClaimLinkedDetails\(claim\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(render,/data\.error[\s\S]*?dataset\.claimDetailRetry=detail\.tab/);
  assert.match(render,/detail\.pageErrors\?\.\[detail\.tab\][\s\S]*?Reintentar página/);
  const loader=demo.match(/async function loadLocalClaimLinkedDetail\(claimId,tab,append=false\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(loader,/if\(previous\)result\.body=appendCursorPage\(previous,result\.body\)/);
  assert.match(loader,/if\(append&&detail\.data\[tab\]\?\.body\?\.items\)\{detail\.pageErrors\[tab\]=error\.message/);
  assert.match(loader,/else\{detail\.data\[tab\]=\{error:error\.message\}/);
  assert.match(demo,/data-claim-detail-retry[\s\S]*?delete detail\.data\[detailRetry\.dataset\.claimDetailRetry\][\s\S]*?loadLocalClaimLinkedDetail\(detail\.claimId,detailRetry\.dataset\.claimDetailRetry\)/);
});

test('claim notes can be filtered between active and archived and restored with the current version',()=>{
  const render=demo.match(/function renderLocalClaimLinkedDetails\(claim\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(render,/claimNotesStatusToggle/);
  assert.match(render,/Ver notas archivadas/);
  assert.match(render,/Restaurar nota/);
  const loader=demo.match(/async function loadLocalClaimLinkedDetail\(claimId,tab,append=false\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(loader,/notesStatus\|\|'active'/);
  assert.match(demo,/claim-notes-status-toggle[\s\S]*?detail\.notesStatus=\(detail\.notesStatus\|\|'active'\)==='active'\?'archived':'active'[\s\S]*?loadLocalClaimLinkedDetail\(detail\.claimId,'notes'\)/);
  const archive=demo.match(/async function archiveLocalClaimLinkedItem\([\s\S]*?\n\}/)?.[0]||'';
  assert.match(archive,/kind==='notes'&&item\.status==='archived'/);
  assert.match(archive,/restoring\?'active':'archived'/);
});

test('authenticated staff notes freeze the pending attempt and bind original form scope',()=>{
  const module=readFileSync(resolve(root,'src/staff-notes-mutations.js'),'utf8');
  assert.match(module,/const forms = new WeakMap\(\)/);
  assert.match(module,/Object\.freeze\(fields\), attemptKey: crypto\.randomUUID\(\), retryRequired: true, scope/);
  assert.match(module,/const ambiguous = dispatched && context\.retryableMutationOutcome\(error\)/);
  assert.match(module,/return persist\(context,rerun\)/);
  assert.match(module,/attempt\.scope\.permitted\(\)/);
  assert.match(staffAuthGateView,/titleInput\.readOnly=Boolean\(draft\?\.retryRequired\)/);
  assert.match(staffAuthGateView,/bodyInput\.readOnly=Boolean\(draft\?\.retryRequired\)/);
  assert.match(staffAuthGateView,/draft\?\.retryRequired\?'Reintentar guardado'/);
  assert.match(staffAuthGateView,/guardStaffNotesAction\(context,\(\)=>beginStaffNoteEdit\(context\)\)/);
});

test('primary claim notes panel also filters archived notes and confirms local restoration',()=>{
  const render=demo.match(/function renderLocalClaimNotesPanel\(\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(render,/localClaimNotesStatus==='active'\?'Ver archivadas':'Ver activas'/);
  assert.match(render,/localClaimNotesStatus==='active'\?'Archivar':'Restaurar nota'/);
  assert.match(render,/if\(localClaimNotesStatus==='active'\)\{[\s\S]*?form\.dataset\.localClaimNoteForm=''/);
  assert.match(render,/const editing=localClaimNotes\.find/);
  assert.match(demo,/notes\?status=\$\{status\}/);
  assert.match(demo,/function changeLocalClaimNoteStatus\(button,status\)[\s\S]*?window\.confirm\(question\)[\s\S]*?body:JSON\.stringify\(\{status\}\)/);
  assert.match(demo,/action==='restore'\)changeLocalClaimNoteStatus\(noteAction,'active'\)/);
});

test('claim detail gates workflow, assignment and activity using verified agency capabilities',()=>{
  assert.match(staffCoreClaimModule,/staffCanAssign:'claims\.assign'/);
  assert.match(staffCoreClaimModule,/staffCanReadActivity:'activity\.read'/);
  assert.match(staffCoreClaimModule,/staffCanReadWorkflow:'claims\.read'/);
  assert.match(staffAuthGateView,/if\(context\.staffCanAssign\)\{const assignment=document\.createElement\('form'\)/);
  assert.match(staffAuthGateView,/if\(context\.staffCanReadActivity\)\{body\.append\(renderStaffActivityPanel\(context\)\)/);
  assert.match(staffAuthGateView,/transition\.ready/);
});

test('claim activity pagination preserves earlier rows and ignores responses from a prior scope',()=>{
  const activity=readFileSync(resolve(root,'src/staff-activity-reader.js'),'utf8');
  assert.match(activity,/const items = cursor \? \[\.\.\.parent\.items\] : \[\], ids = new Set/);
  assert.match(activity,/context\.staffActivityPage === parent/);
  assert.match(activity,/if \(!active\(\)\) return/);
  assert.match(activity,/if \(\[403, 404\]\.includes\(error\.status\)\) \{context\.redactStaffActivityAfterDeniedRead\(error\.message\)/);
});

test('Admin role capability history loads per role, paginates, and restores only after confirmation',()=>{
  assert.match(demo,/localRoleCapabilityHistories\s*=\s*new Map\(\)/);
  assert.match(demo,/\/v1\/agency\/role-capabilities\/\$\{role\}\/history\?/);
  assert.match(demo,/data-role-capability-history/);
  assert.match(demo,/data-role-capability-history-more/);
  assert.match(demo,/data-local-role-capability-restore/);
  assert.match(demo,/kind:'role-capability',role:button\.dataset\.localRoleCapabilityRestore/);
  assert.match(demo,/restoreLocalRoleCapabilityHistory\(pending\.role,pending\.version\)/);
  assert.match(demo,/permisos para \$\{pending\.role\} se aplicará como una nueva versión/);
});

test('dashboard recent activity is role-scoped and opens the authorized claim directly',()=>{
  assert.match(html,/title="Actividad reciente" data-screen="dashboard" data-dashboard-focus="activity"/);
  assert.match(html,/window\.go=go;/);
  assert.match(demo,/id='local-dashboard-activity'/);
  assert.match(demo,/context\.textContent=`\$\{event\.claimNumber\}/,'activity rows use the readable claim reference instead of an internal ID');
  assert.match(demo,/data-local-activity-claim/);
  assert.match(demo,/if\(!localApiHasCapability\('claims\.read'\)\)\{toast\('Este rol no puede abrir expedientes\.'\)/);
  assert.match(demo,/async function openLocalActivityClaim\(claimId,button\)/);
  assert.match(demo,/localCustomerRequest\(`\/v1\/claims\/\$\{encodeURIComponent\(claimId\)\}`\)/);
  assert.match(demo,/if\(result\.body\?\.id!==claimId\|\|!result\.body\?\.clientId\)throw new Error/);
  assert.match(demo,/openLocalApiClaimInWorkspace\(result\.body\)/);
  assert.match(demo,/state\.roleDemo!==role\|\|localApiDemoActor\(\)!==actor\|\|!localApiHasCapability\('claims\.read'\)\|\|document\.querySelector\('\.screen\.active'\)\?\.id!=='dashboard'/);
  assert.match(demo,/No se pudo abrir el expediente autorizado\. Actualiza el resumen e inténtalo otra vez\./);
  assert.doesNotMatch(demo,/button\.title=error\.message/);
  assert.match(demo,/void openLocalActivityClaim\(activityClaim\.dataset\.localActivityClaim,activityClaim\)/);
  assert.match(demo,/source\?\.dataset\?\.dashboardFocus==='activity'/);
  assert.match(demo,/closest\?\.\('\[data-dashboard-focus="activity"\]'\)/);
  assert.match(demo,/!body\.activity\|\|!Array\.isArray\(body\.activity\.items\)/);
});

test('local dashboard claim queue uses authorized API filters, cursor pages, and actor-bound responses',()=>{
  assert.match(demo,/const localDashboardQueue=\{actor:'',request:0,items:\[\],nextCursor:null,status:'open',q:'',sort:'updated_desc'/);
  const queue=demo.match(/function renderLocalDashboardQueue\(\)[\s\S]*?(?=\nasync function loadLocalDashboardQueue)/)?.[0]||'';
  assert.match(queue,/claims autorizados[\s\S]*?dataset\.localDashboardQueueFilter/);
  assert.doesNotMatch(queue,/\.style\./);
  assert.match(queue,/form\.className='actions local-dashboard-queue-filters'/);
  assert.match(queue,/className='local-dashboard-queue-search'/);
  assert.match(demoCss,/#dashboard \.local-dashboard-queue-search\{min-width:min\(100%,220px\);flex:1\}/);
  assert.match(demoCss,/@media\(max-width:620px\)\{#dashboard \.local-dashboard-queue-filters/);
  assert.match(demo,/if\(!localApiHasCapability\('claims\.read'\)\)\{const denied=document\.createElement\('p'\);[\s\S]*?card\.append\(denied\);return\}/);
  assert.match(demo,/async function loadLocalDashboardQueue\(\{append=false\}=\{\}\)[\s\S]*?localApiHasCapability\('claims\.read'\)/);
  assert.match(demo,/new URLSearchParams\(\{limit:'10',sort:localDashboardQueue\.sort\}\)/);
  assert.match(demo,/query\.set\('status',localDashboardQueue\.status\)/);
  assert.match(demo,/query\.set\('q',localDashboardQueue\.q\)/);
  assert.match(demo,/query\.set\('cursor',localDashboardQueue\.nextCursor\)/);
  assert.match(demo,/localCustomerRequest\(`\/v1\/claims\?\$\{query\}`\,\{\}\,actor\)/);
  assert.match(demo,/context===localDashboardAgencyContext&&context===currentLocalDashboardAgencyContext\(\)&&actor===localApiDemoActor\(\)&&document\.querySelector\('\.screen\.active'\)\?\.id==='dashboard'/);
  assert.match(demo,/dataset\.localDashboardQueueAction==='more'\)void loadLocalDashboardQueue\(\{append:true\}\)/);
  assert.match(demo,/data-local-dashboard-queue-claim/);
});

test('connected dashboard summary uses responsive static styles and semantic priority states',()=>{
  const summary=demo.match(/function renderLocalDashboardSummary\(\)\{[\s\S]*?(?=\nfunction renderDashboardFixtureNotice)/)?.[0]||'';
  const priorityInbox=demo.match(/function renderLocalDashboardPriorityInbox\(summary,tasksVisible\)\{[\s\S]*?(?=\nfunction renderLocalEmailClassificationSummary)/)?.[0]||'';
  const connectedSummary=summary+priorityInbox;
  assert.ok(summary);
  assert.ok(priorityInbox);
  assert.doesNotMatch(summary,/\.style\./);
  for(const className of ['local-dashboard-metrics','local-dashboard-summary-columns','local-dashboard-priority-row','local-dashboard-activity-row','local-dashboard-summary-actions'])assert.ok(connectedSummary.includes(className),`${className} styles the connected summary`);
  assert.match(priorityInbox,/reason\.dataset\.priorityReason=priority\.reason==='overdue'\?'overdue':'due-today'/);
  assert.match(summary,/renderLocalDashboardPriorityInbox\(localDashboardSummary\.data\.priorities,tasks\.visible\)/);
  assert.match(priorityInbox,/select\.dataset\.priorityFilter=field/);
  assert.match(priorityInbox,/addSelect\('Responsable','assignee'/);
  assert.match(demo,/new URLSearchParams\(\{limit:'25',reason:localDashboardPriorityFilters\.reason,priority:localDashboardPriorityFilters\.priority,sort:localDashboardPriorityFilters\.sort\}\)/);
  assert.match(demo,/page\.assignees/);
  assert.match(priorityInbox,/localDashboardPriorityQueue\.assignees/);
  assert.match(demo,/response\.status===409\?'La bandeja cambió mientras avanzabas/);
  assert.match(priorityInbox,/more\.dataset\.localPriorityAction='more'/);
  assert.match(priorityInbox,/localDashboardPriorityQueue\.nextCursor/);
  assert.match(demoCss,/#dashboard \.local-dashboard-priority-controls\{display:grid/);
  assert.match(demoCss,/#dashboard \.local-dashboard-summary-columns\{display:grid;grid-template-columns:repeat\(auto-fit,minmax\(min\(100%,320px\),1fr\)\)/);
  assert.match(demoCss,/@media\(max-width:620px\)\{#dashboard \.local-dashboard-metrics/);
  assert.match(demoCss,/#dashboard \.local-dashboard-priority-row \[data-priority-reason="overdue"\]\{color:#b42318\}/);
});

test('dashboard claim filters expose a labeled tablist with keyboard navigation and a linked results panel',()=>{
  assert.match(html,/class="queueTabs" role="tablist" aria-label="Filtros de la bandeja de claims"/);
  assert.match(html,/id="dashboard-claim-queue" role="tabpanel" tabindex="0" aria-label="Claims de la bandeja"/);
  assert.match(demo,/dashboardQueue\.setAttribute\('role','tablist'\)/);
  assert.match(demo,/dashboardQueue\.querySelectorAll\('\.tab\[role="tab"\]'\)\.forEach\(tab=>\{tab\.setAttribute\('aria-controls','dashboard-claim-queue'\)/);
  assert.match(demo,/if \(item\.getAttribute\('role'\) === 'tab'\) \{ item\.setAttribute\('aria-selected', String\(item === tab\)\); item\.setAttribute\('tabindex', item === tab \? '0' : '-1'\); \}/);
  assert.match(demo,/const queueTab=event\.target\.closest\?\.\('#dashboard \.queueTabs \[role="tab"\]'\)/);
  assert.match(demo,/\['ArrowLeft','ArrowRight','Home','End'\]\.includes\(event\.key\)/);
  assert.match(demo,/next\.focus\(\);next\.click\(\)/);
});

test('connected dashboard claims and tasks open their authorized records from the summary',()=>{
  assert.match(demo,/open\.dataset\.localDashboardClaim=claim\.id/);
  assert.match(demo,/openLocalActivityClaim\(dashboardClaim\.dataset\.localDashboardClaim,dashboardClaim\)/);
  assert.match(demo,/open\.dataset\.localDashboardTask=task\.id/);
  assert.match(demo,/open\.dataset\.taskTitle=task\.title/);
  assert.match(demo,/if\(!localApiHasCapability\('tasks\.read'\)\)\{toast\('Este rol no puede abrir tareas\.'\);return\}localTasksIndex\.q=dashboardTask\.dataset\.taskTitle\|\|'';localTasksIndex\.taskId=dashboardTask\.dataset\.localDashboardTask\|\|''/);
  assert.match(demo,/localTasksIndex\.loaded=false;window\.go\?\.\('tasks'\)/);
  assert.match(demo,/open\.dataset\.localPriorityTask=priority\.id/,'priority actions target the stable task ID, not a possibly duplicated title');
  assert.match(demo,/localTasksIndex\.q='';localTasksIndex\.taskId=priorityTask\.dataset\.localPriorityTask\|\|'';localTasksIndex\.detailTaskId=localTasksIndex\.taskId/,'opening a priority loads and opens the exact authorized task');
});

test('task activity presents only the allowlisted status movement projection',()=>{
  const start=demo.indexOf('function renderLocalTaskActivityPanel(');const end=demo.indexOf('\n  function renderLocalTaskDetailPanel',start);const panel=demo.slice(start,end);
  assert.match(panel,/sin actor ni contenido de cambios; solo se muestra el paso de estado/);
  assert.match(panel,/const statusLabel=\{open:'Abierta',in_progress:'En progreso',blocked:'Bloqueada',done:'Completada',cancelled:'Cancelada'\}/);
  assert.match(panel,/item\.fromStatus&&item\.toStatus\?` · \$\{statusLabel\[item\.fromStatus\]\} → \$\{statusLabel\[item\.toStatus\]\}`:''/);
});

test('task list and Kanban hide completion until a required checklist is ready',()=>{
  assert.match(demo,/taskCompletionReadiness\(item,localTasksIndex\.checklists\[item\.id\]\)/);
  assert.match(demo,/if\(readiness\.ready\)\{const complete=document\.createElement\('button'\)/);
  assert.match(demo,/\(transitionMap\[item\.status\]\|\|\[\]\)\.filter\(status=>status!=='done'\|\|readiness\.ready\)/);
  assert.match(demo,/taskCompletionReadinessMessage\(readiness\.reason\)/);
});

test('claim task pagination appends validated pages and freezes the initiating identity and filter',()=>{
  const reader=readFileSync(resolve(root,'src/staff-task-reader.js'),'utf8');
  assert.match(demo,/staffClaimMutationHelpers\?\.loadStaffTasksWithContext\(currentStaffAuthGateContext\(\),cursor\)/);
  assert.match(reader,/captureStaffTaskReadScope\(context,'staffTaskGeneration'\)/);
  assert.match(reader,/parent.nextCursor!==cursor/);
  assert.match(reader,/Object.freeze\(\{status:scope.status,cursor\}\)/);
  assert.match(reader,/await client.readTasks\(scope.claimId,filters\);if\(!active\(\)\)return/);
  assert.match(reader,/projectClaimTaskReadPage\(page,/);const references=readFileSync(resolve(root,'src/staff-task-read-reference.js'),'utf8');assert.match(references,/task.version<previous.version/);
  assert.match(reader,/context.staffTaskPage===parent/);
});

test('workflow and assignee reads are discarded when the active claim changes',()=>{
  assert.match(demo,/generation=\+\+staffWorkflowGeneration,claimGeneration=staffClaimsGeneration,claimId=staffClaimsDetail\.id/);
  assert.match(demo,/generation===staffWorkflowGeneration&&claimGeneration===staffClaimsGeneration&&staffClaimsDetail\?\.id===claimId&&staffAuthSession\.snapshot===auth/);
  assert.match(staffAssignmentModule,/generation = \+\+context\.staffAssigneeGeneration/);
  assert.match(demo,/loadStaffTaskAssigneesWithContext\(currentStaffAuthGateContext\(\),cursor\)/);
  assert.match(demo,/staffWorkflowGeneration\+\+;/);
  assert.match(demo,/staffAssigneeGeneration\+\+;/);
  assert.match(demo,/staffTaskAssigneeGeneration\+\+;/);
});

test('successful claim mutations invalidate in-flight activity before refreshing the latest timeline',()=>{
  assert.match(demo,/staffClaimMutationHelpers\.refreshStaffActivityWithContext\(currentStaffAuthGateContext\(\)\)/);
  const activity=readFileSync(resolve(root,'src/staff-activity-reader.js'),'utf8');
  assert.match(activity,/context\.staffActivityGeneration\+\+;context\.staffActivityLoading = false;context\.staffActivityPage = null/);
  assert.match(activity,/return loadStaffActivityWithContext\(context\)/);
  for(const name of ['persistStaffCalendarMutation','transitionStaffClaim']){
    const operation=demo.match(new RegExp(`async function ${name}\\([\\s\\S]*?\\n\\}`))?.[0]||'';
    assert.ok(operation,`${name} operation is present`);
    assert.match(operation,name==='transitionStaffClaim'?/refreshActivity:refreshStaffActivity/:/refreshStaffActivity\(\)/,[name,'refreshes after successful mutation'].join(' '));
  }
  const refresh=readFileSync(resolve(root,'src/staff-task-mutation-refresh.js'),'utf8');assert.match(refresh,/context.refreshStaffActivity\(\)/);assert.match(demo,/createStaffTaskWithContext\(currentStaffAuthGateContext\(\),form\)/);assert.match(demo,/updateStaffTaskWithContext\(currentStaffAuthGateContext\(\),task,nextStatus\)/);
  assert.doesNotMatch(demo,/if\(staffCanReadActivity\)void loadStaffActivity\(\)/);
});

test('claim transition invalidates stale workflow reads before reading the committed stage',()=>{
  const transition=demo.match(/async function transitionStaffClaim\(key,reason\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(transition,/const workflowGeneration=refreshGeneration=\+\+staffWorkflowGeneration;staffWorkflowState=null;staffWorkflowLoading=true/);
  assert.match(transition,/await refreshStaffTransitionProjections/);
  assert.match(transition,/client\.readWorkflow\(claimId\)/);
  assert.match(transition,/if\(!isCurrent\(\)\|\|workflowGeneration!==staffWorkflowGeneration\)return/);
  assert.match(transition,/if\(\[412,422,409\]\.includes\(error\.status\)\)\{const workflowGeneration=\+\+staffWorkflowGeneration/);
});

test('Workflow Studio searches and appends cursor pages without stale actor or filter results',()=>{
  assert.match(api,/app\.get\('\/v1\/agency\/workflow-drafts'.*q:\{type:'string',maxLength:100\},cursor:\{type:'string',maxLength:500\}/);
  assert.match(api,/app\.post\('\/v1\/agency\/workflow-drafts\/:draftId\/publish'/);
  assert.match(api,/ORDER BY created_at DESC,id DESC LIMIT \$6/);
  assert.match(api,/nextCursor:hasMore&&last\?encodeBoundCursor\(\{createdAt:last\.cursorCreatedAt,id:last\.id\},filterKey\):null/);
  assert.match(workflowStudioView,/Buscar workflows/);
  assert.match(workflowStudioView,/workflow-toolbar/);
  assert.match(workflowStudioView,/search\.addEventListener\('input'/);
  assert.match(workflowStudioView,/clearTimeout\(localWorkflowWorkspace\.searchTimer\)/);
  assert.match(workflowStudioView,/more\.addEventListener\('click',\(\)=>void loadLocalWorkflowDrafts\(true\)\)/);
  assert.match(demo,/async function loadLocalWorkflowDrafts\(append=false\)/);
  assert.match(demo,/requestToken!==localWorkflowWorkspace\.requestToken\|\|context!==localWorkflowContext\(\)\|\|localApiDemoActor\(\)!==actor\|\|localWorkflowWorkspace\.status!==status\|\|localWorkflowWorkspace\.query\.trim\(\)!==search/);
  assert.match(demo,/if\(append\)\{const existing=new Set\(localWorkflowWorkspace\.items\.map\(item=>item\.id\)\);localWorkflowWorkspace\.items\.push\(\.\.\.incoming\.filter\(item=>!existing\.has\(item\.id\)\)\)\}/);
  assert.match(demo,/async function publishLocalWorkflow\(item\)/);
  assert.match(workflowStudioView,/publishAuthorized/);
  assert.match(demo,/localApiHasCapability\('workflows\.publish'\)/);
  assert.match(api,/existingClaimsChanged:\{type:'boolean',const:false\}/);
  assert.match(workflowStudioView,/Publicar versión/);
});

test('claim assignment and workflow mutations cannot overwrite a newly opened claim',()=>{
  assert.match(demo,/staffClaimMutationHelpers\.assignStaffClaimWithContext\(currentStaffAuthGateContext\(\),membershipId\)/);
  assert.match(demo,/staffClaimMutationHelpers=module;staffAuthGateView=module\.renderStaffAuthGateView/);
  assert.match(staffAuthGateView,/export \{assignStaffClaimWithContext,loadStaffAssigneesWithContext\}/);
  assert.match(staffAssignmentModule,/context\.staffAuthSession\.snapshot === auth/);
  assert.match(staffAssignmentModule,/context\.staffClaimsGeneration === generation && context\.staffClaimsDetail\?\.id === claimId/);
  assert.match(staffAssignmentModule,/if \(owner\.current\(\)\) \{/);
  assert.match(staffAssignmentModule,/refreshActivity: context\.refreshStaffActivity/);
  const start=demo.indexOf('async function transitionStaffClaim('),end=demo.indexOf('\nasync function ',start+1),body=demo.slice(start,end);
  assert.match(body,/const isSameClaim=\(\)=>generation===staffClaimsGeneration&&staffClaimsDetail\?\.id===claimId/);
  assert.match(body,/const isCurrent=\(\)=>isSameClaim\(\)&&staffCapabilitiesVerified&&staffCanReadWorkflow&&!staffWorkflowReadDenied&&staffClaimsCanWrite/);
  assert.match(body,/const client=await staffClaimsClientForSession\(\);if\(!isCurrent\(\)\)return;const changed=await client\.transition/);
  assert.match(body,/if\(error\.status===403\)staffClaimsCanWrite=false/);
  assert.match(body,/finally\{if\(isSameClaim\(\)\)\{if\(refreshGeneration===staffWorkflowGeneration\)staffWorkflowLoading=false;staffWorkflowMutation=false;renderStaffAuthGate\(\)\}\}/);
  assert.match(demo,/function beginStaffClaimsPageRead\(\)\{[\s\S]*?clearStaffClaimsWorkspace\(\{preservePersonalViews:true\}\);staffClaimsQuery=query;[\s\S]*?staffClaimsView='list';staffClaimsLoading=true/);
  assert.match(demo,/function beginStaffClaimDetailRead\(claimId,clientId\)\{[^\n]*\s*staffTaskReadIdentity=null;staffTaskChecklistReadIdentity=null;staffTaskRetryCursor=null;\s*staffClaimsPageReadIdentity=null;\s*staffClaimDetailReadIdentity\?\.customValues\?\.controller\?\.dispose\(\);\s*staffClaimDetailReadIdentity=null;\s*staffWorkflowReadDenied=false;\s*if\(staffClaimsDetail\?\.id!==claimId\)staffCalendarSelectedRange=null;\s*const agencyId=staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|'';const generation=\+\+staffClaimsGeneration;staffWorkflowMutation=false/);
  assert.match(staffAuthGateView,/button\('Volver a la cartera','',\(\)=>\{if\(staffClaimCustomValuesPending\(context\)\)return;context\.staffClaimsGeneration\+\+;context\.staffWorkflowMutation=false/);
  assert.match(staffAuthGateView,/button\('Volver','',\(\)=>\{if\(!canAct\(\)\)return;context\.staffClaimsGeneration\+\+;context\.staffWorkflowMutation=false/);
});

test('staff claim assignment and stage transitions expose exact scoped retries after ambiguous responses',()=>{
  for(const [name,kind] of [['transitionStaffClaim','transition']]){
    const body=demo.match(new RegExp(`async function ${name}\\([^\\n]*\\)\\{([\\s\\S]*?)\\n\\}`))?.[1]??'';
    assert.match(body,new RegExp(`pending&&pending\\.kind==='${kind}'`));
    assert.match(body,/pending\.claimId===claimId&&pending\.claimVersion===claimVersion&&pending\.generation===generation/);
    assert.match(body,/retryMatches\?pending\.idempotencyKey/);
    assert.match(body,/retryableMutationOutcome\(error\)\)staffClaimMutationRetry=\{kind/);
  }
  assert.match(staffAssignmentModule,/pending\?\.kind === 'assign' && pending\.auth === auth/);
  assert.match(staffAssignmentModule,/pending\.claimVersion === claimVersion && pending\.generation === generation/);
  assert.match(staffAssignmentModule,/retryMatches \? pending\.idempotencyKey/);
  assert.match(staffAssignmentModule,/context\.retryableMutationOutcome\(error\)/);
  assert.match(demo,/get staffClaimMutationRetry\(\)\{return staffClaimMutationRetry\}/,'the staff view receives the pending action scoped to the loaded claim');
  assert.match(staffAuthGateView,/const retryCurrent=Boolean\(workflowRetry&&workflowRetry\.claimId===context\.staffClaimsDetail\.id&&workflowRetry\.claimVersion===context\.staffClaimsDetail\.version&&workflowRetry\.generation===context\.staffClaimsGeneration\)/);
  assert.match(staffAuthGateView,/Reintentar asignación/);
  assert.match(staffAuthGateView,/Reintentar cambio de etapa/);
  assert.match(staffAuthGateView,/action\.disabled=!context\.staffClaimsCanWrite\|\|context\.staffWorkflowMutation\|\|context\.staffClaimsSaving\|\|Boolean\(context\.staffClaimEditAttempt\)\|\|context\.staffClientSaving\|\|Boolean\(context\.staffClientUpdateAttempt\)\|\|hasPendingStaffMortgageMutation\(context\.staffMortgageRecords\)\|\|staffNotesMutationPending\(context\)\|\|\(relationshipRestorePending\(context\)\|\|\(staffTaskMutationPending\(context\)\|\|staffClaimCustomValuesPending\(context\)\)\)\|\|!transition\.ready\|\|retryCurrent/,'other stage transitions are blocked until the ambiguous action is resolved');
  assert.match(staffAuthGateView,/saveAssignment\.disabled=context\.staffWorkflowMutation\|\|context\.staffClaimsSaving\|\|Boolean\(context\.staffClaimEditAttempt\)\|\|context\.staffClientSaving\|\|Boolean\(context\.staffClientUpdateAttempt\)\|\|hasPendingStaffMortgageMutation\(context\.staffMortgageRecords\)\|\|staffNotesMutationPending\(context\)\|\|\(relationshipRestorePending\(context\)\|\|\(staffTaskMutationPending\(context\)\|\|staffClaimCustomValuesPending\(context\)\)\)\|\|!context\.staffAssignees\.length\|\|retryCurrent/,'assignment controls are blocked while a pending mutation is unresolved');
});

test('staff claim workspace binds the loaded claim summary to both the requested claim and client IDs',()=>{
  const loader=staffCoreClaimModule;
  const validator=readFileSync(resolve(root,'src/staff-claims-workspace.js'),'utf8');
  assert.match(loader,/client\.read\(claimId,clientId\)/);
  assert.match(validator,/function validateClaimDetail\(item, expectedId, expectedClientId = null\)/);
  assert.match(validator,/item\.clientId !== expectedClientId/);
  assert.match(validator,/return Object\.freeze\(\{\s*id: item\.id,\s*clientId: item\.clientId/);
  assert.match(api,/required:\['id','clientId','clientName','propertyLinked','lossType','lossDate','region','stage','status','version'\]/);
  assert.match(api,/SELECT c\.id,c\.client_id AS "clientId",cl\.display_name AS "clientName"/);
});

test('task mutations discard late responses after claim navigation',()=>{
  const writer=readFileSync(resolve(root,'src/staff-checklist-mutations.js'),'utf8');
  assert.match(demo,/mutateStaffTaskChecklistItemWithContext\(currentStaffAuthGateContext\(\),item,fields\)/);
  assert.match(demo,/saveStaffTaskChecklistFormWithContext\(currentStaffAuthGateContext\(\),form\)/);
  assert.match(writer,/scope.identity\(\)&&context.staffTaskMutationToken===token/);
  assert.match(writer,/if\(!owned\(\)\|\|!scope.current\(\)\)return/);
  assert.match(writer,/if\(owned\(\)\)/);
  assert.match(writer,/context.staffTaskSaving=false/);
  assert.match(demo,/staffTaskMutationGeneration\+\+;staffClientGeneration\+\+;(?:resetStaffClaimCreate\(\);)?clearStaffClientRecords/);
  assert.match(demo,/function clearStaffClaimsWorkspace\(\{preservePersonalViews=false\}=\{\}\)\{[^\n]*staffTaskMutationGeneration\+\+;[^\n]*staffTaskSaving=false;[^\n]*staffCalendarMutationGeneration\+\+;staffCalendarPendingMutation=null;staffCalendarFormDraft=null;staffCalendarSaving=false/);
  assert.match(staffAuthGateView,/button\('Volver a la cartera','',\(\)=>\{if\(staffClaimCustomValuesPending\(context\)\)return;context\.staffClaimsGeneration\+\+;context\.staffWorkflowMutation=false;context\.staffTaskMutationGeneration\+\+;context\.staffTaskSaving=false/);
  assert.match(staffAuthGateView,/button\('Volver','',\(\)=>\{if\(!canAct\(\)\)return;context\.staffClaimsGeneration\+\+;context\.staffWorkflowMutation=false;context\.staffTaskMutationGeneration\+\+;context\.staffTaskSaving=false/);
});

test('calendar writes discard late responses after claim navigation',()=>{
  assert.match(demo,/function newStaffCalendarMutation[\s\S]*?claimId=staffClaimsDetail.id,claimGeneration=staffClaimsGeneration/);
  assert.match(demo,/isCurrent:\(\)=>mutation===staffCalendarMutationGeneration&&claimGeneration===staffClaimsGeneration&&staffClaimsDetail\?\.id===claimId&&staffAuthSession.snapshot===auth/);
  for(const name of ['saveStaffCalendarEvent','cancelStaffCalendarEvent']){
    const start=demo.indexOf(`async function ${name}(`),rest=demo.slice(start),next=rest.slice(1).search(/\n(?:async )?function /),body=rest.slice(0,next<0?undefined:next+1);
    if(name==='saveStaffCalendarEvent'){assert.match(body,/const operation=newStaffCalendarMutation\(/);assert.match(body,/operation\.calendarCivilProof=civilAttempt\.proof/);assert.match(body,/return persistStaffCalendarMutation\(operation\)/)}else assert.match(body,/persistStaffCalendarMutation\(newStaffCalendarMutation\(/);
  }
  assert.match(demo,/staffCalendarMutationGeneration\+\+;staffCalendarPendingMutation=null;staffCalendarFormDraft=null;staffCalendarSaving=false/);
  assert.match(staffAuthGateView,/context.staffCalendarMutationGeneration\+\+;context.staffCalendarSaving=false;context.staffCalendarPendingMutation=null;context.staffCalendarFormDraft=null/);
});

test('claim task panel uses verified task capabilities and preserves claim association on create',()=>{
  assert.match(staffCoreClaimModule,/staffTasksRead:'tasks\.read'/);
  assert.match(staffCoreClaimModule,/staffTasksWrite:'tasks\.write'/);
  assert.match(readFileSync(resolve(root,'src/staff-task-mutation-refresh.js'),'utf8'),/client.readTasks\(scope.claimId,filters\)/);
  assert.match(readFileSync(resolve(root,'src/staff-task-mutations.js'),'utf8'),/client.createTask\(scope.claimId,attempt.fields,attempt.key\)/);
  assert.match(readFileSync(resolve(root,'src/staff-task-mutations.js'),'utf8'),/client.updateTask\(scope.claimId,attempt.taskId,attempt.version,attempt.fields,attempt.key\)/);
  assert.match(staffAuthGateView,/Tareas del claim/);
  assert.match(readFileSync(resolve(root,'src/staff-checklist-mutation-refresh.js'),'utf8'),/client.readTaskChecklistPage\(recovery.taskId,\{status:recovery.archived\?'archived':'active'\}\)/);
  assert.match(readFileSync(resolve(root,'src/staff-checklist-mutations.js'),'utf8'),/client.createTaskChecklistItem\(attempt.taskId,attempt.fields,attempt.key\)/);
  assert.match(readFileSync(resolve(root,'src/staff-checklist-mutations.js'),'utf8'),/client.updateTaskChecklistItem\(attempt.taskId,attempt.itemId,attempt.version,attempt.fields,attempt.key\)/);
  assert.match(staffAuthGateView,/context\.renderStaffTaskChecklist\(task\)/);
  assert.match(demo,/Reintentar checklist/);
  assert.match(readFileSync(resolve(root,'src/staff-task-mutations.js'),'utf8'),/attempt.fields.status==='done'&&attempt.checklistRequired/);
  assert.match(readFileSync(resolve(root,'src/staff-task-checklist-preflight.js'),'utf8'),/Completa al menos un paso requerido y todos los pasos requeridos/);
  assert.match(readFileSync(resolve(root,'src/staff-task-mutations.js'),'utf8'),/verifyStaffTaskRequiredChecklist\(client,\{taskId:attempt.taskId,taskVersion:attempt.version,current:permitted\}\)/);
  assert.match(staffCoreClaimModule,/staffCalendarRead:'calendar\.read'/);
  assert.match(demo,/client\.readClaimCalendar\(claimId,\{\.\.\.range,includeTasks\}\)/);
  assert.match(demo,/dispatchStaffCalendarCreation\(currentStaffAuthGateContext\(\),op,client\)/);
  assert.match(demo,/client\.updateCalendarEvent\(op.scope.claimId,op.eventId,op.version,op.payload,op.key\)/);
  assert.match(staffAuthGateView,/textContent='Editar cita'/);
  assert.match(demo,/client\.cancelCalendarEvent\(op.scope.claimId,op.eventId,op.version/);
  assert.match(staffAuthGateView,/Calendario del claim/);
});

test('staff calendar reads bind claim, request generation and auth errors to the opening context',()=>{
  const calendar=demo.match(/async function loadStaffClaimCalendar\(\)[\s\S]*?\nfunction staffCalendarInputValue/)?.[0]||'';
  assert.match(calendar,/const claimGeneration=staffClaimsGeneration;const claimId=staffClaimsDetail\.id;\s*const isCurrent=\(\)=>generation===staffCalendarGeneration&&claimGeneration===staffClaimsGeneration&&staffClaimsDetail\?\.id===claimId/);
  assert.match(calendar,/await staffClaimsClientForSession\(\);if\(!isCurrent\(\)\)return;[\s\S]*?const range=eventType==='reminder_backlog'\?\{\}:\{\.\.\.staffCalendarDateRange\(\),\.\.\.\(eventType\?\{eventType\}:\{\}\)\};const data=eventType==='reminder_backlog'\?[\s\S]*?:await client\.readClaimCalendar\(claimId,\{\.\.\.range,includeTasks\}\);if\(!isCurrent\(\)\)return/);
  assert.match(calendar,/catch\(error\)\{\s*if\(!isCurrent\(\)\)return/);
  assert.match(calendar,/error\.status===401\)\{await handleStaffCalendarUnauthorized\(error,claimGeneration\);return\}/);
  assert.match(calendar,/finally\{try\{if\(isCurrent\(\)\)\{staffCalendarLoading=false;const sourceId=staffClaimDetailReadIdentity\?\.calendarSource\?\.id;if\(sourceId&&staffCapabilitiesVerified&&staffCalendarRead\)await loadStaffCalendarSource\(currentStaffAuthGateContext\(\),sourceId\);if\(isCurrent\(\)\)\{renderStaffAuthGate\(\);focus\.restore\(\)\}\}\}finally\{focus\.dispose\(\)\}\}/);
});

test('Mitigation inbox status filter uses the claim-scoped API filter and reflects empty results',()=>{
  assert.match(demo,/data-mitigation-inbox-status/);
  assert.match(demo,/statusFilter\.addEventListener\('change',[\s\S]*?loadLocalStaffMitigationInbox\(\)/);
  assert.match(demo,/query\.set\('status',localMitigationInbox\.statusFilter\)/);
  assert.match(demo,/No partner requests match this status\./);
});

test('Mitigation partner portal refresh and pagination reach their local API handlers',()=>{
  const portal=demo.match(/function renderLocalMitigationPortal\([\s\S]*?\n}\n/)[0];
  assert.match(portal,/data-mitigation-portal-refresh/);
  assert.match(portal,/refresh\.addEventListener\('click',[\s\S]*?loadLocalMitigationPortal\(\{refreshClaims:true\}\)/);
  assert.match(portal,/data-mitigation-portal-retry/);
  assert.match(portal,/data-mitigation-portal-claims-more/);
  assert.match(portal,/data-mitigation-portal-more/);
  const genericStart=demo.indexOf("if (!button || button.matches('button[type=\"submit\"]')");
  const genericClick=demo.slice(genericStart,demo.indexOf("const label = button.innerText.trim()",genericStart));
  for(const control of ['data-mitigation-portal-refresh','data-mitigation-portal-retry','data-mitigation-portal-claims-more','data-mitigation-portal-more'])assert.ok(genericClick.includes(control),`${control} bypasses generic demo feedback interception`);
});

test('Mitigation partner and staff request lists expose cursor paging and preserve filters on append',()=>{
  const portalLoad=demo.match(/async function loadLocalMitigationPortal[\s\S]*?\n}\n/)[0];
  const portalMore=demo.match(/async function loadMoreLocalMitigationPortalRequests[\s\S]*?\n}\n/)[0];
  const staffMore=demo.match(/async function loadMoreLocalStaffMitigationRequests[\s\S]*?\n}\n/)[0];
  assert.match(portalLoad,/result\.body\.nextCursor/);
  assert.match(portalMore,/appendCursorPage/);
  assert.match(demo,/data-mitigation-portal-more/);
  assert.match(staffMore,/query\.set\('status',statusFilter\)/);
  assert.match(staffMore,/appendCursorPage/);
  assert.match(demo,/data-mitigation-inbox-more/);
  assert.match(demo,/Could not load next page:/);
});

test('Mitigation partner access directory supports append-only cursor paging',()=>{
  const loader=demo.match(/async function loadLocalStaffMitigationShares[\s\S]*?\n}\n/)[0];
  const more=demo.match(/async function loadMoreLocalStaffMitigationPartners[\s\S]*?\n}\n/)[0];
  assert.match(loader,/result\.body\.nextCursor/);
  assert.match(more,/appendCursorPage/);
  assert.match(demo,/data-mitigation-shares-more/);
  assert.match(demo,/Could not load next page:/);
});

test('Mitigation partner directory status gates usable-share counts and labels inactive access as blocked',()=>{
  assert.match(demo,/filter\(item=>item\.isShared&&item\.status==='active'&&item\.partnerStatus==='active'\)\.length/);
  assert.match(demo,/item\.status==='active'&&item\.partnerStatus==='active'\?'usable':'blocked'/);
});

test('approval queue exposes recoverable cursor pagination without dropping the active query',()=>{
  const loader=demo.match(/async function loadLocalApprovals\([\s\S]*?\n}\n/)[0];
  assert.match(loader,/params\.set\('cursor',cursor\)/);
  assert.match(loader,/appendCursorPage/);
  assert.match(loader,/localApprovals\.pageError=error\.message/);
  assert.match(importStudioView,/Cargar más propuestas/);
  assert.match(demo,/mode==='more'[\s\S]*?loadLocalApprovals\(\{append:true\}\)/);
});

test('approval refresh discards cached previews before revalidating claim access',()=>{
  const start=demo.indexOf('async function loadLocalApprovals');
  const end=demo.indexOf('\nfunction openWelcomeDraftReview',start);
  const loader=demo.slice(start,end);
  assert.match(loader,/if\(!append\)\{localApprovals\.items=\[\];localApprovals\.selectedId='';localApprovals\.confirmation=null;localApprovals\.nextCursor=null\}renderLocalApprovals\(\)/);
  const listStart=api.indexOf("app.get('/v1/approvals'");
  const listEnd=api.indexOf("app.get('/v1/approvals/:approvalId'",listStart);
  const listRoute=api.slice(listStart,listEnd);
  assert.match(listRoute,/claim_id IS NULL OR \$9::text='agency_admin' OR EXISTS\(SELECT 1 FROM claims c JOIN clients cl/);
  assert.match(listRoute,/c\.assignee_membership_id=\$10 OR c\.created_by=\$11/);
});

test('approval list and detail use the authorized claim reference when it is loaded',()=>{
  assert.match(demo,/const linkedClaim=item\.claimId&&localApprovals\.claimsActor===localApiDemoActor\(\)\?localApprovals\.claims\.find\(candidate=>candidate\.id===item\.claimId\):null;claim\.textContent=item\.claimId\?\(linkedClaim\?claimDisplayReference\(linkedClaim\):item\.claimId\.slice\(0,8\)\):'Agencia'/);
  assert.match(demo,/classificationClaim\?claimDisplayReference\(classificationClaim\):selected\.claimId\.slice\(0,8\)/);
  assert.match(demo,/loadLocalApprovalClaimReference\(selected\.claimId,selected\.id\)/);
});

test('dashboard claim queue keeps the canonical number from the authorized claims feed',()=>{
  const start=demo.indexOf('function renderLocalDashboardQueue');
  const end=demo.indexOf('\nfunction renderLocalEmailClassificationSummary',start);
  const view=demo.slice(start,end);
  assert.match(view,/claimRef\.textContent=claimDisplayReference\(claim\)/);
  assert.match(view,/typeof claim\.claimNumber!=='string'/);
});

test('new approval forms paginate claim choices without rebuilding or losing typed fields',()=>{
  const loader=demo.match(/async function loadLocalApprovalClaims\([\s\S]*?\n}\n/)[0];
  assert.match(loader,/new URLSearchParams\(\{limit:'50'\}\)/);
  assert.match(loader,/params|query\.set\('cursor',cursor\)/);
  assert.match(loader,/appendCursorPage/);
  assert.match(demo,/function renderLocalApprovalClaimChoices\([\s\S]*?select\.append\(option\)/);
  assert.match(demo,/data-local-approval-claims-more/);
  assert.match(demo,/loadLocalApprovalClaims\(\{append:/);
  assert.match(loader,/actor!==localApiDemoActor\(\)/);
});

test('email draft folder follows approval cursors and offers a recoverable load-more control',()=>{
  const loader=demo.match(/async function loadEmailApprovalDrafts\([\s\S]*?\n}\n/)[0];
  assert.match(loader,/params\.set\('cursor',cursor\)/);
  assert.match(loader,/appendCursorPage/);
  assert.match(loader,/localEmailApprovalDrafts\.pageError=error\.message/);
  assert.match(demo,/data-email-drafts-next/);
  assert.match(demo,/loadEmailApprovalDrafts\(\{append:true\}\)/);
  assert.match(demo,/localEmailApprovalDrafts\.context&&localEmailApprovalDrafts\.context!==context/);
});

test('Import Center review history loads further batches without losing prior decisions',()=>{
  const loader=demo.match(/async function refreshLocalImportBatches\([\s\S]*?\n}\n/)[0];
  assert.match(loader,/params\.set\('cursor',cursor\)/);
  assert.match(loader,/appendCursorPage/);
  assert.match(loader,/localImportBatches\.pageError=error\.message/);
  assert.match(demo,/Cargar más propuestas/);
  assert.match(demo,/action==='more'[\s\S]*?refreshLocalImportBatches\(\{append:true\}\)/);
  assert.match(importStudioView,/requestToken\+\+;localImportBatches\.actor=target\.value/);
});

test('custom field backfill proposals preserve status, actor and staged-data omission across pages',()=>{
  const loader=demo.match(/async function loadLocalAdminBackfills\([\s\S]*?\n}\n/)[0];
  assert.match(loader,/query\.set\('status',filter\)/);
  assert.match(loader,/query\.set\('cursor',cursor\)/);
  assert.match(loader,/appendCursorPage/);
  assert.match(loader,/page\.body/);
  assert.match(demo,/Cargar más propuestas/);
  assert.match(demo,/button\.dataset\.adminBackfillAction==='more'[\s\S]*?loadLocalAdminBackfills\(\{append:true\}\)/);
  assert.match(demo,/custom-field-backfills\?\$\{query\}/);
});

test('custom field backfill target records page by entity and retain entered values and checks',()=>{
  const loader=demo.match(/async function loadMoreLocalAdminBackfillRecords\([\s\S]*?\n}\n/)[0];
  assert.match(loader,/\['client','claim'\]\.includes\(entityType\)/);
  assert.match(loader,/recordCursors\[entityType\]/);
  assert.match(loader,/localAdminBackfills\.records\[entityType\]\.push/);
  assert.match(loader,/localCustomerRequest\(`\$\{path\}\?\$\{query\}`/);
  assert.match(demo,/function captureLocalAdminBackfillDraft\([\s\S]*?includeRecord[\s\S]*?draftValues/);
  assert.match(demo,/data-admin-backfill-records-more/);
  assert.match(demo,/recordPageErrors\[entityType\]=error\.message/);
  assert.match(demo,/state\.roleDemo==='Admin'&&role!=='Admin'\)\{localAdminBackfills\.request\+\+;localAdminBackfills\.recordsRequest\+\+/);
  assert.match(demo,/localAdminBackfills\.recordMoreBusy='';if\(state\.roleDemo==='Admin'\)renderLocalAdminBackfills/);
});

test('portal and Mitigation agency inboxes follow effective capabilities rather than a fixed role allowlist',()=>{
  const portalLoad=demo.match(/async function loadLocalStaffPortalInbox[\s\S]*?\n}\n/)[0];
  const portalRender=demo.match(/function renderLocalStaffPortalInbox[\s\S]*?\n}\n/)[0];
  const mitigationLoad=demo.match(/async function loadLocalStaffMitigationInbox[\s\S]*?\n}\n/)[0];
  const mitigationRender=demo.match(/function renderLocalStaffMitigationInbox[\s\S]*?\n}\n/)[0];
  for(const [name,source,capability] of [
    ['portal load',portalLoad,'portal_requests.read'],['portal render',portalRender,'portal_requests.read'],
    ['Mitigation load',mitigationLoad,'mitigation_requests.read'],['Mitigation render',mitigationRender,'mitigation_requests.read'],
  ]){
    assert.ok(source.includes(`localApiHasCapability('${capability}')`),`${name} requires its effective API capability`);
    assert.doesNotMatch(source,/\['Admin','Adjuster'\]\.includes\(state\.roleDemo\)/,`${name} does not hard-code eligible staff roles`);
  }
});

test('empty Portal and Mitigation inboxes keep refresh and status filters usable',()=>{
  const portalRender=demo.match(/function renderLocalStaffPortalInbox\(\)[\s\S]*?\n}\n/)?.[0]||'';
  const mitigationRender=demo.match(/function renderLocalStaffMitigationInbox\(\)[\s\S]*?\n}\n/)?.[0]||'';
  assert.match(portalRender,/filterSelect\.disabled=localPortalInbox\.loading/);
  assert.match(portalRender,/\[data-portal-inbox-refresh\]'\)\.disabled=localPortalInbox\.loading/);
  assert.match(portalRender,/moreButton\.hidden=localPortalInbox\.loading\|\|!localPortalInbox\.nextCursor/);
  assert.doesNotMatch(portalRender,/items\.length[^;]{0,80}\.disabled/);
  assert.match(mitigationRender,/statusFilter\.disabled=localMitigationInbox\.loading/);
  assert.match(mitigationRender,/\[data-mitigation-inbox-refresh\]'\)\.disabled=localMitigationInbox\.loading/);
  assert.match(mitigationRender,/more\.hidden=!localMitigationInbox\.nextCursor/);
  assert.doesNotMatch(mitigationRender,/items\.length[^;]{0,80}\.disabled/);
});

test('approval decisions capture an optional human note only in the approval record',()=>{
  assert.match(demo,/data-approval-decision-note/);
  assert.match(demo,/selected\.status==='pending'&&state\.roleDemo==='Admin'&&selected\.createdBy!==localApiActorId\(\)&&localApiHasCapability\('approvals\.decide'\)/);
  assert.match(demo,/decisionNote\.trim\(\)\?\{decisionNote:decisionNote\.trim\(\)\}:\{\}/);
  assert.match(demo,/La aprobación no ejecuta acciones externas\./);
  assert.match(demo,/confirmPanel\.setAttribute\('role','group'\)/);
  assert.match(demo,/Confirmar en demo/);
  assert.match(demo,/mode==='confirm-change'/);
  assert.doesNotMatch(demo.match(/async function changeLocalApprovalStatus[\s\S]*?\nfunction installLocalApprovalListeners/)?.[0]||'',/window\.confirm/);
});

test('approval queue exposes a local-only independent reviewer actor for Admin demo',()=>{
  assert.match(demo,/dataset\.localApprovalAction='review-as-reviewer'/);
  assert.match(demo,/const localApprovalRequestActor = \(\) => approvalActorForDemo/);
  assert.match(demo,/function localApiActorId\(\)\{return approvalActorIdForDemo/);
  assert.match(demo,/mode==='review-as-reviewer'[\s\S]*?localApprovals\.reviewerMode=!localApprovals\.reviewerMode/);
  assert.match(demo,/!localApprovals\.reviewerMode&&\['draft','pending'\]/);
  assert.match(demo,/!localApprovals\.reviewerMode&&localApiHasCapability\('approvals\.read'\)/);
});

test('local approval queue replaces the static waiting count with its current result count',()=>{
  const renderer=demo.slice(demo.indexOf('function renderLocalApprovals'),demo.indexOf('\nfunction localApiActorId',demo.indexOf('function renderLocalApprovals')));
  assert.match(renderer,/const canReadApprovals=localActiveCapabilitiesStatus==='ready'&&localApiHasCapability\('approvals\.read'\)/);
  assert.match(renderer,/queueCount\.textContent=canReadApprovals&&localApprovals\.loaded\?`\$\{localApprovals\.items\.length\} mostradas · demo local`:'Cola local · demo'/);
  assert.match(renderer,/if\(!canReadApprovals\)[\s\S]*?localActiveCapabilitiesStatus==='loading'\?'Verificando permisos del rol demo…':localActiveCapabilitiesStatus==='unavailable'\?'No se pudieron verificar los permisos; las propuestas permanecen ocultas\.':'Tu rol demo no tiene permiso para consultar propuestas/);
});

test('an active approvals route rechecks its scoped queue when capabilities finish loading',()=>{
  const refresh=demo.match(/function refreshActiveApprovalWorkspaceAfterCapabilities\(\)\{[\s\S]*?\n\}/)?.[0]||'';
  const capabilities=demo.match(/async function loadLocalActiveCapabilities\(\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(refresh,/document\.querySelector\('\.screen\.active'\)\?\.id!=='approvals'\)return/);
  assert.match(refresh,/ensureLocalApprovalContext\(\);\s*renderLocalApprovals\(\);\s*if\(localActiveCapabilitiesStatus!=='ready'\)return/);
  assert.match(refresh,/localApprovals\.view==='keys'[\s\S]*?loadPortalDeliveryKeyHistory\(\)/);
  assert.match(refresh,/localApprovals\.view==='delivery'\)void loadPortalDeliveryReviews\(\)/);
  assert.match(refresh,/localApiHasCapability\('approvals\.read'\)&&\(!localApprovals\.loaded\|\|localApprovals\.actor!==localApprovalRequestActor\(\)\)\)void loadLocalApprovals\(\)/);
  assert.match(capabilities,/refreshActiveApprovalWorkspaceAfterCapabilities\(\);refreshActiveAutomationWorkspaceAfterCapabilities\(\);refreshActiveWorkflowWorkspaceAfterCapabilities\(\);announceLocalCapabilitiesReady\(role\);return\}/,'Admin instant capability snapshots refresh approvals and automations');
  assert.match(capabilities,/if\(state\.roleDemo===role\)refreshActiveApprovalWorkspaceAfterCapabilities\(\)/,'async snapshots refresh approvals only for the current role');
});

test('Email and SMS review actions create local approval drafts and never call delivery providers',()=>{
  assert.match(demo,/function queueCommunicationForReview\(screenId,button\)/);
  assert.match(demo,/localCustomerRequest\('\/v1\/approvals',[\s\S]*?body:JSON\.stringify\(\{actionType,title,summary,claimId,preview/);
  assert.match(demo,/window\.go\?\.\('approvals',button\)/);
  assert.match(demo,/if \(\(screenId === 'email' \|\| screenId === 'phone'\) && \/\^\(send\|review & send\|request review\)\$\/i\.test\(label\)\) \{\s*void queueCommunicationForReview\(screenId,button\); return true;/);
  assert.equal((html.match(/data-action="send-email">Request review/g)||[]).length,2);
  assert.match(demo,/if\(!content\)\{toast\('Escribe el borrador antes de solicitar revisión\.'/);
  assert.match(demo,/Borrador local guardado para revisión · no enviado/);
  assert.match(demo,/const associatedClaim=phone\?phoneMatchFor/);
  assert.ok(demo.includes('const claimId=linkedCommunicationClaimId(associatedClaim)'));
  assert.doesNotMatch(demo.match(/async function queueCommunicationForReview[\s\S]*?\nfunction installLocalApprovalListeners/)?.[0]||'',/sendgrid|gmail\.com|vonage\.com|resend\.com/);
});

test('unmatched synthetic email can be queued for human classification without sending or copying its body',()=>{
  assert.match(demo,/async function queueEmailClassification\(sourceMessageId,title,button\)/);
  assert.match(demo,/actionType:'email_classification'/);
  assert.match(demo,/preview:\{subject:title,sourceMessageId,details:`Entrada de email sintética · clasificación pendiente de revisión humana · sin contenido ni adjuntos`\}/);
  assert.match(demo,/document\.addEventListener\('click',event=>\{const button=event\.target\.closest\?\.\('\[data-email-classify\]'\)/);
  assert.match(emailWorkspaceView,/const needsClassification=Boolean\(sourceMessageId\)&&\/no claim created\/i\.test\(firstThread\.innerText\)&&!emailMatchFor\(name\)/);
  assert.match(demo,/item\.actionType==='email_classification'&&item\.preview\?\.sourceMessageId===sourceMessageId/);
  assert.match(demo,/claimLabel\.textContent=item\?\.actionType==='email_classification'\?'Claim identificado · obligatorio para clasificar'/);
  assert.match(demo,/sourceInput\.readOnly=item\?\.actionType==='email_classification'/);
  assert.match(demo,/const classificationMissingClaim=item\.actionType==='email_classification'&&!item\.claimId;submit\.disabled=classificationMissingClaim/);
  assert.match(demo,/selected\.actionType==='email_classification'\?'Aprobar y asociar claim'/);
  assert.match(demo,/Aprobar guardará la asociación local entre el mensaje sintético y el claim/);
  assert.match(demo,/if\(result\.body\.actionType==='email_classification'\)\{if\(action==='decision'&&result\.body\.status==='approved'\)\{localEmailMatchRecords\.request\+\+;localEmailMatchRecords\.loaded=false\}void localIntegrationInboxWorkspace\?\.load\(\)\}/);
  assert.match(emailWorkspaceView,/Clasificación confirmada · asociación local al claim/);
  assert.match(demo,/Aprobada · asociación guardada/);
});

test('the connected dashboard exposes only the role-authorized local email classification count and inbox route',()=>{
  assert.match(demo,/function renderLocalEmailClassificationSummary\(container,summary,integrationInboxSummary\)/);
  assert.match(demo,/if\(!summary\?\.visible\)\{status\.textContent='Esta perspectiva no tiene permiso para ver la cola de clasificación\.'/);
  assert.match(demo,/open\.dataset\.screen='email';open\.textContent='Abrir inbox'/);
  assert.match(demo,/renderLocalEmailClassificationSummary\(content,emailClassifications,integrationInbox\)/);
  assert.match(demo,/body\.emailClassifications\.draftCount!==null\|\|body\.emailClassifications\.pendingCount!==null/);
  assert.match(demo,/integrationInboxSummary\.pendingClassificationCount>0/);
  assert.match(demo,/open\.dataset\.screen='integrations';open\.textContent='Revisar emails pendientes'/);
  assert.match(demo,/body\.integrationInbox\.visible&&!Number\.isInteger\(body\.integrationInbox\.pendingClassificationCount\)/);
});

test('synthetic email intake drafts are tenant-scoped and checked again before review submission',()=>{
  assert.match(emailIntakeDrafts,/scopeKey = DEFAULT_EMAIL_INTAKE_SCOPE/);
  assert.match(emailIntakeDrafts,/function readDrafts\(storage, scopeKey = DEFAULT_EMAIL_INTAKE_SCOPE, legacyScopeKey = DEFAULT_EMAIL_INTAKE_SCOPE\)/);
  assert.match(demo,/scopeKey:localEmailIntakeScopeKey,contextKey:localEmailIntakeContextKey,legacyScopeKey:DEMO_AGENCY_ID/);
  assert.match(demo,/record\.scopeKey!==localEmailIntakeScopeKey\(\)/);
  assert.match(demo,/openSyntheticEmailIntakeDraft\(sourceMessageId,sourceButton\)/);
});

test('integration inbox classification drafts flow into the existing human approval queue',()=>{
  assert.match(demo,/prepareEmailClassification:\(sourceMessageId,button\)=>\{const entry=Object\.entries\(emailDemoSourceMessageIds\)\.find/);
  assert.match(demo,/openEmailClassificationApproval:\(approvalId\)=>\{if\(!approvalId\)return false;openLocalEmailIntakeReview\(approvalId\);return true\}/);
  assert.match(demo,/function openLocalEmailIntakeReview\(approvalId\)\{\s*localApprovals\.q='';localApprovals\.status='';localApprovals\.selectedId=approvalId\|\|'';localApprovals\.focusId=approvalId\|\|'';localApprovals\.loaded=false;localApprovals\.error='';localApprovals\.form='';localApprovals\.editing=null;localApprovals\.confirmation=null;window\.go\?\.\('approvals'\);\s*\}/);
  assert.match(demo,/async function queueEmailClassification\(sourceMessageId,title,button\)/);
  assert.match(demo,/localApprovals\.loaded=false;renderEmailWorkspace\(\);toast\(result\.status===200/);
  assert.match(api,/approval\.submit[\s\S]*syncSyntheticEmailClassificationDraft\(db,request,item\.preview\?\.sourceMessageId,'submitted_for_review'\)/);
  assert.match(api,/if\(item\.actionType==='email_classification'\)await syncSyntheticEmailClassificationDraft\(db,request,sourceMessageId,status==='approved'\?'applied':'rejected'\)/);
});

test('API-backed email approval drafts appear in Drafts and open the matching review record',()=>{
  assert.match(demo,/const localEmailApprovalDrafts=\{actor:'',context:'',items:\[\],nextCursor:null,moreBusy:false,pageError:'',busy:false,error:'',request:0\}/);
  assert.match(demo,/async function loadEmailApprovalDrafts\(\{append=false\}=\{\}\)[\s\S]*?params\.set\('cursor',cursor\)[\s\S]*?\['email_draft','email_classification','client_claim_intake'\]\.includes\(item\.actionType\)/);
  assert.match(demo,/data-email-drafts-next/);
  assert.match(emailWorkspaceView,/row\.dataset\.approvalDraft=item\.id/);
  assert.match(emailWorkspaceView,/Drafts: \(row\) => row\.dataset\.archived!=='true'&&Boolean\(row\.dataset\.localThread\|\|row\.dataset\.approvalDraft\)/);
  assert.match(demo,/if\(thread\.dataset\.approvalDraft\)\{localApprovals\.q='';localApprovals\.status='';localApprovals\.selectedId=thread\.dataset\.approvalDraft;localApprovals\.loaded=false;window\.go\?\.\('approvals'\);void loadLocalApprovals\(\);return\}/);
  assert.match(emailWorkspaceView,/Sent: \(\) => false/);
  assert.match(emailWorkspaceView,/Inbox: \(row\) => !row\.dataset\.localThread&&!row\.dataset\.approvalDraft&&row\.dataset\.archived!=='true'/);
  assert.match(emailWorkspaceView,/row\.hidden = !folderMatchers\[folder\]\?\.\(row\);/);
  assert.match(emailWorkspaceView,/\.mailbox\[data-email-folder="\$\{folderName\}"\]/);
  assert.match(emailWorkspaceView,/item\.dataset\.emailFolder===folder/);
  assert.match(emailWorkspaceView,/item\.dataset\.emailMailbox===\(state\.selectedMailbox/);
  assert.match(demo,/if\(document\.querySelector\('\.screen\.active'\)\?\.id==='email'\)\{renderEmailWorkspace\(\);void loadEmailApprovalDrafts\(\)\}/);
  assert.match(demo,/async function loadEmailApprovalDrafts\(\{append=false\}=\{\}\)[\s\S]*?const request=\+\+localEmailApprovalDrafts\.request;const cursor=append\?localEmailApprovalDrafts\.nextCursor:null;const role=state\.roleDemo/);
  assert.match(demo,/request===localEmailApprovalDrafts\.request&&context===`\$\{localApiDemoActor\(\)\}\|\$\{state\.roleDemo\}\|\$\{staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID\}/);
  assert.match(emailWorkspaceView,/mail-approval-load-status/);
  assert.match(demo,/data-email-drafts-refresh/);
  assert.match(demo,/async function loadEmailClaimMatchChoices\(body,select,\{next=false,query=localEmailMatchClaims\.query\}=\{\}\)[\s\S]*?localCustomerRequest\(`\/v1\/claims\?limit=50\$\{queryPart\}\$\{cursor\?`&cursor=\$\{encodeURIComponent\(cursor\)\}`:''\}`\)[\s\S]*?appendCursorPage\(\{items:localEmailMatchClaims\.items,nextCursor:cursor\},result\.body\)/);
  assert.match(demo,/const queryPart=searchQuery\?`&q=\$\{encodeURIComponent\(searchQuery\)\}`:''/);
  assert.match(demo,/searchLabel\.textContent='Buscar por número o cliente'/);
  assert.match(demo,/searchInput\.dataset\.volatileInput='true'/);
  assert.match(html,/el\.hasAttribute\('data-volatile-input'\)\|\|!el\.matches\('input\[id\],select\[id\],textarea\[id\]'\)/);
  assert.match(demo,/placeholder\.textContent='Selecciona un claim'/);
  assert.match(demo,/select\.value=localEmailMatchClaims\.items\.some\(claim=>claim\.id===current\)\?current:''/);
  assert.match(demo,/claims\.read/);
  assert.match(demo,/function openEmailClaimMatchDialog\(button\)/);
  assert.match(demo,/openEmailClaimMatchDialog\(button\); return true/);
  assert.match(demo,/const claim=localEmailMatchClaims\.actor===localApiDemoActor\(\)\?/);
  assert.match(demo,/data-email-match-refresh/);
  assert.match(demo,/localEmailMatchClaims\.request\+\+;localEmailMatchClaims\.actor='';localEmailMatchClaims\.items=\[\];localEmailMatchClaims\.cursor='';localEmailMatchClaims\.hasMore=false/);
  assert.match(demo,/if\(document\.querySelector\('\.screen\.active'\)\?\.id==='email'\)\{void loadEmailApprovalDrafts\(\);const modal=/);
  assert.match(demo,/const emailDemoSourceMessageIds=Object\.freeze\(/);
  assert.match(demo,/async function loadLocalEmailMatchRecords\([\s\S]*?localApiHasCapability\('claims\.read'\)[\s\S]*?params\.set\('cursor',cursor\)[\s\S]*?localCustomerRequest\(`\/v1\/email-matches\?\$\{params\}`/);
  assert.match(demo,/async function saveLocalEmailClaimMatch\([\s\S]*?\/v1\/email-matches\/\$\{sourceMessageId\}[\s\S]*?if-match/);
  assert.match(demo,/Asociación guardada en la base demo local · no se movió ni envió ningún correo/);
  assert.match(emailWorkspaceView,/Asociaciones de mensajes demo · persistidas solo localmente · Gmail desconectado/);
  assert.match(demo,/remove\.dataset\.emailMatchClear/);
  assert.match(demo,/¿Quitar la asociación local de este mensaje con el claim\?/);
  assert.match(demo,/association\?\.claimReference/);
  assert.match(emailWorkspaceView,/row\.dataset\.emailSourceId=emailDemoSourceMessageIds\[row\.dataset\.emailId\]\|\|''/);
});

test('applied synthetic email intake opens its generated Client 360 and claim workspace',()=>{
  assert.match(demo,/async function openLocalImportedClaim\(claimId,tab='tasks'\)/);
  assert.match(demo,/selected\.actionType==='client_claim_intake'&&selected\.status==='approved'&&selected\.claimId\)\{const openClaim=document\.createElement\('button'\);openClaim\.type='button';openClaim\.className='btn sm primary';openClaim\.textContent='Abrir cliente y claim'/);
  assert.match(demo,/openClaim\.addEventListener\('click',\(\)=>void openLocalImportedClaim\(selected\.claimId\)\)/);
});

test('large module renderers load on route entry with bounded loading and retry states',()=>{
  assert.match(demo,/import\('\.\/finance-mirror-view\.js'\)/);
  assert.match(demo,/import\('\.\/custom-data-table-view\.js'\)/);
  assert.match(demo,/import\('\.\/document-studio-view\.js'\)/);
  assert.match(demo,/renderCustomDataTable\(label\)[\s\S]*?Cargando tabla de datos demo[\s\S]*?Reintentar/);
  assert.match(demo,/renderLocalFinanceMirror\(\)[\s\S]*?No se pudo abrir la vista financiera/);
  assert.match(demo,/function renderDocumentStudio\(\)[\s\S]*?id!=='templates'\)return[\s\S]*?Cargando Document Studio demo[\s\S]*?Reintentar/);
});

test('financial mirror is read-only and local annotation controls use the scoped finance API',()=>{
  const accounting=html.match(/<section id=\"accounting\"[\s\S]*?<\/section>/)?.[0]||'';
  for(const view of ['all','Leads','Transactions','Gastos','Entradas'])assert.match(html,new RegExp(`data-accounting-nav=\"${view}\"`));
  assert.match(html,/id==='accounting'&&source\?\.dataset\?\.accountingNav\)document\.dispatchEvent\(new CustomEvent\('ocs:accounting-view'/);
  assert.match(accounting,/Snapshot sintético de solo lectura/);
  assert.match(accounting,/No hay ninguna cuenta de Sheets conectada/);
  assert.match(demo,/const localFinanceMirror=/);
  assert.match(demo,/finance\/source-rows/);
  assert.match(demo,/date:localFinanceMirror\.localFilter\.date,match:localFinanceMirror\.localFilter\.match,type:localFinanceMirror\.localFilter\.type,sort:localFinanceMirror\.localFilter\.sort/);
  assert.match(demo,/body\.summary\.carrierPaymentsCents/);
  assert.match(financeMirrorView,/Matching counts cover the full filtered snapshot/);
  assert.match(demo,/localFinanceMirror\.localFilter\[filter\.dataset\.financeFilter\]=filter\.value;void loadLocalFinanceMirror\(true\)/);
  assert.match(demo,/finance\/claim-options/);
  assert.match(demo,/function renderLocalFinanceMirror\(\)/);
  assert.match(financeMirrorView,/export function renderLocalFinanceMirrorView\(context\)/);
  assert.match(demo,/async function ensureFinanceAnnotationWorkspace\(\)[\s\S]*?import\('\.\/finance-annotation-workspace\.js'\)/);
  assert.match(demo,/async function openLocalFinanceAnnotation\(sourceRowId\)[\s\S]*?ensureFinanceAnnotationWorkspace\(\)/);
  assert.match(financeAnnotationWorkspace,/export function openFinanceAnnotationDialog/);
  assert.match(financeAnnotationWorkspace,/export async function saveFinanceAnnotationDialog/);
  assert.match(financeAnnotationWorkspace,/saveFinanceAnnotation\(\{ request, attempt \}\)/);
  assert.match(financeAnnotationWorkspace,/La respuesta quedó incierta/);
  assert.match(financeMirrorView,/const financeFilters=card\.querySelector\('\.accounting-filters'\);const canReadFinance=localFinanceMirror\.mode==='browser-demo'\|\|\(localActiveCapabilitiesStatus==='ready'&&localApiHasCapability\('finance\.read'\)\);if\(financeFilters&&!canReadFinance\)\{financeFilters\.replaceChildren\(\);financeFilters\.hidden=true;financeFilters\.setAttribute\('aria-hidden','true'\)\}/);
  assert.match(demoCss,/\[hidden\]\{display:none!important\}/);
  assert.match(demo,/data-finance-source/);
  assert.match(demo,/data-finance-filter/);
  assert.match(demo,/data-finance-more/);
  assert.match(demo,/data-finance-edit/);
  assert.match(demo,/data-finance-delete/);
  assert.match(financeAnnotationWorkspace,/if \(status === 'associated' && !claimId\)/);
  assert.match(demo,/if\(!window\.confirm\(translatePortalPreviewText\(`¿Eliminar la anotación local/);
  assert.match(demo,/if\(event\.detail\?\.id==='accounting'&&import\.meta\.env\.DEV\)void loadLocalFinanceMirror\(true\)/);
});

test('report filters are real local selects that recalculate the synthetic snapshot',()=>{
  const reports=html.match(/<section id="reports"[\s\S]*?<\/section>/)?.[0]||'';
  for(const filter of ['period','adjuster','type','state'])assert.match(reports,new RegExp(`data-report-filter="${filter}"`));
  assert.match(reports,/report-filter-status" role="status" aria-live="polite"/);
  assert.doesNotMatch(reports,/click a bar to drill into records/);
  assert.match(demo,/function applyReportFilters\(\)/);
  assert.match(demo,/Array\.from\(\{length:126\}/);
  assert.match(demo,/screen\.querySelector\('\.demo-module-filter-note'\)\?\.remove\(\);screen\.querySelector\('\.demo-module-filter-empty'\)\?\.remove\(\)/);
  assert.match(demo,/event\.target\.closest\('#accounting \[data-accounting-filter\], #reports \[data-report-filter\]'\)\) return/);
  assert.match(demo,/records\.filter\(record=>\(filters\.period==='30'/);
  assert.match(demo,/event\.target\.closest\?\.\('#reports \[data-report-filter\]'\)/);
  assert.match(demo,/state\.reportFilters\[reportFilter\.dataset\.reportFilter\]=reportFilter\.value;save\(\);applyReportFilters\(\)/);
  assert.match(demo,/filterValues=savedReportFilterTools\.normalizeSavedReportFilters\(state\.reportFilters\)/);
  assert.match(demo,/filters: savedReportFilterTools\.summarizeSavedReportFilters\(filterValues\)/);
  assert.match(demo,/const metrics=\[\.\.\.screen\.querySelectorAll\('\.metricgrid \.metric'\)\]/);
  const filterRenderer=demo.slice(demo.indexOf('function applyReportFilters()'),demo.indexOf('function ensureLocalClaimExportsPanel()',demo.indexOf('function applyReportFilters()')));
  assert.match(filterRenderer,/bar\.dataset\.heightLevel=String\(/);
  assert.doesNotMatch(filterRenderer,/\.style\.height\s*=/,'report chart levels must not write inline styles');
  for(let level=1;level<=20;level++)assert.match(demoCss,new RegExp(`\\.chartbars i\\[data-height-level="${level}"\\]`));
  const aiUsage=demo.slice(demo.indexOf('async function syncAiPolicyDashboard()'),demo.indexOf('async function loadLocalAiPolicy()',demo.indexOf('async function syncAiPolicyDashboard()')));
  assert.match(aiUsage,/bar\.dataset\.widthLevel=String\(demoProgressLevel\(/);
  assert.match(aiUsage,/await import\('\.\/ai-usage-dashboard\.js'\)/);
  assert.match(aiUsage,/actor!==localApiDemoActor\(\)\|\|request!==localAiUsage\.request\|\|data!==localAiUsage\.data/);
  assert.doesNotMatch(aiUsage,/\.style\.width\s*=/,'AI usage meter must not write inline width');
  assert.match(demo,/if\(meter\)\{meter\.classList\.add\('demo-progress-level'\);meter\.dataset\.widthLevel=String\(demoProgressLevel\(scenario\.used\/10\)\)\}/);
  for(let level=0;level<=20;level++){
    assert.match(demoCss,new RegExp(`#ai \\.statusbar i\\.demo-progress-level\\[data-width-level="${level}"\\]`));
    assert.match(demoCss,new RegExp(`#billingDemoPanel \\.billing-meter span\\.demo-progress-level\\[data-width-level="${level}"\\]`));
  }
  assert.doesNotMatch(demo,/if\(meter\)meter\.style\.width\s*=/,'billing simulation must not write inline width');
});

test('saved reports restore typed filters, support edits, and keep old local records compatible',()=>{
  assert.match(demo,/\['period', 'Rango de fechas', 'select'/);
  assert.match(demo,/\['claimType', 'Tipo de claim', 'select'/);
  assert.match(demo,/kind === 'report' \? 'Aplicar filtros' : 'Ver'/);
  assert.match(demo,/state\.reportFilters = \{ \.\.\.savedReportFilterTools\.savedReportFilters\(item\) \};\s*save\(\); applyReportFilters\(\)/);
  assert.match(demo,/savedReportFilterTools\.savedReportFiltersFromForm\(values\)/);
  assert.match(demo,/savedReportFilterTools\.savedReportFormValues\(item\)/);
  assert.match(demo,/import\('\.\/saved-report-filters\.js'\)/);
  assert.doesNotMatch(demo,/import\s*\{[^}]*savedReportFilters[^}]*\}\s*from\s*['"]\.\/saved-report-filters\.js['"]/);
});

test('AI policy links open the agency AI limits tab and identify the local simulation',()=>{
  const ai=html.match(/<section id="ai"[\s\S]*?<\/section>/)?.[0]||'';
  assert.match(ai,/data-admin-tab-target="ai-limits">Configure<\/button>/);
  assert.match(ai,/data-admin-tab-target="ai-limits">Open AI policy settings/);
  assert.match(ai,/no provider connected/i);
  assert.match(ai,/data-ai-role>Adjuster<\/span>/);
  assert.match(ai,/<b>Suggested next actions<\/b>/);
  assert.match(ai,/These are examples, not saved drafts/);
  assert.match(ai,/data-screen="approvals">Open Approval Center/);
  assert.doesNotMatch(ai,/Three drafts are ready for review|Review prepared actions/);
  assert.match(ai,/Simulated · no provider/);
  assert.match(ai,/sample use/);
  assert.match(ai,/Demo balance/);
  assert.match(ai,/no connected provider and no actual charges/);
  assert.match(ai,/data-ai-usage-card/);
  assert.match(ai,/data-ai-usage-metric/);
  assert.match(ai,/data-ai-usage-reserved/);
  assert.match(ai,/data-ai-usage-remaining/);
  assert.match(demo,/async function loadLocalAiUsage\(force=false\)[\s\S]*?localCustomerRequest\('\/v1\/agency\/ai-usage'/);
  assert.match(demo,/route==='ai'&&import\.meta\.env\.DEV&&state\.roleDemo==='Admin'\)void loadLocalAiUsage\(\)/);
  assert.match(demo,/if\(localAiUsage\.actor===localApiDemoActor\(\)&&localAiUsage\.data\)void loadLocalAiUsage\(true\)/);
  assert.match(api,/app\.get\('\/v1\/agency\/ai-usage'/);
  assert.match(api,/providerConnected:false,executionEnabled:false,externalServices:false/);
  assert.ok(demo.includes('AI demo · provider disconnected · $${remaining.toFixed(2)} simulated balance'));
  assert.ok(demo.includes('textContent=`$${remaining.toFixed(2)} simulated`'));
  assert.match(html,/id==='admin'&&source\?\.dataset\?\.adminTabTarget\)document\.dispatchEvent\(new CustomEvent\('ocs:admin-tab'/);
  assert.match(demo,/document\.addEventListener\('ocs:admin-tab',[\s\S]*?chooseTab\(tab\)/);
  assert.match(demo,/const aiRole=document\.querySelector\('\[data-ai-role\]'\);if\(aiRole\)aiRole\.textContent=state\.roleDemo\|\|'Adjuster'/);
});

test('AI settings offer local model, budget, action, and knowledge controls without a provider request',()=>{
  assert.match(demo,/const localAiPolicy=\{actor:'',mode:'',request:0,policy:null,history:\[\],historyCursor:null,historyLoading:false,historyError:'',loading:false,busy:false,error:'',message:''\}/);
  assert.match(demo,/const defaultAiPolicySettings=\(\)=>\(\{provider:'none',model:'demo-balanced',monthlyBudget:100/);
  assert.match(demo,/function renderAiPolicySettings\(details\)/);
  assert.match(demo,/select\.dataset\.aiPolicyField=key/);
  assert.match(demo,/input\.dataset\.aiPolicyGroup=group/);
  assert.match(demo,/state\.aiPolicySettings=values;save\(\);syncAiPolicyDashboard\(\)/);
  assert.match(demo,/function loadLocalAiPolicy\(\)[\s\S]*?localCustomerRequest\('\/v1\/agency\/ai-policy'\)/);
  assert.match(demo,/if\(import\.meta\.env\.DEV&&state\.roleDemo==='Admin'\)[\s\S]*?method:'PATCH'[\s\S]*?if-match/);
  assert.match(demo,/const unchanged=result\.body\.version===current\.version;localAiPolicy\.message=unchanged\?'La configuración ya estaba guardada · no se creó una versión nueva\.'/);
  assert.match(demo,/await loadLocalAiPolicyHistory\(\{request:localAiPolicy\.request\}\)/);
  assert.match(demo,/ejecución externa desactivada/);
  assert.match(demo,/values\.alert75>=values\.alert90/);
  assert.match(demo,/localCustomerRequest\(`\/v1\/agency\/ai-policy\/history\?\$\{query\}`\)/);
  assert.match(demo,/async function restoreLocalAiPolicyHistory[\s\S]*?window\.confirm\([\s\S]*?history\/\$\{selected\.version\}\/restore/);
  assert.match(demo,/history snapshots are immutable|Snapshots inmutables de esta agencia/);
  assert.match(demo,/data-ai-policy-history-more/);
  assert.match(demo,/data-ai-policy-restore/);
  const settings=demo.match(/function renderAiPolicySettings\(details\)[\s\S]*?\nfunction renderRetentionPolicySettings/)?.[0]||'';
  assert.doesNotMatch(settings,/fetch\(|googleapis|openai\.com|anthropic\.com/);
});

test('lazy Assistant history cancels pending renders when the conversation is cleared',()=>{
  const render=demo.match(/function renderAiMessages\(\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(render,/const request=\+\+aiMessagesViewRequest[\s\S]*?if\(!state\.aiMessages\?\.length\)/);
  assert.match(render,/if\(!state\.aiMessages\?\.length\)\{activity\.querySelector\('\.full-demo-ai-history'\)\?\.remove\(\);activity\.querySelector\('\.ai-history-loading'\)\?\.remove\(\);return\}/);
});

test('OCS Assistant persists proposals in human approval and supports independent Admin revision without execution',()=>{
  const assistant=demo.match(/async function createLocalAiApprovalDraft\(message,button\)[\s\S]*?\nfunction openModuleFilterDialog/)?.[0]||'';
  assert.match(assistant,/actionType:'ai_proposal'/);
  assert.match(aiMessagesView,/dataset\.aiClaimPick=message\.id/);
  assert.match(aiMessagesView,/dataset\.aiClaimsLoad=message\.id/);
  assert.match(aiMessagesView,/assistantApprovalContext=ensureLocalApprovalContext\(\)/);
  assert.match(aiMessagesView,/claimLoad\.hidden=Boolean\(claimsLoaded&&!localApprovals\.claimsCursor&&!localApprovals\.claimsPageError\)/);
  assert.match(demo,/localApiHasCapability\('claims\.read'\)/);
  assert.match(assistant,/const selectionKey=`\$\{message\.id\}\|\$\{localApprovalContext\(\)\}`/);
  assert.match(assistant,/claimId:actionScope==='internalTask'\?selectedClaimId:null/);
  assert.match(assistant,/Choose an authorized claim before sending this task for review/);
  assert.match(assistant,/const actionScope=message\.actionScope\|\|'internalTask'/);
  assert.match(assistant,/assistantTaskProposalTitle\(message\.question\)/);
  assert.match(assistant,/else if\(actionScope==='emailDraft'\)payload=\(await import\('\.\/assistant-email-proposal\.js'\)\)\.buildAssistantEmailProposal\(message\.question,state\.uiLanguage\)/);
  assert.match(assistant,/else if\(actionScope==='smsDraft'\)payload=\(await import\('\.\/assistant-sms-proposal\.js'\)\)\.buildAssistantSmsProposal\(message\.question,state\.uiLanguage\)/);
  assert.match(assistant,/else if\(actionScope==='callNote'\)payload=\(await import\('\.\/assistant-call-note-proposal\.js'\)\)\.buildAssistantCallNoteProposal\(message\.question,state\.uiLanguage\)/);
  assert.match(assistant,/buildAssistantDocumentProposal\(\{claimId:selectedClaimId,template:selectedTemplate\}\)/);
  assert.match(demo,/localApiHasCapability\('documents\.templates\.manage'\)/);
  assert.match(assistant,/localApprovals\.focusId=created\.id/);
  assert.match(assistant,/Borrador editable guardado en Aprobaciones · no enviado/);
  assert.match(assistant,/if\(actionScope==='emailDraft'\|\|actionScope==='smsDraft'\|\|actionScope==='callNote'\)/);
  assert.match(assistant,/channel:isSms\?'SMS':isCallNote\?'Internal call note':'Email'/);
  assert.match(assistant,/message\.actionScope==='emailDraft'\|\|message\.actionScope==='smsDraft'\|\|message\.actionScope==='callNote'\)/);
  assert.match(assistant,/actionScope,details:/);
  assert.match(aiMessagesView,/prepareEmailDraft/);
  assert.match(demo,/preview\.recipientLabel/);
  assert.match(assistant,/localCustomerRequest\('\/v1\/approvals'/);
  assert.match(assistant,/localCustomerRequest\('\/v1\/approvals\/'\+created\.id\+'\/submit'/);
  assert.match(assistant,/pendiente de revisión humana/);
  assert.match(assistant,/sin ejecución externa/);
  assert.match(aiMessagesView,/dataset\.aiDocumentClaimPick=message\.id/);
  assert.match(aiMessagesView,/dataset\.aiDocumentTemplatePick=message\.id/);
  assert.match(demo,/previewOnly!==true\|\|preview\.generated!==false\|\|preview\.externalEffects\.length/);
  assert.match(aiMessagesView,/Fixed synthetic template preview/);
  assert.match(demo,/assistantDocumentProposalReady\(message\.id\)/);
  assert.match(demo,/data-ai-document-choices-load/);
  assert.match(demo,/data-ai-document-templates-more/);
  assert.match(demo,/templatesContext!==localApprovalContext\(\)/);
  assert.match(api,/resolveDocumentGenerationPreview/);
  assert.match(api,/documentTemplateVersion/);
  assert.match(api,/Archived templates cannot be proposed for document generation/);
  assert.match(api,/if\(status==='approved'&&isDocumentGenerationApproval\(item\.actionType,item\.preview\)/);
  assert.match(demo,/independentAiReview=item\.status==='pending'&&item\.actionType==='ai_proposal'&&state\.roleDemo==='Admin'&&item\.createdBy!==localApiActorId\(\)/);
  assert.match(api,/approval\.pending_ai_proposal\.revised/);
  assert.match(api,/independentAiReviewer=current\.status==='pending'&&current\.actionType==='ai_proposal'/);
  assert.match(api,/assertAiProposalScope\(db,request\.actor,item\.preview\?\.actionScope\)/);
  assert.match(api,/mergedPreview=Object\.hasOwn\(request\.body,'preview'\)/);
});

test('OCS Assistant refuses disabled policy scopes and uses least-privilege demo capabilities',()=>{
  const prompt=demo.match(/async function runAiPrompt\(button\)[\s\S]*?\nasync function createLocalAiApprovalDraft/)?.[0]||'';
  assert.match(prompt,/canProposeAiScope\(actionScope/);
  assert.match(prompt,/validateAssistantDemoPrompt\(question\)/);
  assert.match(prompt,/classifyAssistantDemoIntent\(checked\.prompt\)/);
  assert.match(prompt,/assistantDemoCopy\(localActiveCapabilitiesStatus===.*?state\.uiLanguage\)/);
  assert.match(prompt,/assistantDemoCopy\('financeBlocked',state\.uiLanguage\)/);
  assert.match(aiMessagesView,/answerAssistantDemoPrompt\(message\.question,message\.actionScope,state\.uiLanguage\)/);
  assert.match(aiMessagesView,/assistantDemoCopy\(message\.actionScope==='emailDraft'\?'prepareEmailDraft':message\.actionScope==='smsDraft'\?'prepareSmsDraft':message\.actionScope==='callNote'\?'prepareCallNote':'review',state\.uiLanguage\)/);
  assert.match(demo,/recipientLabelField\.closest\('\.field'\)\.firstChild\.textContent=sms\?'Contacto SMS ficticio · sin número':callNote\?/);
  assert.match(demo,/internalCommunication&&\(field===recipientEmailField\|\|field===subjectField\|\|field===modelLabelField\)/);
  assert.match(aiMessagesView,/message\.actionScope!=='search'&&message\.actionScope!=='financialChange'/);
  assert.match(prompt,/readDenied/);
  assert.match(prompt,/proposalDenied/);
  assert.match(prompt,/effectiveLocalCapabilities\(\)/);
  assert.match(demo,/if\(!import\.meta\.env\.DEV\)return DEFAULT_ROLE_CAPABILITIES\[localApiRoleKey\(state\.roleDemo\)\]\|\|\[\]/);
  assert.match(html,/Create internal task[\s\S]*?Draft requires review/);
  assert.doesNotMatch(html,/Auto under rules/);
  assert.match(readFileSync(resolve(root,'src/portal-preview-translations-es.js'),'utf8'),/Draft requires review.{0,64}El borrador requiere revisión/);
});

test('Ask OCS rolls back its transcript when local persistence fails and does not report success',()=>{
  const persistence=demo.match(/function persistAiDemoMessage\(message,[\s\S]*?\nasync function runAiPrompt\(/)?.[0]||'';
  assert.match(persistence,/const previousMessages=state\.aiMessages/);
  assert.match(persistence,/if\(!save\(\)\)[\s\S]*?state\.aiMessages=previousMessages/);
  assert.match(persistence,/if\(activityType\)state\.activity=previousActivity/);
  assert.match(persistence,/aiAssistantDemoTools\?\.assistantDemoCopy\('persistenceFailed',state\.uiLanguage\)/);
  assert.match(persistence,/return false/);
  assert.match(demo,/if\(stored\)\{toast\(assistantDemoCopy\('responseSaved',state\.uiLanguage\)\)/);
  assert.match(demo,/aiAssistantPromptBusy=true;/);
  assert.match(demo,/await loadAiAssistantDemoTools\(\)/);
  assert.doesNotMatch(demo,/import \{ (?:canProposeAiScope|answerAssistantDemoPrompt)[^\n]+ai-(?:policy|assistant-demo)\.js/);
  assert.match(demo,/import\('\.\.\/packages\/ocs-domain\/src\/ai-assistant-demo\.js'\)/);
  assert.match(demo,/import\('\.\.\/packages\/ocs-domain\/src\/ai-policy\.js'\)/);
});

test('AI settings save and reset are handled before the generic simulated-action fallback',()=>{
  const settings=demo.match(/function renderAiPolicySettings\(details\)[\s\S]*?\nfunction renderRetentionPolicySettings/)?.[0]||'';
  assert.match(settings,/saveButton\.dataset\.aiPolicySave=''/);
  assert.match(settings,/resetButton\.dataset\.aiPolicyReset=''/);
  assert.doesNotMatch(settings,/saveButton\.addEventListener|resetButton\.addEventListener/);
  assert.match(demo,/function handleSemanticControl\(button, event\)\s*\{[\s\S]*?button\.matches\('\[data-ai-policy-save\]'\)\)\{void saveAiPolicySettings\(button\.closest\('\.ai-policy-settings'\)\);return true\}[\s\S]*?button\.matches\('\[data-ai-policy-reset\]'\)\)\{void resetAiPolicySettings\(button\.closest\('\.ai-policy-settings'\)\);return true\}/);
  assert.match(demo,/if \(button && handleSemanticControl\(button, event\)\) \{ event\.preventDefault\(\); event\.stopImmediatePropagation\(\); \}/);
});

test('import center previews fixed synthetic rows and routes eligible imports through independent local review',()=>{
  assert.match(demo,/function renderImportStudio\(requestedStep\)/);
  assert.match(demo,/Promise\.all\(\[import\('\.\/import-studio-view\.js'\),import\('\.\/import-studio-preview\.js'\)\]\)/);
  assert.match(demo,/retry\.dataset\.importStudioViewRetry=''/);
  assert.match(importStudioView,/export function renderImportStudioView\(requestedStep, context\)/);
  assert.match(demo,/function runSyntheticImportPreview\(\)/);
  assert.match(importStudioView,/const headings=\['Fuente y fecha de corte','Tablas incluidas','Mapeo de campos','Coincidencia de clientes','Resolver conflictos','Vista previa sintética','Confirmar preview local','Checkpoint de sincronización'\]/);
  assert.doesNotMatch(demo,/from '\.\.\/packages\/ocs-domain\/src\/import-(?:preview|fixtures)\.js'/);
  assert.doesNotMatch(demo,/from '\.\/import-lineage-export\.js'/);
  assert.match(demo,/importPreviewTools\.previewSyntheticImport\(/);
  assert.match(demo,/function importSourceRows\(source\)/);
  assert.match(importStudioPreview,/import \{ previewClaimImport \} from '\.\.\/packages\/ocs-domain\/src\/import-preview\.js'/);
  assert.match(importStudioPreview,/import \{ syntheticImportRows \} from '\.\.\/packages\/ocs-domain\/src\/import-fixtures\.js'/);
  assert.match(importStudioPreview,/export function previewSyntheticImport\(/);
  assert.match(importStudioPreview,/from '\.\/import-lineage-export\.js'/);
  assert.match(demo,/importPreviewTools\.appendImportLineagePage\(/);
  assert.match(demo,/importPreviewTools\.downloadImportLineageCsv\(/);
  assert.match(demo,/['"]Google Sheets['"]:\[\['leads','Leads · read only'\],\['claims','Claims · read only'\]\]/);
  const importHandlers=demo.match(/function handleSemanticControl\(button, event\)[\s\S]*?\nfunction installFullNavigationHandlers/)?.[0]||'';
  assert.match(importHandlers,/button\.dataset\.importSource/);
  assert.match(importHandlers,/button\.dataset\.importSaveMapping/);
  assert.match(importHandlers,/button\.dataset\.importRunPreview/);
  assert.match(importHandlers,/button\.dataset\.importBatchAction/);
  assert.match(importHandlers,/button\.dataset\.importCheckpointRefresh/);
  assert.match(importHandlers,/button\.dataset\.importCheckpointAction/);
  assert.match(importHandlers,/button\.dataset\.importCustomFieldsRetry/);
  assert.match(demo,/const payload=\{source:workspace\.source,mapping:workspace\.mapping,customFieldMapping:workspace\.customFieldMapping,customerMatches,createNewClientIds,sourceRecordIds,[\s\S]*?rows\?\{rows\}:\{\}\)/);
  assert.match(demo,/sendImportChunkProposal\(\{workspace,fileFingerprint:csv\.fingerprint,chunkIndex[\s\S]*?persistWorkspace:next=>\{state\.importWorkspace=next;save\(\)\},send:\(\{method,headers\}\)=>localCustomerRequest\('\/v1\/import-center\/batches'/,'the CSV idempotency key is persisted before the local POST');
  assert.match(demo,/if\(pendingCsvAttempt&&error\.status===409\)[\s\S]*?El cursor no avanzó y se conserva la misma clave/,'a conflict keeps the current batch and request key for safe recovery');
  assert.match(importStudioPreview,/function projectCsvRows/);
  assert.match(demo,/projectCsvRows\(workspace\.mapping,workspace\.customFieldMapping,chunkIndex\)/);
  assert.match(demo,/const decisions=importWorkspace\(\)\.customerMatches[\s\S]*?createNewClientIds=sourceRecordIds\.filter\(recordId=>decisions\[recordId\]==='__new__'\)[\s\S]*?customerMatches,createNewClientIds,sourceRecordIds/);
  assert.match(importStudioView,/Vincular a \$\{matchedClient\.displayName\}/);
  assert.match(demo,/localCustomerRequest\(`\/v1\/import-center\/records\?/);
  assert.match(demo,/query\.set\('source',localImportRecords\.source\)/);
  assert.match(demo,/query\.set\('q',localImportRecords\.q\.trim\(\)\)/);
  assert.match(demo,/new URLSearchParams\(\{limit:'50',sort:localImportRecords\.sort\}\)/);
  assert.match(demo,/function refreshLocalImportSyncCheckpoints\(\)/);
  assert.match(demo,/function actOnLocalImportSyncCheckpoint\(button\)/);
  assert.match(demo,/action==='restart'/);
  assert.match(importStudioView,/Reiniciar checkpoint/);
  assert.match(importStudioView,/Vigencia del próximo cursor ficticio/);
  assert.match(demo,/localCustomerRequest\('\/v1\/import-center\/sync-checkpoints'/);
  assert.match(demo,/\/page-review/);
  assert.match(demo,/\/page-reviews\?/);
  assert.match(demo,/encodeURIComponent\(localImportSyncHistory\.source\)/);
  assert.match(demo,/data\?\.items|response\.body\.items/);
  assert.match(importStudioView,/data-import-review-history-source/);
  assert.match(importStudioView,/data-import-review-history-status/);
  assert.match(importStudioView,/Cargar más revisiones/);
  assert.match(importStudioView,/no se importó ningún claim/);
  assert.match(demo,/importReviewHistoryMore/);
  assert.match(demo,/action==='classify'/);
  assert.match(demo,/action==='resolve'/);
  assert.match(importStudioView,/Clasificar página sintética/);
  assert.match(importStudioView,/Consumir página revisada/);
  assert.match(importStudioView,/field\.key\.replaceAll\('_',' '\)/);
  assert.match(importStudioView,/field\.requiresReview&&!review\.decisions\[field\.key\]/);
  assert.match(importStudioView,/No se muestran valores de origen ni OCS/);
  assert.match(importStudioView,/item\.status==='ready'&&!item\.pageReview\)\{addAction\('Simular fallo de página'/);
  assert.match(importStudioView,/Google Sheets no se consultan ni modifican/);
  assert.match(importStudioView,/data-import-records-source/);
  assert.match(importStudioView,/data-import-records-query/);
  assert.match(importStudioView,/data-import-records-sort/);
  assert.match(importHandlers,/button\.dataset\.importRecordsApply/);
  assert.match(importHandlers,/button\.dataset\.importRecordsClear/);
  assert.match(demo,/localImportRecords\.sequence===sequence&&context===localImportRecords\.context/);
  assert.match(importStudioView,/No hay filas aplicadas que coincidan con estos filtros/);
  assert.match(importStudioView,/Abrir claim vinculado/);
  assert.doesNotMatch(importHandlers,/fetch\(|googleapis|claimwizard\.com|airtable\.com/);
  assert.match(importStudioView,/workspace\.customFieldMapping\[target\.dataset\.importCustomEntity\]\[target\.dataset\.importCustomMapping\]/);
  assert.match(demo,/previewSyntheticImport\(\{source:workspace\.source\|\|'ClaimWizard',mapping:workspace\.mapping,customFieldDefinitions:definitions,customFieldMapping:workspace\.customFieldMapping,chunkIndex:workspace\.csvChunkIndex\|\|0\}/);
  assert.match(importStudioView,/cell\.setAttribute\('aria-label',`\$\{headers\[index\]\}: \$\{value\|\|'—'\}`\)/);
  assert.match(demoCss,/\.import-workbench thead\{display:none\}/);
  assert.match(demo,/localCustomerRequest\('\/v1\/agency\/custom-fields\?entityType=client'\)/);
  assert.match(demo,/localCustomerRequest\('\/v1\/agency\/custom-fields\?entityType=claim'\)/);
  for(const field of ['propertyCity','propertyRegion','propertyPostalCode'])assert.ok(importStudioView.includes(`['${field}',`));
  assert.match(importStudioView,/const values=\[item\.sourceRecordId,item\.sourceVersion\|\|'No provista',item\.claim\.claimNumber,item\.client\.displayName,property/);
  assert.match(demo,/staffAuthSession\.snapshot\.mode==='pending'[\s\S]*?queueMicrotask\(async\(\)=>\{[\s\S]*?await initialization/);
  assert.match(demo,/function bootStaffAuthSession\(\)[\s\S]*?staffAuthInitializationPromise=\(async\(\)=>/);
  assert.match(importStudioView,/No se crea ningún claim/);
});

test('Import Center dynamically loaded preview keeps all seed records fictitious and maps only approved claim fields',()=>{
  const rows=loadImportSourceRows('Airtable');
  assert.equal(rows.length,4);
  assert.ok(rows.every(row=>row.record_id.startsWith('AT-DEMO-')));
  assert.ok(rows.every(row=>row.customer_name.includes('demo')));
  const preview=previewSyntheticImport({source:'Airtable',mapping:{sourceRecordId:'record_id',claimNumber:'claim_number',customerName:'customer_name',lossDate:'loss_date',lossType:'loss_type',propertyAddress:'property_address',propertyCity:'property_city',propertyRegion:'state',propertyPostalCode:'postal_code'}});
  assert.equal(preview.rows.length,4);
  assert.equal(preview.counts.existing_match,1);
  assert.equal(preview.counts.conflict,2);
  assert.equal(preview.counts.new_candidate,1);
  assert.equal('email' in preview.rows[0].client,false);
  assert.equal('bankAccount' in preview.rows[0].client,false);
});

test('Import Center refreshes batches and lineage after a stale-version conflict',()=>{
  const handler=demo.match(/async function actOnLocalImportBatch\(button\)[\s\S]*?\nasync function previewLocalImportReversal/)?.[0]||'';
  assert.match(handler,/if\(error\.status===412\)/);
  assert.match(handler,/propuesta cambió mientras estaba abierta/);
  assert.match(handler,/localImportRecords\.sequence=\(localImportRecords\.sequence\|\|0\)\+1/);
  assert.match(handler,/Promise\.all\(\[refreshLocalImportBatches\(\),refreshLocalImportRecords\(true\)\]\)/);
});

test('agency settings tabs expose real local views, module destinations, and keyboard selection',()=>{
  const admin=html.match(/<section id="admin"[\s\S]*?<\/section>/)?.[0]||'';
  const keys=['roles','users','custom-fields','claim-processes','required-documents','automation-rules','portal-visibility','offline-packages','branding','ai-limits','retention'];
  for(const key of keys)assert.match(admin,new RegExp(`data-admin-tab="${key}"`));
  assert.match(admin,/role="tablist" aria-label="Agency settings"/);
  assert.match(admin,/id="adminSettingsPanel" role="tabpanel"/);
  assert.match(admin,/id="adminSettingsDetails" role="tabpanel"/);
  assert.match(demo,/function renderAdminSettingsTab\(tab\)[\s\S]*?import\('\.\/admin-settings-view\.js'\)/);
  assert.match(admin,/<span class="pill" role="status" aria-live="polite">Demo settings save as you change them<\/span>/);
  assert.doesNotMatch(demo,/screenId === 'admin' && \/save configuration\/i\.test\(label\)/);
  assert.match(adminSettingsView,/action\.addEventListener\('click', \(\) => openAgencyAccessAdmin\?\.\(\)\)/);
  assert.match(adminSettingsView,/action\.textContent = state\.uiLanguage === 'en' \? 'Open memberships & invitations'/);
  assert.match(adminSettingsView,/action\.dataset\.fullDemoAction = 'new-agency'/);
  assert.match(demo,/const editTitle = config\.title\.replace\(\/\^\(Crear\|Programar\|Guardar\|Editar\)\\s\+\/i, ''\)/);
  assert.match(demo,/record \? `Editar \$\{editTitle\}` : config\.title/);
  assert.match(demo,/action === 'new-agency' \? `\$\{record \? 'Editar agencia y branding' : 'Crear agencia de demo'\}`/);
  for(const [key,route] of [['custom-fields','customdata'],['claim-processes','workflows'],['required-documents','documents'],['automation-rules','automations'],['portal-visibility','portal'],['offline-packages','offline'],['ai-limits','ai']])
    assert.match(adminSettingsView,new RegExp(`'${key}': \\{ route: '${route}'`));
  assert.match(adminSettingsView,/key === 'retention'[\s\S]*?renderRetentionPolicySettings\(details\); return true/);
  assert.match(demo,/if \(screenId === 'admin' && tab\.closest\('\.subnav'\)\) \{\s*renderAdminSettingsTab\(tab\); return true;/);
  assert.match(demo,/item\.setAttribute\('aria-selected', String\(item === tab\)\); item\.setAttribute\('tabindex', item === tab \? '0' : '-1'\)/);
  assert.match(demo,/adminTab && \['ArrowLeft', 'ArrowRight', 'Home', 'End'\]/);
});

test('local demo invitation drafts reject real recipient domains in the UI and API',()=>{
  assert.match(demo,/import \{ isReservedSyntheticInvitationEmail \} from '\.\.\/packages\/ocs-domain\/src\/agency-invitation-drafts\.js'/);
  const save=demo.slice(demo.indexOf('async function saveAgencyInvitationDraft'),demo.indexOf('\nasync function cancelAgencyInvitationDraft'));
  assert.match(save,/if\(!isReservedSyntheticInvitationEmail\(email\)\)/);
  assert.match(save,/const invitationText=value=>translatePortalPreviewText\(value,state\.uiLanguage\)/);
  assert.match(save,/invitationText\('Usa un correo sintético reservado, por ejemplo user@example\.invalid\.'\)/);
  const api=readFileSync(resolve(root,'server/app.js'),'utf8');
  const handlers=api.slice(api.indexOf("app.post('/v1/agency/invitation-drafts'"),api.indexOf("app.delete('/v1/agency/invitation-drafts/:draftId'"));
  assert.equal((handlers.match(/runtime==='local-development'&&!isReservedSyntheticInvitationEmail\(normalized\.email\)/g)||[]).length,2,'both create and edit are restricted in the local development runtime');
  assert.match(handlers,/Local demo invitation addresses must use reserved synthetic domains\./);
});

test('agency invitation draft form, statuses, confirmations, and dates use the active language',()=>{
  const render=demo.slice(demo.indexOf("const invitationSection=document.createElement('section')"),demo.indexOf('panel.append(invitationSection)'));
  for(const copy of ['Invitaciones de equipo · borradores','Correo del integrante','Rol de agencia','Vence el','Salir de edición','No hay borradores de invitación para esta agencia.','Cancelar borrador'])
    assert.ok(render.includes(`invitationText('${copy}')`),`invitation UI translates ${copy}`);
  assert.match(render,/invitationText\(localApiAccessBusy\?'Guardando…':values\?'Guardar cambios':'Crear borrador'\)/);
  assert.match(render,/invitationText\(draft\.status==='draft'\?'Borrador activo':draft\.status==='expired'\?'Vencido':'Cancelada'\)/);
  assert.match(render,/toLocaleString\(dateLocale\)/,'invitation expiry dates follow the selected locale');
  const save=demo.slice(demo.indexOf('async function saveAgencyInvitationDraft'),demo.indexOf('\nasync function cancelAgencyInvitationDraft'));
  assert.match(save,/invitationText\('Revisa correo, rol y vencimiento\.'\)/);
  assert.match(save,/invitationText\('El vencimiento debe estar entre 1 minuto y 30 días desde ahora\.'\)/);
  assert.match(save,/invitationText\('No se guardó el borrador:'\)/);
  assert.match(save,/invitationText\(localApiErrorMessage\(response\.status\)\)/);
  const cancel=demo.slice(demo.indexOf('async function cancelAgencyInvitationDraft'),demo.indexOf('\nasync function loadLocalAccessPolicies'));
  assert.match(cancel,/state\.uiLanguage==='en'\?`Cancel the draft for \$\{current\.email\}\? No email has been sent\.`/);
  assert.match(cancel,/invitationText\('Cancelando y reteniendo el borrador para auditoría…'\)/);
  assert.match(cancel,/invitationText\('Borrador cancelado y retenido para auditoría; no se envió correo\.'\)/);
  assert.match(cancel,/invitationText\(localApiErrorMessage\(response\.status\)\)/);
  const load=demo.slice(demo.indexOf('async function loadLocalAgencyInvitationDrafts'),demo.indexOf('\nasync function saveAgencyInvitationDraft'));
  assert.match(load,/invitationText\(localApiErrorMessage\(response\.status\)\)/);
});

test('agency onboarding and demo settings preserve dedicated tenancy while labeling hosting as unprovisioned',()=>{
  assert.match(html, /id="agencyMode"><option value="ocs_managed_dedicated">Gestionado por OCS · entorno dedicado por agencia<\/option><option value="agency_managed_dedicated">Infraestructura propia · entorno dedicado por agencia<\/option>/);
  assert.match(html, /Ambas opciones conservan el entorno dedicado por agencia\. La demo no aprovisiona infraestructura ni crea cuentas reales\./);
  assert.doesNotMatch(html, /SaaS hospedado por OCS|Full Suite · infraestructura propia/);
  assert.match(demo, /normalizeDemoAgencyHostingMode\(document\.getElementById\('agencyMode'\)\?\.value\)/);
  assert.match(demo, /mode: DEFAULT_DEMO_AGENCY_HOSTING_MODE/);
  assert.match(demo, /DEMO_AGENCY_HOSTING_MODES\.map\(\(\{ value, label \}\) => \[value, label\]\)/);
  assert.match(agencyHostingMode, /function normalizeDemoAgencyHostingMode\(value\)/);
});

test('staff production startup verifies same-origin OIDC before revealing the application',()=>{
  assert.match(demo,/let staffAuthSession = \{ snapshot: \{ mode: 'pending'/);
  assert.match(demo,/function setStaffAuthGateInert\(inert\)\{\s*for\(const child of document\.body\.children\)/);
  assert.match(demo,/function renderStaffAuthGate\(\)\{\s*const auth=staffAuthSession\.snapshot;\s*if\(auth\.mode==='demo'\)/);
  assert.match(demo,/import\('\.\/staff-auth-gate-view\.js'\)/);
  assert.match(demo,/ocs-staff-auth-mark'[\s\S]*?ocs-staff-auth-title'[\s\S]*?ocs-staff-auth-description'[\s\S]*?body\.dataset\.authBody=''/);
  assert.match(demo,/status\.setAttribute\('role','status'\)/);
  assert.match(demo,/function staffAuthGateContext\(\)\{return \{/);
  assert.match(staffAuthGateView,/function renderStaffAuthGateView\(context\)/);
  assert.doesNotMatch(staffAuthGateView,/createElement\('style'\)|style\.textContent/);
  assert.match(demoCss,/\.ocs-first-agency-form\{display:grid;gap:10px;margin-top:14px\}/);
  assert.match(staffAuthGateView,/auth\.mode==='login-required'/);
  assert.match(demo,/function bootStaffAuthSession\(\)\{[\s\S]*?renderStaffAuthGate\(\);[\s\S]*?if\(import\.meta\.env\.DEV\)\{[\s\S]*?staff-auth-demo-headers\.js[\s\S]*?createStaffAuthSession\(\{isDev:true,allowDemoFallback:true,demoActorHeaders:staffDemoActorHeaders\}\)[\s\S]*?createStaffAuthSession\(\{isDev:false,allowDemoFallback:false\}\)/);
  assert.match(demo,/await bootStaffAuthSession\(\);\s*\}/);
  assert.doesNotMatch(demo,/async function staffClaimsClientForSession\(\)\{\s*if\(!import\.meta\.env\.DEV/);
  assert.match(staffAuthGateView,/if\(!import\.meta\.env\.DEV\)\{\s*title\.textContent='Agencia pendiente de provisionamiento'/);
  assert.match(staffAuthGateView,/Los registros demo y las acciones de agencia quedan bloqueados mientras no se pueda verificar la sesión/);
});

test('deferred staff gate exposes every view dependency through live module-scope accessors',()=>{
  const contextSource=demo.match(/function staffAuthGateContext\(\)\{return \{([\s\S]*?)\}\}\nlet staffAuthGateView/)?.[1]||'';
  const exposed=[...contextSource.matchAll(/(?:get|set)\s+([\w$]+)\s*\(/g)].map(match=>match[1]);
  const used=[...new Set([...`${staffAuthGateView.replace(/^import .*$/gm,'')}\n${staffClaimCreateView.replace(/^import .*$/gm,'')}`.matchAll(/context\.([\w$]+)/g)].map(match=>match[1]))];
  assert.ok(contextSource,'staff view accessor context is present');
  assert.ok(used.every(name=>exposed.includes(name)),'each directly consumed view context is exposed by a live accessor');
  assert.match(demo,/function getStaffClaimCreateViewContext\(\)\{return \{staffClaimRelatedPreparation,staffClaimClientIntake,staffClaimCreateReview,captureStaffClaimCreateValues,createStaffClaimCreateClient,createStaffClaimCreateRelationship,loadMoreStaffClaimCreate,loadStaffClaimCreateAssignees,loadStaffClaimCreateClient,loadStaffClaimCreateMortgages,localApiHasCapability,prepareStaffClaimCreatePolicySample,renderStaffAuthGate,renderStaffClaimCreateMortgageSection,resetStaffClaimCreate,restoreClaimCreateRelationshipForm,save,saveStaffClaimCreation,saveStaffWelcomeTemplate,searchStaffClaimClients,staffCanAssign,staffClaimCreate,staffClientsCanWrite,uiLanguage:state\.uiLanguage,uploadStaffClaimCreatePolicyDocument,policyUploadWriter:getStaffPolicyUploadWriter\('create'\),welcomeOwner:currentStaffWelcomeTemplateOwner\(\),refreshStaffWelcomeTemplate\}\}/);
  assert.match(staffClaimCreateView,/context\.staffClaimCreateView/);
  assert.match(demo,/setStaffAuthGateInert\(true\)/);
  assert.match(demo,/staffAuthGateViewError='No se pudo cargar el espacio autenticado/);
  assert.match(demo,/data-staff-auth-gate-retry/);
});

test('late agency-scoped clients cannot survive a workspace reset or agency switch',()=>{
  assert.match(demo,/function captureStaffClaimsWorkspaceOwner\(\)\{[\s\S]*?if\(staffAuthSession!==session\)return false[\s\S]*?session\.isCurrentIdentitySnapshot\(snapshot\)===true[\s\S]*?session\.sharesCurrentIdentitySnapshot\(snapshot,liveSnapshot\)===true[\s\S]*?liveSnapshot\.selectedAgency===selectedAgency[\s\S]*?selectedAgency\.membershipId===membershipId[\s\S]*?selectedAgency\.role===role/);
  assert.match(demo,/async function staffClaimsWorkspaceClientForSession\(current=\(\)=>true\)\{[\s\S]*?const owner=captureStaffClaimsWorkspaceOwner\(\)[\s\S]*?const pending=staffClaimsClientPromise;const client=await pending;\s*if\(pending!==staffClaimsClientPromise\|\|!owner\.current\(\)\|\|!current\(\)\)[\s\S]*?return Object\.freeze\(\{client,pending,owner\}\)/);
  assert.match(demo,/async function staffClaimsClientBindingForSession\(onBound\)\{[\s\S]*?const snapshot=context\.staffAuthSession\.snapshot[\s\S]*?bindStaffClaimCommandClient\(context,workspace\.client\)[\s\S]*?if\(typeof onBound==='function'&&onBound\(binding\)===false\)return null[\s\S]*?staffClaimsClient=client;return binding/);
  assert.match(demo,/async function staffClaimsClientForSession\(\)\{\s*return \(await staffClaimsClientBindingForSession\(\)\)\.client;\s*\}/);
  assert.match(demo,/const workspace=await staffClaimsWorkspaceClientForSession\(current\),client=workspace\.client/);
  assert.match(staffAuthGateView,/async function openStaffClientDirectory\(context\)[\s\S]*?await import\('\.\/staff-client-related-source\.js'\)[\s\S]*?context\.staffClaimsClientBindingForSession\(candidate=>\{[\s\S]*?candidate\.snapshot!==session\.snapshot\)return false[\s\S]*?createStaffClientDirectory\(\{client,role:mountedAuth\.selectedAgency\.role/);
  assert.match(demo,/function clearStaffClaimsWorkspace\(\{preservePersonalViews=false\}=\{\}\)\{[\s\S]*?staffClaimsClientPromise=null;[\s\S]*?staffClaimsClient=null;/);
});

test('authenticated Custom fields are agency-Admin-only and use versioned API operations',()=>{
  assert.match(staffAuthGateView,/const \{createStaffCustomFieldsAdmin\}=await import\('\.\/staff-custom-fields-admin\.js'\)/);
  assert.match(staffAuthGateView,/if\(auth\.selectedAgency\.role==='agency_admin'\)button\('Campos personalizados'/);
  assert.match(staffAuthGateView,/else if\(context\.staffClaimsView==='custom-fields'\)[\s\S]*?context\.staffCustomFieldsAdmin\.mount\(mount\)/);
  assert.match(staffCustomFields,/client\.listCustomFields\(entityType, \{ status, q: query, cursor, limit: 50 \}\)/);
  assert.match(staffCustomFields,/client\.getCustomField\(summary\.id, summary\.entityType, summary\.status\)/);
  assert.match(staffCustomFields,/async function openEdit\(summary\)/);
  assert.match(staffCustomFields,/createDefinitionWriter/);
  assert.match(staffCustomFields,/writer\.submit\(payload,editing,editing\?\.entityType\?\?payload\.entityType\)/);
  assert.match(staffCustomFields,/saveField\(\{status:next\},field\)/);
  assert.match(staffCustomFields,/writer\.recover\(mode\)/);
  assert.match(staffCustomFields,/¿Quieres \$\{action\} “\$\{field\.label\}”\?/);
  assert.match(staffCustomFields,/Todo rol que edita el campo también debe tener permiso de lectura/);
  assert.match(staffCustomFields,/Restringido bloquea la lectura y edición para todos los roles excepto Admin/);
  assert.match(staffCustomFields,/alcances guardados \(sin efecto\)/);
  assert.match(staffCustomFields,/Sensible|Restringido/);
  assert.doesNotMatch(staffCustomFields,/localApiDemoActor|x-ocs-demo-actor|googleapis|gmail\.com|claimwizard\.com|airtable\.com/);
});

test('synthetic email intake mounts only after entering its dashboard or communication screen',()=>{
  assert.doesNotMatch(demo,/import\s*\{\s*mountEmailIntakeDrafts\s*\}\s*from\s*['"]\.\/email-intake-drafts\.js['"]/);
  assert.match(demo,/localEmailIntakeDraftsLoad = import\('\.\/email-intake-drafts\.js'\)/);
  assert.match(demo,/\['dashboard','email','phone'\]\.includes\(route\)\)void ensureLocalEmailIntakeDrafts\(\)/);
  assert.match(demo,/ensureLocalEmailIntakeDrafts\(\)\.then\(drafts=>drafts\?\.renderDashboard\(\)\)/);
});

test('shared demo layout styles ship as CSS and restore visible headings and modules in expanded desktop navigation',()=>{
  assert.match(demo,/import '\.\/full-demo\.css'/);
  assert.doesNotMatch(demo,/function installStyles\(\)/);
  for(const selector of ['.railnav','.nav-popover.show','.mobile-nav-group','.mobile-nav-items','#dashboard']){
    assert.ok(demoCss.includes(selector),`shared stylesheet retains ${selector}`);
  }
  assert.match(demoCss,/body\.sidebar-expanded \.railnav \.navgrouphead\{display:block!important/);
  assert.match(demoCss,/body\.sidebar-expanded \.railnav \.navgroup\.open>\.railbtn:not\(\.area-trigger\)\{display:flex!important/);
  assert.match(demoCss,/body\.sidebar-expanded \.railnav \.navgroup:not\(\.open\)>\.railbtn:not\(\.area-trigger\)\{display:none!important/);
});

test('retention Admin tab lists every class and supports local draft CRUD preview without deletion',()=>{
  assert.doesNotMatch(demo,/import \{[^}]*RETENTION_DATA_CLASSES[^}]*\} from '\.\.\/packages\/ocs-domain\/src\/retention-policy\.js'/);
  assert.match(demo,/import\('\.\.\/packages\/ocs-domain\/src\/retention-policy\.js'\)/);
  assert.match(demo,/const \{RETENTION_DATA_CLASSES,RETENTION_AGENCY_HOLDABLE_CLASSES,RETENTION_POLICY_DRAFTABLE_CLASSES,RETENTION_PREVIEW_UNSUPPORTED_CLASSES,RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS,retentionPreviewReasonMessage,retentionPreviewStatusMessage,retentionHoldEnforcementMessage\}=retentionPolicyUiModule/);
  assert.match(demo,/retentionPreviewStatusMessage\(result,\{apiMode\}\)/);
  assert.match(demo,/retentionPreviewReasonMessage\(RETENTION_PREVIEW_UNSUPPORTED_CLASS_REASONS\[dataClass\]\)/);
  assert.match(demo,/function renderRetentionPolicySettings\(details\)[\s\S]*?for\(const dataClass of RETENTION_AGENCY_HOLDABLE_CLASSES\)/);
  assert.match(demo,/for\(const dataClass of RETENTION_DATA_CLASSES\)/);
  assert.match(demo,/function createLocalRetentionPolicyDraft\(dataClass\)[\s\S]*?retentionPolicyDrafts/);
  assert.match(demo,/function saveLocalRetentionPolicyDraft\(form\)[\s\S]*?retentionDays:rawDays\?Number\(rawDays\):null,legalBasis:legalBasis\|\|null/);
  assert.match(demo,/function previewLocalRetentionPolicy\(button\)[\s\S]*?deletionEnabled:false/);
  assert.ok(demo.includes('async function approveLocalRetentionPolicy(button)'));
  assert.ok(demo.includes('/approval`'));
  assert.match(demo,/data-retention-reviewer-toggle/);
  assert.match(demo,/data-retention-approve/);
  assert.match(demo,/La aprobación independiente queda ligada a la versión exacta del borrador/);
  assert.match(demo,/no activa una política ni autoriza o ejecuta borrados/);
  assert.match(demo,/\/v1\/agency\/retention-policy-drafts\/\$\{encodeURIComponent\(draftId\)\}\/preview/);
  assert.match(demo,/Nada se envía a servicios externos/);
  assert.match(demo,/Solo Admin puede consultar y editar borradores de retención/);
  assert.match(demo,/data-retention-draft-form/);
  assert.match(demo,/button\.matches\('\[data-retention-create\]'\)[\s\S]*?createLocalRetentionPolicyDraft/);
  assert.match(demo,/data-retention-preview/);
  assert.match(demoCss,/retention-policy-grid\{display:grid/);
});

test('custom-field backfill is available from Admin settings with a distinct synthetic reviewer',()=>{
  assert.match(demo,/className='local-admin-backfills/);
  assert.match(demo,/admin-reviewer-demo/);
  for(const route of ['/v1/agency/custom-field-backfills','/submit','/decision','/cancel'])assert.ok(demo.includes(route),`missing backfill UI route ${route}`);
  assert.match(demo,/localCustomerRequest\(`\/v1\/agency\/custom-fields\/\$\{field\.id\}\/backfills`/);
  assert.match(demo,/window\.confirm\(message\)/);
  assert.match(demo,/data-admin-backfill-form/);
  assert.match(demo,/data-admin-backfill-action/);
  assert.match(demo,/no se modifica ningún servicio externo/i);
});

test('admin illustrative permission matrix cannot claim server enforcement or expose dead role filters',()=>{
  const admin=html.match(/<section id="admin"[\s\S]*?<\/section>/)?.[0]||'';
  const matrix=admin.match(/<div id="adminRoleMatrix">[\s\S]*?<div id="adminSettingsDetails"/)?.[0]||'';
  assert.match(admin,/<span class="pill" role="status" aria-live="polite">Demo settings save as you change them<\/span>/);
  assert.doesNotMatch(admin,/<button[^>]*>Save configuration<\/button>/);
  assert.match(matrix,/Illustrative role proposal · demo only\. Status labels below are examples and do not grant or enforce access\. Create a local demo role to explore role records\./);
  assert.match(matrix,/<span class="pill" aria-label="Vista ilustrativa de rol">Role: Assistant · example<\/span>/);
  assert.match(matrix,/<span class="pill" aria-label="Alcance ilustrativo">Scope: Assigned claims · example<\/span>/);
  assert.match(matrix,/class="role-status on">Example<\/span>/);
  assert.doesNotMatch(matrix,/class="toggle/);
  assert.doesNotMatch(matrix,/<button[^>]*>Role: Assistant|<button[^>]*>Scope: Assigned claims/);
  assert.doesNotMatch(matrix,/checked server-side across the interface, API, search and file access/i);
  assert.match(matrix,/<button class="btn sm">＋ Create role<\/button>/);
  assert.match(demo,/['"]new-role['"]:\s*\{ title: 'Crear rol de demo'/);
  assert.match(demo,/toggle\.setAttribute\('aria-label', `\$\{capability\} · \$\{action\} · visual demo preference`\)/);
  assert.match(demo,/toggle\.setAttribute\('aria-description', 'Changes a local display preference only; it does not grant or enforce access\.'\)/);
  assert.match(adminSettingsView,/Idioma inicial según el dispositivo; ES\/EN se cambia desde la barra superior, con traducciones globales aún pendientes/);
  assert.match(adminSettingsView,/Tema: \$\{state\.uiTheme \|\| 'system'\} · sigue el sistema salvo cambio manual/);
});

test('Users & invitations shortcut reaches the existing API-backed members and invitation draft controls',()=>{
  const open=demo.match(/async function openAgencyAccessAdmin\(\)\{[\s\S]*?\n\}/)?.[0]||'';
  const list=demo.match(/async function loadLocalAgencyInvitationDrafts\([\s\S]*?\n\}/)?.[0]||'';
  const save=demo.match(/async function saveAgencyInvitationDraft\([\s\S]*?\n\}/)?.[0]||'';
  const cancel=demo.match(/async function cancelAgencyInvitationDraft\([\s\S]*?\n\}/)?.[0]||'';
  assert.match(open,/await loadLocalAccessPolicies\(\)/);
  assert.match(open,/panel\.scrollIntoView\(\{behavior:'smooth',block:'start'\}\)/);
  assert.match(list,/\/v1\/agency\/invitation-drafts\?limit=100/);
  assert.match(save,/method:editing\?'PATCH':'POST'/);
  assert.match(cancel,/method:'DELETE'/);
  assert.match(cancel,/body:JSON\.stringify\(\{confirmed:true\}\)/);
  assert.match(cancel,/No se ha enviado ningún correo/);
});

test('demo user CRUD requires synthetic email identities and preserves an active Admin',()=>{
  assert.match(demo,/if\(config\.kind==='user'\)\s*\{\s*if\(!\/\^\[\^\\s@\]\+@example\\\.invalid\$\/i\.test\(values\.email\|\|''\)\)/);
  assert.match(demo,/const duplicateEmail=state\.users\.find\(user=>user\.id!==existing\?\.id&&String\(user\.email\|\|''\)\.toLowerCase\(\)===values\.email\.toLowerCase\(\)\)/);
  assert.match(demo,/activeAdmins\.length===1&&\(values\.role!=='Admin'\|\|values\.status!=='Activo'\)/);
  assert.match(demo,/function doDeleteConfirmed\(kind, id\)[\s\S]*?No se puede eliminar el último Admin activo de la agencia demo/);
});

test('offline conflict review resolves only synthetic demo entries and never syncs or uploads',()=>{
  assert.match(html,/data-offline-review>Review changes<\/button>/);
  assert.match(demo,/function openOfflineDemoReview\(\)[\s\S]*?no sincroniza ni sube archivos/);
  assert.match(demo,/Conservar cambio del dispositivo · demo/);
  assert.match(demo,/data-offline-conflict-choice/);
  assert.match(demo,/saveButton\.addEventListener\('click',event=>\{event\.preventDefault\(\);event\.stopImmediatePropagation\(\);saveOfflineDemoReview\(saveButton\)\}\)/);
  assert.match(demo,/reviewedAt:now\(\)\};save\(\)/);
  assert.match(demo,/function renderOfflineDemoReviewProjection\(\)[\s\S]*?Conflicts needing review/);
  assert.match(demo,/renderOfflineDemoReviewProjection\(\);/);
  const review=demo.match(/function saveOfflineDemoReview\(button\)\{([\s\S]*?)\n\}/)?.[1]||'';
  assert.doesNotMatch(review,/fetch\(|localCustomerRequest\(/);
});

test('offline policy save persists the local preference before reporting success',()=>{
  assert.match(html,/id="offline"[\s\S]*?Save offline policy/);
  const branches=[...demo.matchAll(/if \(screenId === 'offline' && button\.hasAttribute\('data-offline-policy-save'\)\) \{([\s\S]*?)return true;\s*\}/g)].map(([,body])=>body);
  assert.equal(branches.length,1,'one handler owns this control so a toast-only branch cannot shadow persistence');
  assert.match(branches[0],/offlinePolicyDemoView\?\.save\(\)/);
  const save=offlinePolicyView.match(/function save\(\)\s*\{([\s\S]*?)\n  \}/)?.[1]||'';
  assert.match(save,/preferences: normalized, savedAt: now\(\), status:/);
  assert.match(save,/if \(!persist\(\)\) \{\s*setPolicy\(previous\)/);
  assert.match(save,/render\(screen\);\s*toast\(next\.status\)/);
  assert.match(demo,/function renderOfflineDemoPolicy\(\)[\s\S]*?import\('\.\/offline-policy-demo-view\.js'\)/);
  assert.match(offlinePolicyView,/updateOfflineDemoPolicyPreference\(preferences, input\.dataset\.offlinePolicyKey, input\.checked\)/);
  assert.match(offlinePolicyView,/No se cifra, copia, descarga ni sincroniza información/);
  assert.doesNotMatch(save,/fetch\(|localCustomerRequest\(/);
});

test('client and claim custom fields use role-filtered API snapshots and versioned local saves',()=>{
  assert.match(demo,/function renderAdminCustomFields\(details\)/);
  assert.match(demo,/new URLSearchParams\(\{entityType,status,limit:'50'\}\)/);
  assert.match(demo,/localCustomerRequest\(`\/v1\/agency\/custom-fields\?\$\{query\}`/);
  assert.match(demo,/Buscar campos personalizados/);
  assert.match(demo,/more\.textContent=localAdminCustomFields\.moreBusy\?'Cargando…':'Cargar más campos'/);
  assert.match(demo,/nextCursor\|\|null/);
  assert.match(demo,/search!==localAdminCustomFields\.query\.trim\(\)/);
  assert.match(demo,/method:editing\?'PATCH':'POST'/);
  assert.match(demo,/const status=button\.dataset\.adminCustomFieldAction==='archive'\?'archived':'active'/);
  assert.match(demo,/localCustomerRequest\(`\/v1\/clients\/\$\{clientId\}\/custom-fields`\)/);
  assert.match(demo,/customFields:`\/v1\/claims\/\$\{claimId\}\/custom-fields`/);
  assert.match(demo,/function renderLocalCustomFields\(snapshot,entityType,entityId,recordWritable=true\)/);
  assert.match(demo,/input\.disabled=!field\.canEdit\|\|!recordWritable/);
  assert.match(demo,/if\(detail\.tab==='customFields'\)/);
  assert.match(demo,/headers:\{'content-type':'application\/json','if-match':source\.etag,'idempotency-key':crypto\.randomUUID\(\)\}/);
  assert.match(demo,/data-local-custom-fields-form/);
  assert.match(demo,/data-local-custom-fields-retry/);
  assert.match(demo,/No se guardaron los campos: \$\{error\.message\}/);
});

test('custom field admin enforces the same active-field cap as persisted record values',()=>{
  assert.match(demo,/MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY/);
  assert.match(demo,/Máximo de \$\{MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY\} campos activos por entidad/);
  assert.match(api,/assertCustomFieldCapacity/);
  assert.match(api,/if\(current\.status!==['"]active['"]&&next\.status===['"]active['"]\)await assertCustomFieldCapacity/);
});

test('client and claim creation collect configured required custom fields before local persistence',()=>{
  assert.match(demo,/function appendLocalCustomFieldInputs\(form,entityType\)/);
  assert.match(demo,/function readLocalCustomFieldValues\(form\)/);
  assert.match(demo,/localCustomerRequest\('\/v1\/agency\/custom-fields\?entityType=client'\)/);
  assert.match(demo,/localCustomerRequest\('\/v1\/agency\/custom-fields\?entityType=claim'\)/);
  assert.match(demo,/if\(Object\.keys\(customValues\)\.length\)payload\.customValues=customValues/);
  assert.match(api,/requireAllRequired:true/);
  assert.match(api,/A required custom field is not available to this role/);
  assert.match(api,/Complete all required custom fields before creating this record/);
  assert.match(api,/assertCustomFieldSchemaCompatibleWithStoredValues/);
  assert.match(api,/Stored values must be migrated before changing this field type or its options/);
});

test('custom-field admin requires key and label and keeps save errors distinct from list-load errors',()=>{
  const form=demo.match(/function createAdminCustomFieldForm\(field=null\)\{([\s\S]*?)\n\}/)?.[1]||'';
  assert.match(form,/fieldKey=add\('fieldKey',[\s\S]*?fieldKey\.required=true/);
  assert.match(form,/label=add\('label',[\s\S]*?label\.required=true/);
  assert.match(form,/Restringido bloquea la lectura y edición para todos los roles excepto Admin/);
  assert.match(demo,/Solo Admin · alcances guardados sin efecto/);
  const save=demo.match(/async function saveLocalAdminCustomField\(form\)\{([\s\S]*?)\n\}/)?.[1]||'';
  assert.match(save,/catch\(error\)\{localAdminCustomFields\.busy=false;localAdminCustomFields\.formError=error\.message/);
  assert.doesNotMatch(save,/localAdminCustomFields\.error=error\.message/);
  assert.match(demo,/if\(localAdminCustomFields\.formError\)\{const formError=document\.createElement\('p'\);formError\.className='error-text';formError\.setAttribute\('role','alert'\)/);
});

test('Import Center preview is route-scoped, deduplicated, and requires explicit retry after errors',()=>{
  assert.match(importStudioView,/screen\.classList\.contains\('active'\)&&step>=6/);
  assert.match(demo,/localImportApiPreview\.busy\)return/);
  assert.match(importStudioView,/!localImportApiPreview\.error/);
  assert.match(demo,/importPreviewRetry/);
  assert.match(demo,/ocs:screen-change/);
  assert.match(html,/new CustomEvent\('ocs:screen-change',\{detail:\{id\}\}\)/);
});

test('Import Center field lookups stay on the active route and stop automatic retries after failure',()=>{
  const loader=demo.match(/async function loadLocalImportCustomFields\(force=false\)[\s\S]*?\nasync function loadLocalClientDirectory/)?.[0]||'';
  assert.match(loader,/context!==localImportCustomFieldsContext\(\)/);
  assert.match(loader,/context!==localImportCustomFieldsContext\(\)\|\|localImportCustomFields\.context!==context/);
  assert.match(demo,/function localImportCustomFieldsContext\(\)\{[\s\S]*?agencyId:staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID[\s\S]*?\['clients\.read','claims\.read'\][\s\S]*?accessPolicy:localActiveAccessPolicy/);
  assert.match(demo,/localImportCustomFields\.context===localImportCustomFieldsContext\(\)/);
  assert.match(importStudioView,/localImportCustomFields\.context!==localImportCustomFieldsContext\(\)/);
  assert.match(loader,/document\.querySelector\('\.screen\.active'\)\?\.id==='import'\)renderImportStudio/);
  assert.match(importStudioView,/step>=3&&step<=8&&screen\.classList\.contains\('active'\)\)void loadLocalImportCustomFields/);
  assert.match(importStudioView,/screen\.classList\.contains\('active'\)&&step===4/);
  assert.match(importStudioView,/screen\.classList\.contains\('active'\)&&step===7/);
  assert.match(demo,/Number\(state\.importWorkspace\?\.step\)>=3&&document\.querySelector\('\.screen\.active'\)\?\.id==='import'/);
});

test('email claim matching preserves loaded choices and cursor after a next-page failure',()=>{
  const loader=demo.match(/async function loadEmailClaimMatchChoices\([\s\S]*?\n}\n\nfunction openEmailClaimMatchDialog/)?.[0]||'';
  assert.match(demo,/import \{ failedEmailClaimChoicePage \} from '\.\/email-claim-choice-state\.js'/);
  assert.match(loader,/failedEmailClaimChoicePage\(\{items:localEmailMatchClaims\.items,cursor:localEmailMatchClaims\.cursor,hasMore:localEmailMatchClaims\.hasMore\},error\.message,\{append:next\}\)/);
  assert.match(loader,/if\(!next\)\{select\.replaceChildren\(\)/);
  assert.match(loader,/if\(next&&localEmailMatchClaims\.hasMore\)retry\.dataset\.emailMatchNext=''/);
  assert.match(loader,/confirm\.disabled=!select\.checkValidity\(\)/);
});

test('email claim match selection stays transient until the explicit association save',()=>{
  const dialog=demo.match(/function openEmailClaimMatchDialog\([\s\S]*?\n}\n\nasync function loadLocalApprovalClaims/)?.[0]||'';
  assert.match(dialog,/select\.dataset\.field='relatedClaim';select\.dataset\.volatileInput='true'/);
  assert.match(dialog,/select\.addEventListener\('change',\(\)=>\{const confirm=document\.querySelector\('#modalback \[data-action="modal-confirm"\]'\);if\(confirm\)confirm\.disabled=!select\.checkValidity\(\)\}\)/);
  assert.match(dialog,/La selección se guarda en la demo local\. El correo no se mueve ni se envía\./);
});

test('Customer 360 policy documents load every cursor page with retry and actor scope checks',()=>{
  const loadMore=demo.match(/async function loadMoreLocalPolicyDocuments\(\)\{([\s\S]*?)\n\}/)?.[1]||'';
  assert.match(demo,/policyDocumentsCursor:null,policyDocumentsMoreBusy:false,policyDocumentsMoreError:''/);
  assert.match(demo,/documents\.body\.nextCursor\|\|null/);
  assert.match(demo,/async function loadMoreLocalPolicyDocuments\(\)/);
  assert.match(demo,/policy-documents\?limit=100&cursor=\$\{encodeURIComponent\(cursor\)\}/);
  assert.match(demo,/appendCursorPage\(\{items:localCustomerWorkspace\.policyDocuments,nextCursor:cursor\},result\.body\)/);
  assert.match(demo,/const isCurrent=\(\)=>localCustomerWorkspace\.clientId===clientId&&localApiDemoActor\(\)===actor&&isRequestContextCurrent\(localCustomerRequestContext,version\)&&localCustomerTabRequestVersions\.get\(requestKey\)===requestId/);
  assert.match(demo,/data-policy-documents-more/);
  assert.match(demo,/Reintentar documentos/);
  assert.match(demo,/Todavía no hay documentos de póliza de demo para este cliente/);
  assert.match(demo,/No se pudieron consultar los documentos de póliza/);
  assert.match(demo,/const policyDocumentsMore=event\.target\.closest\?\.\(\'\[data-policy-documents-more\]'\)/);
  assert.match(demo,/policyDocumentsMoreError=''/);
  assert.match(loadMore,/const readyDocuments=pageDocuments\.filter\(document=>document\.status==='available_internal'&&document\.scanStatus==='clean'&&document\.visibility==='internal'&&document\.classification==='internal'\)/);
  assert.match(loadMore,/\/v1\/clients\/\$\{clientId\}\/policy-documents\/\$\{document\.id\}\/extraction-jobs\?limit=50/);
  assert.match(loadMore,/validatePolicyExtractionJobPage\([\s\S]*?agencyId:staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID,clientId,documentId:document\.id,limit:50/);
  assert.match(loadMore,/localCustomerWorkspace\.policyExtractionJobs=\{\.\.\.localCustomerWorkspace\.policyExtractionJobs,\.\.\.Object\.fromEntries\(resolvedJobLists\)\}/);
  assert.match(loadMore,/return \[document\.id,\{items:\[\],nextCursor:null,busy:false,error:error\.message\|\|'No se pudo cargar el historial local\.',status:error\.status,denied:readAccessDenied\(error\)\}\]/,'job history results preserve denial status so the shared transition can redact cached policy data');
  assert.match(loadMore,/find\(\(\[,result\]\)=>result\.denied\).*?applyPolicySourceReadFailure\(localCustomerWorkspace/,'a denied nested draft or job read clears previously cached policy data');
  assert.match(permissionState,/customer\.policyDocumentsCursor = null/);
  assert.match(demo,/if\(tab==='policies'\)\{localCustomerWorkspace\.policyDocumentsMoreBusy=false;localCustomerWorkspace\.policyDraftPageBusy=''/);
});

test('Customer 360 policy draft application invalidates related tab caches and ignores stale workspace responses',()=>{
  const apply=demo.match(/async function applyLocalPolicyDraft\(form\)[\s\S]*?\n}\n\nasync function loadMoreLocalPolicyApplyPolicyholders/)?.[0]||'';
  assert.match(apply,/const actor=localApiDemoActor\(\),role=state\.roleDemo,clientId=localCustomerWorkspace\.clientId,contextVersion=localCustomerRequestContext\.version/);
  assert.match(apply,/const isSameWorkspace=\(\)=>Boolean\(actor\).*localCustomerWorkspace\.clientId===clientId&&isRequestContextCurrent\(localCustomerRequestContext,contextVersion\)/);
  assert.match(apply,/const isCurrent=\(\)=>isSameWorkspace\(\)&&localCustomerWorkspace\.tab==='policies'&&localCustomerWorkspace\.policyApplyEditor===editor/);
  assert.match(apply,/\/v1\/clients\/\$\{encodeURIComponent\(clientId\)\}\/policy-documents/);
  assert.match(apply,/if\(!isSameWorkspace\(\)\)return;\s*const applied=result\.body\.applied\|\|\{\};const createdClaimNavigation=policyApplyCreatedClaimNavigation\(\{applied,createClaim:targets\.createClaim\}\);/);
  assert.match(apply,/invalidateLocalCustomerRelationReadModels\(\{actor,clientId,isWorkspaceCurrent:isSameWorkspace\},\{affectsClaims:true,affectsMortgages:Boolean\(affectedPropertyId\),propertyId:affectedPropertyId\}\);\s*invalidateLocalDocumentReadModels\(clientId,applied\.claim\?\.id\|\|targets\.claimId\|\|''\)/);
  assert.match(apply,/if\(isCurrent\(\)\)\{\s*localCustomerWorkspace\.policyApplyEditor=null;\s*if\(createdClaimNavigation\)\{localCustomerWorkspace\.tab=createdClaimNavigation\.tab;localCustomerWorkspace\.claimFilters=\{q:'',status:'',sort:'updated_desc'\};if\(localCustomerWorkspace\.editing\?\.kind==='claims'&&localCustomerWorkspace\.editing\.id==='new'\)localCustomerWorkspace\.editing=false/);
  assert.match(apply,/finally\{if\(isSameWorkspace\(\)&&localCustomerWorkspace\.busy==='policy-apply'\)/);
  assert.doesNotMatch(apply,/for\(const tab of \['policies','profile','mortgages','claims'\]\)if\(localCustomerWorkspace\.data\[tab\]\)await loadLocalCustomerTab\(tab\)/);
});

test('Customer 360 policy extraction draft history is cursor-paginated in API and UI',()=>{
  assert.match(api,/extraction-drafts'.*querystring:object\(\{status:\{type:'string',enum:\['draft','pending_review','approved','rejected','applied'\]\},cursor:\{type:'string',maxLength:500\}/);
  assert.match(api,/nextCursor:hasMore&&last\?encodeBoundCursor\(\{createdAt:last\.cursorCreatedAt,id:last\.id\},filterKey\):null/);
  assert.match(demo,/policyDraftCursors:\{\},policyDraftPageBusy:'',policyDraftPageErrors:\{\}/);
  assert.match(demo,/async function loadMoreLocalPolicyDrafts\(documentId\)/);
  assert.match(demo,/extraction-drafts\?limit=100&cursor=\$\{encodeURIComponent\(cursor\)\}/);
  assert.match(demo,/const requestKey=\`\$\{actor\}:\$\{clientId\}:policies\`;const requestId=localCustomerTabRequestVersions\.get\(requestKey\)/);
  assert.match(demo,/localCustomerTabRequestVersions\.get\(requestKey\)===requestId/);
  assert.match(demo,/data-policy-draft-more/);
  assert.match(demo,/Cargar más borradores/);
  assert.match(demo,/Reintentar borradores/);
  assert.match(demo,/function localPolicyDraftRows\(documentId\)/);
  assert.match(permissionState,/customer\.policyDraftCursors = \{\}/);
});

test('customer and staff portal request histories paginate with stable cursors and retry UI',()=>{
  assert.match(api,/app\.get\('\/v1\/portal\/claims\/:claimId\/requests'.*cursor:\{type:'string',maxLength:500\}/);
  assert.match(api,/app\.get\('\/v1\/claims\/:claimId\/portal-requests'.*cursor:\{type:'string',maxLength:500\}/);
  assert.match(api,/portal_requests\.read/);
  assert.match(api,/nextCursor:hasMore&&last\?encodeBoundCursor\(\{createdAt:last\.cursorCreatedAt,id:last\.id\},filterKey\):null/);
  assert.match(demo,/async function loadMoreLocalDemoPortalRequests\(\)/);
  assert.match(demo,/data-portal-request-more/);
  assert.match(demo,/Reintentar solicitudes/);
  assert.match(demo,/async function loadLocalStaffPortalInbox\(\{refreshClaims=false,append=false\}=\{\}\)/);
  assert.match(demo,/appendCursorPage\(\{items:localPortalInbox\.items,nextCursor:previousCursor\},result\.body\)/);
  assert.match(demo,/data-portal-inbox-more/);
  assert.match(demo,/localPortalInbox\.pageError/);
});

test('staff portal inbox filters requests by status and resets its cursor',()=>{
  assert.match(demo,/statusFilter:'all'/);
  assert.match(demo,/const requestQuery=new URLSearchParams\(\{limit:'100'\}\);if\(localPortalInbox\.statusFilter!=='all'\)requestQuery\.set\('status',localPortalInbox\.statusFilter\);if\(previousCursor\)requestQuery\.set\('cursor',previousCursor\)/);
  assert.match(demo,/data-portal-inbox-status/);
  assert.match(demo,/nextStatus==='new'&&response\.value\.trim\(\).*La solicitud nueva no puede publicar una respuesta/,'staff receives an actionable local validation before the API rejects a premature response');
  assert.match(demo,/\['all','Todos los estados'\],\['new','Nueva'\],\['in_review','En revisión'\],\['answered','Respondida'\],\['closed','Cerrada'\]/);
  assert.match(demo,/filterSelect\.addEventListener\('change',\(\)=>\{localPortalInbox\.statusFilter=filterSelect\.value;localPortalInbox\.items=\[\];localPortalInbox\.nextCursor=null;localPortalInbox\.pageError='';localPortalInbox\.loaded=false;void loadLocalStaffPortalInbox\(\)\}\)/);
  assert.match(api,/app\.get\('\/v1\/claims\/:claimId\/portal-requests'.*status:\{type:'string',enum:\['new','in_review','answered','closed'\]\}/);
});

test('staff portal appointment scheduling replays the same event after an ambiguous response',()=>{
  const state=demo.match(/const localPortalInbox=\{[^\n]+/)?.[0]||'';
  const schedule=demo.match(/if\(canSchedulePortalAppointment\(item,\{calendarWrite:localApiHasCapability\('calendar\.write'\)\}\)\)\{([\s\S]*?)\n      \}/)?.[1]||'';
  assert.match(state,/scheduleRetries:\{\}/);
  assert.match(schedule,/preparePortalRequestScheduleRetry\(pending\?currentAttempt:null/);
  assert.match(schedule,/idempotency-key':retry\.idempotencyKey/);
  assert.match(schedule,/if-match':`"\$\{retry\.version\}"`/);
  assert.match(schedule,/body:JSON\.stringify\(retry\.payload\)/);
  assert.match(schedule,/if\(retryableMutationOutcome\(error\)\)\{/);
  assert.match(schedule,/scheduleFields\.forEach\(input=>\{input\.disabled=true\}\)/);
  assert.match(schedule,/scheduleButton\.textContent='Reintentar cita'/);
  assert.match(schedule,/delete localPortalInbox\.scheduleRetries\[item\.id\]/);
});

test('customer portal can select every claim authorized for the signed-in policyholder',()=>{
  assert.match(demo,/const localPortalRequests=\{claims:\[\],claimsCursor:null,claimsMoreBusy:false,claimsPageError:''/);
  const load=demo.match(/async function loadLocalDemoPortalRequests\([\s\S]*?\n\}/)?.[0]||'';
  assert.match(load,/localPortalApiRequest\('\/v1\/portal\/claims\?limit=50'\)/);
  assert.match(load,/localPortalRequests\.claims\.find\(item=>item\.id===requestedClaimId\)\|\|localPortalRequests\.claims\[0\]/);
  assert.match(load,/`\/v1\/portal\/claims\/\$\{encodeURIComponent\(claim\.id\)\}\/requests\?limit=50`/);
  const more=demo.match(/async function loadMoreLocalDemoPortalClaims\(\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(more,/appendCursorPage\(\{items:localPortalRequests\.claims,nextCursor:cursor\},result\.body\)/);
  assert.match(more,/capturePortalSessionReadScope\(/);
  assert.match(more,/portalSessionReadScopeIsCurrent\(scope,currentScope\(\)\)/);
  assert.match(more,/if\(!isCurrent\(\)\)return/);
  const render=demo.match(/function renderLocalDemoPortalRequests\(\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(render,/data-portal-request-claim/);
  assert.match(render,/claimDisplayReference\(claim\)\} · \$\{claim\.lossDate\} · \$\{claim\.lossType\} · \$\{claim\.status==='completed'\?'Cerrado':'En curso'\} · DEMO/);
  assert.match(render,/data-portal-request-claims-more/);
  assert.match(render,/if\(item\.status!=='new'&&item\.response\)/,'a response stays hidden from the customer until the request leaves new status');
  assert.match(render,/response\.textContent=`\$\{translatePortalPreviewText\('Respuesta del equipo:',state\.uiLanguage\)\} \$\{translatePortalPreviewText\(item\.response,state\.uiLanguage\)\}`/,'the Portal translates response framing and the generated local appointment text without using an HTML sink');
  assert.match(render,/status\.textContent=portalRequestStatusDisplayLabel\(item\.status,state\.uiLanguage\)/,'Portal request status follows the selected interface language');
  assert.match(render,/portalRequestCategoryLabel\(item\.category,state\.uiLanguage\).*toLocaleDateString\(locale\)/,'Portal request category and date follow the selected interface language');
  assert.match(render,/heading\.textContent=item\.title[\s\S]*body\.textContent=item\.body/,'user-authored Portal request text remains unchanged');
  const staffInbox=demo.match(/function renderLocalStaffPortalInbox\(\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(staffInbox,/portalRequestCategoryLabel\(item\.category,state\.uiLanguage\).*portalRequestStatusDisplayLabel\(item\.status,state\.uiLanguage\).*toLocaleString\(locale\)/,'staff inbox category, status, and date follow the selected interface language');
  assert.match(staffInbox,/title\.textContent=item\.title[\s\S]*body\.textContent=item\.body/,'staff inbox preserves user-authored request content');
  assert.match(demo,/function portalRequestStatusLabel\(status\)\{return \(\{new:'Nueva',in_review:'En revisión',answered:'Respondida',closed:'Cerrada'\}\)\[status\]\|\|status\}/,'a cancelled appointment stays represented by its answered request state while its response remains visible');
  assert.match(render,/localPortalRequests\.claimsPageError/);
  assert.match(render,/dataset\.portalAppointmentRequest/);
  assert.match(render,/preferredAt\.type='datetime-local'/);
  assert.match(render,/preferredAt\.required=active/);
  assert.match(render,/payload\.category==='appointment'[\s\S]*?Horario preferido:[\s\S]*?Motivo:/);
  assert.match(render,/El calendario no se modificó/);
  assert.match(render,/requestedClaimId:claimSelect\.value/);
  const fallback=demo.match(/const button = event\.target\.closest\('\.screen\.active button'\);[\s\S]*?showActionFeedback\(button\)/)?.[0]||'';
  for(const control of ['data-portal-appointment-request','data-portal-request-claims-more','data-portal-request-more','data-portal-request-retry','data-portal-inbox-refresh','data-portal-inbox-claims-more','data-portal-inbox-more'])assert.match(fallback,new RegExp(`\\[${control}\\]`));
});

test('customer portal question and agent actions create claim-scoped local drafts',()=>{
  const question=demo.match(/if \(\/ask a question\|message your claim team\/i\.test\(label\)\) \{[\s\S]*?\n    \}/)?.[0]||'';
  const agent=demo.match(/if \(\/request an agent\/i\.test\(label\)\) \{[\s\S]*?\n    \}/)?.[0]||'';
  assert.match(question,/openForm\('new-portal',undefined,\{title:'Question about my claim',type:'Pregunta del cliente'/);
  assert.match(question,/relatedClaim:claim\?\.ocsId\|\|'OCS-26-01482'/);
  assert.match(question,/origin:'customer_portal',requester:'Maria Gonzalez · Portal cliente'/);
  assert.match(agent,/openForm\('new-support',undefined,\{title:'Please contact me about my claim'/);
  assert.match(agent,/relatedClaim:claim\?\.ocsId\|\|'OCS-26-01482'/);
  assert.match(agent,/origin:'customer_portal'/);
  assert.match(demo,/prefill\.origin==='customer_portal'/,'portal preview actions retain the customer scope even when shown under a staff demo role');
});

test('mitigation portal support action creates a partner-scoped local request visible in its demo records',()=>{
  const handler=demo.match(/if \(screenId === 'mitigation' && \/contact agency support\/i\.test\(label\)\) \{[\s\S]*?return true; \}/)?.[0]||'';
  assert.match(handler,/origin:'mitigation_portal'/);
  assert.match(handler,/requester:'Harbor Mitigation · Portal partner'/);
  assert.match(handler,/relatedClaim:'OCS-26-01422'/);
  assert.match(demo,/const externalSupportRole=action==='new-support'&&\(\['Customer','Mitigation'\]\.includes\(state\.roleDemo\)\|\|\['customer_portal','mitigation_portal'\]\.includes\(prefill\.origin\)\)/,
    'partner preview actions keep the narrow portal form even when shown under an agency demo role');
  assert.match(demo,/makeRecordPanel\('mitigation', 'Solicitudes de soporte del partner · demo local', portalRecords\.mitigationTickets, 'support'/,
    'partner-originated local requests return to the partner portal projection');
});

test('local CRUD record panels always render their visible heading outside approvals too',()=>{
  const render=demo.match(/function makeRecordPanel\(screenId, title, records, kind, describe\) \{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(render,/panel\.append\(head\)/,'every record panel must append its title and demo source label');
  assert.match(render,/if\s*\(\s*screenId\s*===\s*['"]approvals['"]\s*&&\s*kind\s*===\s*['"]communication['"]\s*\)\s*\{[\s\S]*?panel\.append\(note\)/,'approval-specific guidance must remain conditional without controlling the heading');
});

test('Mitigation work orders expose every field as a labeled card on narrow screens',()=>{
  const mitigation=html.match(/<section id="mitigation"[\s\S]*?<\/section>/)?.[0]||'';
  const cells=[...mitigation.matchAll(/<td\b([^>]*)>/g)];
  assert.equal(cells.length,12,'both synthetic work orders retain their six visible fields');
  assert.ok(cells.every(([,attributes])=>/\bdata-label=/.test(attributes)),'every cell needs a visible mobile label');
  assert.match(demoCss,/@media\s*\(max-width:\s*620px\)[\s\S]*?#mitigation \.tablewrap\s*\{[^}]*overflow:\s*visible/);
  assert.match(demoCss,/#mitigation tbody tr\s*\{[^}]*display:\s*block/);
  assert.match(demoCss,/#mitigation tbody td:before\s*\{[^}]*content:\s*attr\(data-label\)/);
});

test('Mitigation global search reports when all shared work orders are filtered out',()=>{
  const mitigation=html.match(/<section id="mitigation"[\s\S]*?<\/section>/)?.[0]||'';
  const search=html.match(/const applySearch=\(\)=>\{[\s\S]*?\};document\.getElementById\('globalSearch'\)/)?.[0]||'';
  assert.match(mitigation,/data-search-empty="mitigation"[^>]*role="status"[^>]*hidden/);
  assert.match(search,/data-search-empty/,'global search should expose a route-local empty state');
  assert.match(search,/matchCount/,'empty state must depend on visible matching work orders');
  assert.match(search,/textContent/,'the search term must be inserted as text, not HTML');
});

test('portal support drafts appear in a separate Admin-only localStorage panel beside the API support queue',()=>{
  assert.match(demo,/makeRecordPanel\('support', 'Solicitudes y tickets de portal · demo localStorage', state\.roleDemo==='Admin'\?state\.supportTickets:\[\], 'support'/);
  assert.match(demo,/Origen local: \$\{item\.origin\|\|'Sin clasificar'\}/);
  assert.match(supportWorkspace,/Support queue · datos de agencia/,'the API-backed agency support queue remains a separate source');
});

test('portal document preview is restricted to document controls so request records use generic detail view',()=>{
  const handler=demo.match(/if \(screenId === 'portal'\) \{[\s\S]*?if \(\/ask a question\|message your claim team\/i\.test\(label\)\)/)?.[0]||'';
  assert.match(handler,/if \(button\.matches\('\[data-portal-document-view\]'\)\)/);
  assert.doesNotMatch(handler,/if \(\/\^view\$\/i\.test\(label\)\)/);
});

test('property mortgage list paginates in the local UI and preserves prior rows on retry',()=>{
  assert.match(api,/app\.get\('\/v1\/properties\/:propertyId\/mortgages'.*cursor:\{type:'string',maxLength:500\},limit:\{type:'integer',minimum:1,maximum:100,default:25\}/);
  assert.match(api,/ORDER BY m\.created_at,m\.id LIMIT \$6/);
  assert.match(api,/nextCursor:hasMore&&last\?encodeBoundCursor\(\{createdAt:last\.cursorCreatedAt,id:last\.id\},filterKey\):null/);
  assert.match(demo,/async function loadLocalMortgages\(\{append=false\}=\{\}\)/);
  assert.match(demo,/localMortgageItems=append\?\[\.\.\.localMortgageItems,\.\.\.incoming\.filter/);
  assert.match(demo,/more\.dataset\.localMortgageAction='load-more'/);
  assert.match(demo,/Cargar más hipotecas/);
  assert.match(demo,/No se cargó la página siguiente/);
});

test('claim intake paginates policyholder choices without losing selected people',()=>{
  assert.match(api,/app\.get\('\/v1\/clients\/:clientId\/policyholders'.*cursor:\{type:'string',maxLength:500\},limit:\{type:'integer',minimum:1,maximum:100,default:50\}/);
  assert.match(api,/ORDER BY ph\.display_name,ph\.id LIMIT \$6/);
  assert.match(api,/nextCursor:hasMore&&last\?encodeBoundCursor\(\{displayName:last\.displayName,id:last\.id\},filterKey\):null/);
  assert.match(demo,/more\.dataset\.localPolicyholdersMore=''/);
  assert.match(demo,/async function loadMoreLocalClaimPolicyholders\(\)/);
  assert.match(demo,/editor\.selectedPolicyholderIds=select\?\[\.\.\.select\.selectedOptions\]\.map/);
  assert.match(demo,/localCustomerWorkspace\.editing\?\.selectedPolicyholderIds/);
  assert.match(demo,/page\.items\.push\(\.\.\.\(result\.body\.items\|\|\[\]\)\.filter/);
  const loader=demo.match(/async function loadMoreLocalClaimPolicyholders\(\)[\s\S]*?(?=\nfunction )/)?.[0]||'';
  assert.match(loader,/agencyContext=localCustomerWorkspace\.agencyContext/);
  assert.match(loader,/agencyContext===currentLocalCustomerAgencyContext\(\)/);
});

test('Customer 360 exposes scoped policyholder CRUD, archive filtering, and confirmation',()=>{
  assert.match(api,/app\.post\('\/v1\/clients\/:clientId\/policyholders'/);
  assert.match(api,/app\.patch\('\/v1\/clients\/:clientId\/policyholders\/:policyholderId'/);
  assert.match(api,/app\.delete\('\/v1\/clients\/:clientId\/policyholders\/:policyholderId'/);
  assert.match(demo,/Policyholders vinculados/);
  assert.match(demo,/renderLocalPolicyholderForm\(/);
  assert.match(demo,/async function saveLocalPolicyholderForm\(/);
  assert.match(demo,/async function changeLocalPolicyholder\(/);
  assert.match(demo,/window\.confirm\(action==='delete'/);
  assert.match(demo,/data-policyholder-status/);
  assert.match(demo,/status=\$\{localCustomerWorkspace\.entityStatus\.policyholders\}/);
  assert.match(api,/changedFields=Object\.keys\(patch\)\.filter/);
  assert.match(api,/If-Match policyholder version required/);
});

test('Customer 360 exposes safe soft deletion for unlinked properties with human confirmation',()=>{
  assert.match(api,/app\.delete\('\/v1\/properties\/:propertyId'/);
  assert.match(api,/If-Match property version required/);
  assert.match(api,/claims, policies, mortgages, or documents/);
  assert.match(api,/status='deleted',version=version\+1/);
  assert.match(demo,/data-customer-api-delete-property/);
  assert.match(demo,/async function deleteLocalCustomerProperty\(button\)/);
  assert.match(demo,/window\.confirm\('¿Eliminar esta propiedad ficticia\?/);
  assert.match(demo,/void deleteLocalCustomerProperty\(deleteCustomerProperty\)/);
  assert.match(demo,/No se puede eliminar: esta propiedad conserva claims, pólizas, hipotecas o documentos vinculados/);
  assert.match(api,/app\.delete\('\/v1\/policies\/:policyId'/);
  assert.match(api,/If-Match policy version required/);
  assert.match(api,/This policy is linked to claims or documents/);
  assert.match(demo,/data-customer-api-delete-policy/);
  assert.match(demo,/async function deleteLocalCustomerPolicy\(button\)/);
  assert.match(demo,/No se puede eliminar: esta póliza conserva claims o documentos vinculados/);
  assert.match(demo,/if\(!append&&\(!localCustomerWorkspace\.data\.properties\|\|localCustomerWorkspace\.data\.properties\.error\)\)[\s\S]*?\/v1\/properties\?clientId=\$\{clientId\}&status=active&limit=100/);
  assert.match(demo,/Crea primero una propiedad activa para vincular la póliza/);
});

test('claim intake paginates active property and policy choices while preserving selections',()=>{
  assert.match(api,/app\.get\('\/v1\/properties'.*cursor:\{type:'string',maxLength:500\},limit:\{type:'integer',minimum:1,maximum:100,default:25\}/);
  assert.match(api,/app\.get\('\/v1\/policies'.*cursor:\{type:'string',maxLength:500\},limit:\{type:'integer',minimum:1,maximum:100,default:25\}/);
  assert.match(demo,/\/v1\/properties\?clientId=\$\{encodeURIComponent\(clientId\)\}&status=active&limit=100/);
  assert.match(demo,/\/v1\/policies\?clientId=\$\{encodeURIComponent\(clientId\)\}&status=active&limit=100/);
  assert.match(demo,/propertySelect\.value=localCustomerWorkspace\.editing\?\.selectedPropertyId\|\|activeProperties\[0\]\?\.id\|\|''/);
  assert.match(demo,/region\.value=selectedClaimPropertyRegion\(activeProperties,propertySelect\.value\)/);
  assert.match(demo,/activePoliciesForClaimProperty\(policyPage\.items,propertySelect\.value\)/);
  assert.match(demo,/policySelect\.value=selectedClaimPolicyForProperty\(activePolicies,propertySelect\.value,localCustomerWorkspace\.editing\?\.selectedPolicyId\|\|''\)/);
  assert.match(demo,/policyHint\.dataset\.localClaimPolicyHint=''/);
  assert.match(demo,/No hay pólizas activas de esta propiedad entre las páginas cargadas/);
  assert.match(demo,/const hint=form\.querySelector\('\[data-local-claim-policy-hint\]'\);if\(hint\)\{hint\.hidden=available\.length>0/);
  assert.ok(demo.includes(`const claimProperty=event.target.closest?.('#customer [data-local-customer-api-entity-form="claims"] select[name="propertyId"]');if(claimProperty)`));
  assert.match(demo,/selectedClaimPolicyForProperty\(localCustomerWorkspace\.data\.policies\?\.body\?\.items,claimProperty\.value/);
  assert.match(demo,/form\.elements\.region\.value=selectedClaimPropertyRegion\(localCustomerWorkspace\.data\.properties\?\.body\?\.items,claimProperty\.value\)/);
  assert.match(demo,/async function loadMoreLocalClaimEntityChoices\(kind\)/);
  const loader=demo.match(/async function loadMoreLocalClaimEntityChoices\(kind\)[\s\S]*?(?=\nfunction )/)?.[0]||'';
  assert.match(loader,/agencyContext=localCustomerWorkspace\.agencyContext/);
  assert.match(loader,/agencyContext===currentLocalCustomerAgencyContext\(\)/);
  assert.match(demo,/editor\.selectedPropertyId=form\?\.elements\.propertyId\?\.value/);
  assert.match(demo,/editor\.selectedPolicyId=form\?\.elements\.policyId\?\.value/);
  assert.match(demo,/more\.dataset\.localClaimChoiceMore='properties'/);
  assert.match(demo,/more\.dataset\.localClaimChoiceMore='policies'/);
  assert.match(demo,/page\.items\.push\(\.\.\.\(result\.body\.items\|\|\[\]\)\.filter/);
});

test('Mitigation staff inbox can continue the claim selector without losing its current claim',()=>{
  assert.match(demo,/claimsCursor:null,claimsMoreBusy:false,claimsPageError:''/);
  assert.match(demo,/async function loadMoreLocalStaffMitigationClaims\(\)/);
  assert.match(demo,/new URLSearchParams\(\{limit:'100',cursor\}\).*\/v1\/claims\?\$\{query\}/);
  assert.match(demo,/localMitigationInbox\.claims=\[\.\.\.localMitigationInbox\.claims,\.\.\.\(page\.body\.items\|\|\[\]\)\.filter/);
  assert.match(demo,/data-mitigation-inbox-claims-more/);
  assert.match(demo,/const values=form\?new FormData\(form\):null/);
  assert.match(demo,/loadLocalCalendarAssignees\(calendarAssigneeRetry\.dataset\.localCalendarAssigneeRetry\)/);
});

test('Mitigation partner directory exposes tenant Admin CRUD and retained lifecycle actions',()=>{
  const routes=api.match(/app\.(?:get|post|patch)\('\/v1\/agency\/mitigation-partners[^']*/g)||[];
  assert.equal(routes.length,6,'list, current detail, create, versioned update, metadata outcome and future fence routes are present; no destructive delete route exists');
  assert.match(api,/app\.get\('\/v1\/agency\/mitigation-partners\/write-intent'/);
  assert.match(api,/app\.post\('\/v1\/agency\/mitigation-partners\/write-intent\/cancel'/);
  assert.match(api,/agency\/mitigation-partners[\s\S]*agency\.access\.manage/);
  assert.match(api,/current\.status==='archived'.*create a new partner record/);
  assert.match(demo,/function loadLocalMitigationPartnerDirectory\(\)/);
  assert.match(demo,/\/v1\/agency\/mitigation-partners\?\$\{query\}/);
  assert.match(demo,/function mutateLocalMitigationPartner\(partner,change\)/);
  assert.match(demo,/localApiHasCapability\('agency\.access\.manage'\)/);
  assert.match(demo,/textContent='Archive'/);
  assert.match(demo,/localMitigationPartnerDirectory\.editingId===partner\.id/);
  assert.match(demo,/textContent='Save name'/);
  assert.match(demo,/textContent='Cancel'/);
  assert.doesNotMatch(demo,/window\.prompt\('Partner display name'/);
  assert.match(demo,/Existing active shares may become usable again/i);
  assert.match(demo,/data-mitigation-directory-list/);
});

test('Mitigation partner portal can continue its explicitly shared work-order selector',()=>{
  assert.match(api,/app\.get\('\/v1\/mitigation\/claims'.*cursor:\{type:'string',maxLength:500\},limit:\{type:'integer',minimum:1,maximum:50,default:25\}/);
  assert.match(demo,/localMitigationPortal\.claimsCursor=result\.body\.nextCursor\|\|null/);
  assert.match(demo,/async function loadMoreLocalMitigationPortalClaims\(\)/);
  assert.match(demo,/data-mitigation-portal-claims-more/);
  assert.match(demo,/Retry loading work orders/);
  assert.match(demo,/localMitigationPortal\.claims=\[\.\.\.localMitigationPortal\.claims,\.\.\.\(result\.body\.items\|\|\[\]\)\.filter/);
});

test('partner support ticket detail hides the inherited primary form action',()=>{
  const handler=demo.match(/if \(screenId === 'mitigation' && \/open ticket\/i\.test\(label\)\) \{([\s\S]*?)\n  \}/)?.[1]||'';
  assert.match(handler,/delete body\.dataset\.formAction/);
  assert.match(handler,/setModalPrimaryActionVisible\(false\)/);
  assert.match(handler,/closeButton\.textContent='Cerrar'/);
});

test('local task and calendar forms can continue eligible assignees while preserving entered values',()=>{
  assert.match(demo,/async function loadLocalTaskAssignees\(claimId,\{cursor=null\}=\{\}\)/);
  assert.match(demo,/dataset\.localApiTaskAssigneeMore=claimId/);
  assert.match(demo,/readLocalTaskAssigneeControl\(localTaskAssigneeContext\(\),taskAssigneeMore\)/);
  assert.match(demo,/async function loadLocalCalendarAssignees\(claimId,\{cursor=null\}=\{\}\)/);
  assert.match(demo,/localApiCanWrite\('calendar\.write'\)[\s\S]*?\/v1\/calendar\/event-assignees\?\$\{query\}/);
  assert.match(demo,/const result=await localCustomerRequest\(`\/v1\/calendar\/event-assignees\?\$\{query\}`\)/);
  assert.match(demo,/dataset\.localCalendarAssigneeMore=claimId/);
  assert.match(demo,/loadLocalCalendarAssignees\(claimId,\{cursor\}\)/);
  assert.match(demo,/function renderLocalCalendarWithEventDraft\(\)/);
  assert.match(demo,/name==='claimId'\|\|name==='assigneeMembershipId'/);
  assert.match(demo,/error\.status===422&&op\.payload\.claimId[\s\S]*?loadLocalCalendarAssignees\(op\.payload\.claimId\)/);
  assert.match(demo,/Retry loading claims/);
});

test('task form draft survives both pending and completed assignee lookups',()=>{
  const preserve=demo.match(/function renderLocalTasksIndexPreservingFormDraft\(\)\{[\s\S]*?\n  \}/)?.[0]||'';
  const loader=demo.match(/async function loadLocalTaskAssignees\(claimId,\{cursor=null\}=\{\}\)\{([\s\S]*?)\n  \}/)?.[1]||'';
  assert.match(preserve,/new FormData\(current\)/);
  assert.match(preserve,/field\.value=String\(value\)/);
  assert.match(preserve,/checklist\.checked=draft\.checklistRequired/);
  assert.match(loader,/loadLocalTaskAssigneesWithContext\(localTaskAssigneeContext\(\),claimId,\{cursor\}\)/);const reader=readFileSync(new URL('./local-task-assignee-reader.js',import.meta.url),'utf8');assert.equal((reader.match(/context.render\(\)/g)||[]).length,2);
});

test('task edit formats due instants back into the browser local timezone',()=>{
  assert.match(demo,/import \{ toDateTimeLocalValue, taskDueDateFields \} from '\.\/datetime-local-value\.js'/);
  assert.match(demo,/due\.value=toDateTimeLocalValue\(item\?\.dueAt\)/);
});

test('task forms keep readable surfaces and labels in dark mode',()=>{
  assert.match(demoCss,/:root\[data-theme="dark"\] \.local-api-task-form[\s\S]*?background:var\(--white\);color:var\(--ink\)/);
  assert.match(demoCss,/:root\[data-theme="dark"\] \.local-api-task-form h3[\s\S]*?color:var\(--ink\)/);
  assert.match(demoCss,/:root\[data-theme="dark"\] \.local-api-task-form input[\s\S]*?background:#202733;color:var\(--ink\)/);
});

test('claim Upload Policy prompt uses a theme-aware readable surface',()=>{
  const createForm=demo.match(/function createLocalCustomerClaimForm\(\)[\s\S]*?(?=\nfunction )/)?.[0]||'';
  assert.match(createForm,/policyEntry\.className='local-policy-claim-entry'/);
  assert.doesNotMatch(createForm,/policyEntry\.style\.|note\.style\./);
  assert.match(demoCss,/#claim \.local-policy-claim-entry\{display:grid;gap:6px;margin:0 0 12px;padding:12px;border:1px solid var\(--line\);border-radius:12px;background:var\(--white\);color:var\(--ink\)\}/);
  assert.match(demoCss,/@media\(max-width:620px\)\{#claim \.local-policy-claim-entry/);
});

test('claim Upload Policy preserves the in-progress claim form and provides a direct return path',()=>{
  const capture=demo.match(/function captureLocalClaimCreateForm\(form\)[\s\S]*?(?=\nfunction )/)?.[0]||'';
  const restore=demo.match(/function restoreLocalClaimCreateForm\(form\)[\s\S]*?(?=\nfunction )/)?.[0]||'';
  const uploadHandler=demo.match(/const claimPolicyEntry=event\.target\.closest\?\.\('\[data-local-claim-upload-policy\]'\);[\s\S]*?void loadLocalCustomerTab\('policies'\);return\}/)?.[0]||'';
  assert.match(capture,/editor\.formSnapshot=/);
  assert.match(capture,/select-multiple/);
  assert.match(restore,/formSnapshot/);
  assert.match(restore,/element\.checked=Boolean\(entry\.checked\)/);
  assert.match(demo,/restoreLocalClaimCreateForm\(form\);return form/);
  assert.match(uploadHandler,/captureLocalClaimCreateForm\(/);
  assert.doesNotMatch(uploadHandler,/localCustomerWorkspace\.editing=false/);
  assert.match(demo,/data-policy-return-claim-draft/);
  assert.match(demo,/localCustomerWorkspace\.tab='claims';localCustomerWorkspace\.message='Formulario de claim restaurado\./);
});

test('new client intake routes manual setup to properties and the alternate synthetic Upload Policy path to policies',()=>{
  const form=demo.match(/function createLocalClientIntakeForm\(\)[\s\S]*?(?=\nfunction )/)?.[0]||'';
  const save=demo.match(/async function saveLocalClientIntake\(form[\s\S]*?(?=\nfunction )/)?.[0]||'';
  assert.match(form,/uploadChoice\.append\(upload,uploadNote\);form\.append\(uploadChoice\)/,'Upload Policy appears before the profile fields');
  assert.match(form,/Upload Policy · continuar a carga demo/);
  assert.match(form,/No hay OCR ni IA conectados y el documento no se leerá/,'the demo path does not imply extraction from the PDF');
  assert.match(form,/dataset\.clientIntakeStartPolicy='true'/);
  assert.match(save,/continueToPolicy\?\'policies\':\'properties\'/);
  assert.match(save,/Siguiente paso: añade la propiedad y el titular; después registra póliza e hipoteca y crea el claim/);
  assert.match(save,/policyIntakeOpen=continueToPolicy/);
  assert.match(save,/carga una póliza en cuarentena local; el escaneo debe completarse y OCR\/IA permanece desactivado/);
  assert.match(demo,/saveLocalClientIntake\(intake,\{continueToPolicy:event\.submitter\?\.dataset\.clientIntakeStartPolicy==='true'\}\)/);
  assert.match(save,/headers:\{'content-type':'application\/json','idempotency-key':draft\.idempotencyKey\}/);
  assert.match(save,/\},actor\)/);
});

test('new client custom-field reads are fenced to the actor, role, agency, and authorization generation that requested them',()=>{
  assert.match(demo,/let localClientCreateFieldsRequestSequence=0/);
  const contextSync=demo.match(/function syncLocalCustomerAgencyContext\(\)\{[\s\S]*?(?=\nfunction )/)?.[0]||'';
  assert.match(contextSync,/localClientCreateFieldsRequestSequence\+\+/,'agency/access context changes invalidate pending field-definition reads');
  const handler=demo.match(/const newClient=event\.target\.closest\?\.\('\[data-local-client-intake-open\]'\);[\s\S]*?(?=\n    const retryClientCreateRecovery)/)?.[0]||'';
  assert.match(handler,/const request=\+\+localClientCreateFieldsRequestSequence/);
  assert.match(handler,/actor===localApiDemoActor\(\)&&role===state\.roleDemo/);
  assert.match(handler,/agencyContext===currentLocalCustomerAgencyContext\(\)&&agencyContext===localCustomerWorkspace\.agencyContext/);
  assert.match(handler,/isRequestContextCurrent\(localCustomerRequestContext,requestContextVersion\)/);
  assert.match(handler,/if\(!isCurrent\(\)\)return/g,'late success, failure, and cleanup paths do not mutate a replacement context');
});

test('new client intake preserves failed submissions and retries the same idempotent payload',()=>{
  const create=demo.match(/function createLocalClientIntakeForm\(\)[\s\S]*?(?=\nfunction )/)?.[0]||'';
  const capture=demo.match(/function captureLocalClientIntakeDraft\(form[\s\S]*?(?=\nfunction )/)?.[0]||'';
  const restore=demo.match(/function restoreLocalClientIntakeDraft\(form[\s\S]*?(?=\nfunction )/)?.[0]||'';
  const save=demo.match(/async function saveLocalClientIntake\(form[\s\S]*?(?=\nfunction )/)?.[0]||'';
  assert.match(create,/restoreLocalClientIntakeDraft\(form,draft\)/);
  assert.match(create,/pending\?'Reintentar misma alta'/);
  assert.match(capture,/draft\.fields=\[\.\.\.form\.elements\]/);
  assert.match(restore,/draft\.fields\|\|\[\]/);
  assert.match(save,/draft\.pendingPayload=payload;draft\.idempotencyKey=crypto\.randomUUID\(\)/);
  assert.match(save,/JSON\.stringify\(draft\.pendingPayload\)!==payloadFingerprint/);
  assert.match(save,/body:JSON\.stringify\(draft\.pendingPayload\)/);
  assert.match(save,/error\.status>=400&&error\.status<500&&error\.status!==409/);
  assert.match(save,/No se confirmó el alta\. Conservé los mismos datos y la misma clave/);
  assert.match(save,/const isCurrent=\(\)=>draft===localCustomerWorkspace\.clientIntakeDraft&&actor===localApiDemoActor\(\)&&role===state\.roleDemo/);
});

test('mobile task cards keep readable row text in dark mode',()=>{
  assert.match(demoCss,/:root\[data-theme="dark"\] #tasks \.local-api-tasks-table tbody tr\{background:var\(--white\);color:var\(--ink\);border-color:var\(--line\)\}/);
  assert.match(demoCss,/:root\[data-theme="dark"\] #tasks \.local-api-tasks-table tbody tr td,:root\[data-theme="dark"\] #tasks \.local-api-tasks-table tbody tr td:first-child strong\{color:var\(--ink\)\}/);
});

test('calendar events and task rows keep readable surfaces and fields in dark mode',()=>{
  assert.match(demoCss,/:root\[data-theme="dark"\] \.local-api-calendar-panel,:root\[data-theme="dark"\] \.local-calendar-settings,:root\[data-theme="dark"\] \.local-api-calendar-day,:root\[data-theme="dark"\] \.local-calendar-event-form\{background:var\(--white\);color:var\(--ink\);border-color:var\(--line\)\}/);
  assert.match(demoCss,/:root\[data-theme="dark"\] \.local-api-calendar-panel h2,:root\[data-theme="dark"\] \.local-api-calendar-panel h3/);
  assert.match(demoCss,/:root\[data-theme="dark"\] \.local-api-calendar-panel \.module-note\{background:#202733;color:var\(--muted\);border-color:var\(--line\)\}/);
  assert.match(demoCss,/:root\[data-theme="dark"\] \.local-calendar-event-form input,:root\[data-theme="dark"\] \.local-calendar-event-form select,:root\[data-theme="dark"\] \.local-calendar-event-form textarea/);
});

test('portal requests inbox can continue claims beyond its initial page',()=>{
  assert.match(demo,/async function loadMoreLocalStaffPortalClaims\(\)/);
  assert.match(demo,/data-portal-inbox-claims-more/);
  assert.match(demo,/localPortalInbox\.claimsCursor=claims\.body\.nextCursor\|\|null/);
  assert.match(demo,/localPortalInbox\.claims=\[\.\.\.localPortalInbox\.claims,\.\.\.\(result\.body\.items\|\|\[\]\)\.filter/);
  assert.match(demo,/Reintentar claims/);
  assert.match(demo,/claimsMore\.addEventListener\('click',\(\)=>void loadMoreLocalStaffPortalClaims\(\)\)/);
});

test('task creation and calendar event forms continue the shared claims directory',()=>{
  assert.match(demo,/async function loadMoreLocalTaskClaims\(\)/);
  assert.match(demo,/data-local-api-task-claims-more/);
  assert.match(demo,/data-local-calendar-claims-more/);
  assert.match(demo,/localTasksIndex\.claimsCursor=page\.body\.nextCursor\|\|null/);
  assert.match(demo,/localTasksIndex\.claims=\[\.\.\.localTasksIndex\.claims,\.\.\.\(page\.body\.items\|\|\[\]\)\.filter/);
  assert.match(demo,/localTasksIndex\.claimsRequest\+\+/);
  assert.match(demo,/current\.elements\.namedItem\(name\);if\(field\)field\.value=String\(value\)/);
});

test('mortgage statements default to non-public document classifications in the claim workspace',()=>{
  assert.match(demo,/\['mortgage_statement','Declaración hipotecaria'\]/);
  assert.match(demo,/if\(documentType\.value==='mortgage_statement'\)classification\.value=state\.roleDemo==='Admin'\?'restricted':'internal'/);
  assert.match(demo,/Nunca se publica automáticamente; revisa clasificación y policyholder antes de compartir/);
});

test('local document template actions bypass generic demo-button feedback',()=>{
  const templateControls=['search','refresh','new','retry','more','edit','preview','generate-pdf','archive','cancel','submit','add-mapping','remove-mapping'];
  for(const action of templateControls)assert.match(demo,new RegExp(`localDocumentTemplateAction='${action}'`));
  const handlerStart=demo.indexOf('function installWaveHandlers() {');
  const handlerEnd=demo.indexOf('\nfunction ',handlerStart+10);
  const handler=demo.slice(handlerStart,handlerEnd<0?undefined:handlerEnd);
  assert.match(handler,/event\.target\.closest\?\.\('\[data-local-document-template-action\]'\)/);
  assert.match(handler,/localDocumentTemplateWorkspace\.query=input\?\.value\.trim\(\)\|\|''/);
  assert.match(handler,/void loadLocalDocumentTemplates\(\)/);
  assert.match(handler,/void previewLocalDocumentTemplate\(item\)/);
  assert.match(handler,/void generateLocalDocumentTemplatePdf\(item\)/);
  assert.match(handler,/action==='add-mapping'\)localDocumentTemplateWorkspace\.addMappingRow\?\.\(\)/);
  assert.match(handler,/action==='remove-mapping'\)templateControl\.closest\('\[data-template-mapping-row\]'\)\?\.remove\(\)/);
  assert.match(demo,/generateDemoPdf\(item\.id,item\.version\)/);
  assert.match(demo,/fieldMappings:\[\.\.\.mappingRows\.querySelectorAll\('\[data-template-pdf-field\]'\)\]/);
  assert.match(demo,/sourceOptions=\[\['agency\.name','Agencia · nombre'\]/);
  assert.match(demo,/preview\.fieldMappings\?\.length/);
  assert.match(demo,/localDocumentTemplateWorkspace\.preview\.missingValues\.length===0/);
  assert.match(handler,/void archiveLocalDocumentTemplate\(item\)/);
  assert.match(handler,/action==='submit'\)templateControl\.closest\('form'\)\?\.requestSubmit\(\)/);
  const archive=demo.match(/function archiveLocalDocumentTemplate\(item\)\{[^\n]+/ )?.[0]||'';
  assert.match(archive,/askConfirmation\(/);
  assert.doesNotMatch(archive,/window\.confirm/);
});

test('document screen labels the new-template action accurately',()=>{
  assert.match(html,/data-action="new-template">＋ Create template · demo<\/button>/);
  assert.doesNotMatch(html,/data-action="new-template">＋ Create from template<\/button>/);
});

test('archived agency templates remain previewable as inert read-only records',()=>{
  const preview=api.match(/app\.post\('\/v1\/agency\/document-template-drafts\/:draftId\/preview'[\s\S]*?\n  \}\);/)?.[0]||'';
  assert.match(preview,/draft\.version!==expected/);
  assert.doesNotMatch(preview,/draft\.status!==\s*'draft'/);
  assert.match(preview,/previewOnly:true,generated:false,externalEffects:\[\]/);
  const update=api.match(/app\.patch\('\/v1\/agency\/document-template-drafts\/:draftId'[\s\S]*?\n  \}\);/)?.[0]||'';
  assert.match(update,/current\.status==='archived'&&request\.body\.status!=='archived'/);
  assert.match(demo,/preview\.dataset\.localDocumentTemplateAction='preview'/);
});

test('automation draft editor supports multiple bounded conditions and proposed actions',()=>{
  assert.match(demo,/\['create_task_draft','Crear borrador de tarea'\],\['request_human_approval','Solicitar aprobación humana'\]\]\)/);
  assert.match(demo,/const approvalActionTypes=\[\['email_draft'/);
  assert.match(demo,/data-automation-condition/);
  assert.match(demo,/máximo 5/);
  assert.match(demo,/data-automation-action/);
  assert.match(demo,/Añadir condición/);
  assert.match(demo,/Añadir acción/);
  assert.match(demo,/conditions\.slice\(0,10\)/);
  assert.match(demo,/actions=\[...form\.querySelectorAll\('\[data-automation-action\]'\)\]/);
  assert.match(demo,/approval\.hidden=!requesting/);
  assert.match(demo,/scope\.hidden=/);
});

test('automation preview can create a deduplicated human-review draft without execution',()=>{
  assert.match(demo,/localAutomationWorkspace\.preview=\{ruleId:rule\.id,\.\.\.body,event,createdProposals:\[\],createdApprovalIds:\{\},executionEnabled:false\}/);
  assert.match(demo,/Crear borrador para revisión humana/);
  assert.match(demo,/\['create_task_draft','request_human_approval'\]\.includes\(proposal\.action\.type\)/);
  assert.match(demo,/Crear borrador de tarea para revisión humana/);
  assert.match(automationApprovalClient,/\/v1\/agency\/automation-rules\/\$\{encodeURIComponent\(rule\.id\)\}\/proposals/);
  assert.match(automationApprovalClient,/proposalKey:\s*proposal\.deduplicationKey/);
  assert.match(automationApprovalClient,/'idempotency-key':\s*idempotencyKey/);
  assert.match(demo,/prepareAutomationProposalAttempt\(\{rule,proposal,event,actor,context,owner:localAutomationAttemptOwner\(\),existing:localAutomationWorkspace.proposalAttempts\}/);
  assert.match(demo,/executeAutomationProposalAttempt\(\{attempt:entry,request:localCustomerRequest,isCurrent,resolveOnly\}/);
  assert.match(demo,/Revisar en Aprobaciones/);
  assert.match(api,/automation\.approval_draft\.created/);
  assert.match(demo,/status:'draft'/);
  assert.doesNotMatch(demo,/automation\/rules\/.*\/execute/);
});

test('automation proposal review opens the exact local approval draft',()=>{
  assert.match(demo,/lastApprovalId=outcome\.item\.id/);
  assert.match(demo,/createdApprovalIds=\{\.\.\.\(preview\.createdApprovalIds\|\|\{\}\),\[original\.proposalKey\]:outcome\.item\.id\}/);
  assert.match(demo,/createdApprovalIds\?\.\[proposal\.deduplicationKey\]\|\|''/);
  assert.match(demo,/\/v1\/approvals\/\$\{encodeURIComponent\(localApprovals\.focusId\)\}/);
  assert.match(demo,/localApprovals\.selectedId=localApprovals\.focusId/);
  assert.match(demo,/focus\.dataset\.localApprovalFocus=''/);
  assert.match(demo,/sin envío ni ejecución externa/);
});

test('automation dry-runs show a persisted, minimized, paginated history',()=>{
  assert.match(demo,/Historial de simulaciones/);
  assert.match(demo,/datos del evento no se conservan/);
  assert.match(demo,/\/v1\/agency\/automation-preview-runs/);
  assert.match(demo,/Cargar más simulaciones/);
  assert.match(demo,/previewRunCursor/);
});

test('automation preview history count and create action require verified automation permission',()=>{
  const headerActions=demo.match(/const headingActions=heading\.querySelector\('\.actions'\);([\s\S]*?)\n  let workspace=/)?.[1]||'';
  assert.match(headerActions,/localActiveCapabilitiesStatus==='ready'&&localApiHasCapability\('automations\.manage'\)/);
  assert.match(headerActions,/simulaciones registradas/);
  assert.match(headerActions,/Nueva regla/);
});

test('phone dashboard metrics recalculate after local association and removal actions',()=>{
  const applyPhoneFilters=demo.match(/function applyPhoneFilters\(\) \{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(applyPhoneFilters,/const unmatchedCount=rows\.filter\(row=>!phoneMatchFor\(row\.dataset\.phoneId\)\)\.length/);
  assert.match(applyPhoneFilters,/setMetric\('Calls today',callCount\)/);
  assert.match(applyPhoneFilters,/setMetric\('SMS today',smsCount\)/);
  assert.match(applyPhoneFilters,/setMetric\('Unmatched activity',unmatchedCount\)/);
  assert.match(applyPhoneFilters,/No review needed · demo/);
  assert.match(demo,/clearLocalPhoneMatch\(phoneId,claimId\)/);
});

test('read-only record detail hides the modal save action and exposes only close',()=>{
  const view=demo.match(/else if \(verb === 'view'\) \{[\s\S]*?\n      \} else if \(verb === 'delete'\)/)?.[0]||'';
  assert.match(view,/setModalPrimaryActionVisible\(false\)/);
  assert.match(view,/closeButton\.textContent = 'Cerrar'/);
});

test('relationship history restore is write-gated, human-confirmed, scoped and claim-versioned',()=>{
  const relationships=readFileSync(resolve(root,'src/staff-relationship-history-reader.js'),'utf8');
  const restore=readFileSync(resolve(root,'src/staff-relationship-restore.js'),'utf8');
  assert.match(relationships,/if\(context\.staffClaimsCanWrite\)\{const restore=document\.createElement\('button'\)/);
  assert.match(relationships,/aria-labelledby','relationship-restore-title'/);
  assert.match(relationships,/Confirmar restauración del vínculo/);
  assert.match(relationships,/no se contactará ningún servicio externo/);
  assert.match(relationships,/confirm\.addEventListener\('click',\(\)=>void context\.confirmStaffRelationshipRestore\(pending\)\)/);
  assert.match(relationships,/cancel\.disabled=context\.staffRelationshipRestoreBusy\|\|pending\.ambiguous/);
  assert.match(restore,/client\.restoreRelationship\(intent\.claimId, intent\.historyItem\.id, intent\.claimVersion, intent\.idempotencyKey\)/);
  assert.match(restore,/Object\.freeze\(\{claimId: scope\.claimId, claimVersion: context\.staffClaimsDetail\.version/);
  assert.match(restore,/idempotencyKey: crypto\.randomUUID\(\)/);
  assert.match(restore,/pending\.ambiguous = dispatched && context\.retryableMutationOutcome\(error\)/);
  assert.match(restore,/if \(!owned\(\) \|\| !permitted\(context, scope\) \|\| !idle\(context\)\) return/);
});

test('Superadmin agency and billing shortcuts focus distinct, disconnected proposal and simulator contexts',()=>{
  assert.match(html,/title="Superadmin OCS \/ agencias" data-screen="superadmin"/);
  assert.match(html,/title="Billing y créditos IA demo" data-screen="superadmin"/);
  assert.match(demo,/superadminRouteTargets=\{[\s\S]*?agencies:superadminMetrics\.find\(metric=>metric\.textContent\.includes\('Agencias de plataforma'\)\),[\s\S]*?billing:superadminScreen\?\.querySelector\('#billingDemoPanel'\)/);
  assert.match(demo,/target\.dataset\.superadminSection=section/);
  assert.match(demo,/source=event\.target\.closest\?\.\('\.railbtn\[data-superadmin-focus\], \.nav-popover \[data-screen="superadmin"\]'\)/);
  assert.match(demo,/target\?\.scrollIntoView\(\{behavior:'smooth',block:'center'\}\)/);
  assert.match(demo,/target\?\.focus\(\{preventScroll:true\}\)/);
  assert.match(html,/Escenario de consumo ficticio/);
  assert.match(html,/no son uso, costos ni saldos reales/);
  assert.match(demo,/Desglose de créditos demo/);
  assert.match(demo,/billing y créditos IA no conectados en esta demo/);
});

test('policy upload errors cannot cross customer or authorization contexts',()=>{
  const upload=demo.match(/async function uploadPolicyFile\(file,policyId,synthetic\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(upload,/beginLocalPolicyOperation\('upload'\);if\(!isCurrentLocalPolicyOperation\(operation\)\)return/);
  assert.match(upload,/const isCurrent=\(\)=>isCurrentLocalPolicyOperation\(operation\)/,'late upload responses revalidate actor, role, agency, client, and the active tab');
  assert.match(upload,/const bytes=await file\.arrayBuffer\(\);if\(!isCurrent\(\)\)return;if\(!\(bytes instanceof ArrayBuffer\)\|\|bytes\.byteLength!==byteSize\)throw new Error\([\s\S]*?const contentFingerprint=await policyUploadContentFingerprint\(bytes\);if\(!isCurrent\(\)\)return;\s*const attemptScope=policyUploadAttemptScope\(\{actor:operation\.actor,role:operation\.role,agencyContext:operation\.agencyContext,clientId,policyId,fileName,mediaType,byteSize,lastModified:file\.lastModified\|\|0,contentFingerprint\}\)/,'upload attempts verify exact bytes, declared size, content, and tenant/role/association scope');
  assert.match(upload,/const result=await response\.json\(\)\.catch\(\(\)=>\(\{\}\)\);\s*if\(!isSameLocalPolicyWorkspace\(operation\)\)return/);
  assert.match(upload,/catch\(error\)\{if\(!isSameLocalPolicyWorkspace\(operation\)\)return;[\s\S]*?if\(!isCurrent\(\)\)return;localCustomerWorkspace\.policyUploadError/);
  assert.match(upload,/finally\{if\(isSameLocalPolicyWorkspace\(operation\)\)\{localCustomerWorkspace\.busy='';if\(document\.querySelector\('\.screen\.active'\)\?\.id==='customer'\)renderLocalCustomerWorkspace\(\)\}\}/,'cleanup can clear the original workspace after the user changes tabs without rendering the wrong screen');
  assert.match(demo,/const clientSelect=event\.target\.closest\?\.\('\[data-local-client-select\]'\);if\(clientSelect\)\{if\(!clientSelect\.value\)return;clearLocalCustomerNoteEditor\(\);invalidateRequestContext\(localCustomerRequestContext\);invalidateRequestContext\(localMortgageRequestContext\);localCustomerWorkspace\.busy='';/);
});

test('customer portal preview owns a readable light palette under a dark staff theme',()=>{
  assert.match(shellCss,/\/\* The customer-facing portal previews keep their own light palette, regardless of the staff workspace theme\. \*\//);
  assert.match(shellCss,/#portal \.clientframe,\s*#portal \.mobilepreview\s*\{[^}]*color-scheme:\s*light;[^}]*color:\s*#1d1d1f;[^}]*--ink:\s*#1d1d1f;[^}]*--muted:\s*#6e6e73;/);
  assert.match(shellCss,/#portal \.mobilepreview \.mview,\s*#portal \.mobilepreview \.mcard,\s*#portal \.mobilepreview \.bottomtabs \{ color:\s*#1d1d1f; \}/);
});

test('portal visibility shortcut opens its matching agency settings tab',()=>{
  assert.match(html,/<button id="portalVisibilityConfig"[^>]*data-screen="admin"[^>]*data-admin-tab-target="portal-visibility"/);
  assert.match(demo,/const button = event\.target\.closest\?\.\('#portalVisibilityConfig'\);[\s\S]*?window\.go\?\.\('admin', button\);[\s\S]*?data-admin-tab="portal-visibility"[\s\S]*?chooseTab\(tab\)/);
});

test('admin portal management can reach unassociated local events without widening the customer preview',()=>{
  assert.match(demo,/portalManagementEvents=state\.roleDemo==='Admin'\?state\.portalEvents:portalRecords\.portalEvents/);
  assert.match(demo,/const portalRecords=portalRecordScope\(state\.roleDemo,portalClaimId,state\.portalEvents,state\.supportTickets\)/);
});

test('portal appointment controls follow the latest event for the active claim only',()=>{
  assert.match(demo,/function renderPortalAppointmentState\(\)[\s\S]*?portalAppointmentModule\.renderPortalAppointmentState\(/);
  assert.match(portalAppointmentView,/const latest = latestPortalAppointmentEvent\(events, claimId\)/);
  assert.match(portalAppointmentView,/latest\?\.status === 'Confirmada · demo'/);
  assert.match(portalAppointmentView,/latest\?\.status === 'Pendiente de revisión · demo'/);
  assert.match(portalAppointmentView,/translateText\(latest\.status, language\)/,'the linked appointment status follows the selected Portal language');
});

test('portal appointment reschedule dialog is bilingual and keeps entered reason as user content',()=>{
  const dialog=demo.match(/function openPortalRescheduleDialog\(\)[\s\S]*?\n\}/)?.[0]||'';
  assert.match(dialog,/loadPortalAppointmentModule\(\)/,'reschedule form waits for the deferred appointment validator');
  assert.match(portalAppointmentView,/textContent = 'Request a new appointment time'/);
  assert.match(portalAppointmentView,/textContent = 'Local request awaiting agency review/);
  assert.match(portalAppointmentView,/textContent = 'Preferred date and time'/);
  assert.match(portalAppointmentView,/textContent = 'Reason for the change'/);
  assert.match(portalAppointmentView,/placeholder = 'Tell the agency what time works better\.'/);
  assert.match(portalAppointmentView,/confirm\.textContent = 'Submit demo request'/);
  assert.match(portalAppointmentView,/setCustomValidity\(invalid \? translateText\(invalid, language\) : ''\)/,'date and reason validation messages use the active Portal language');
  const submit=demo.match(/if \(action === 'portal-appointment-reschedule'\) \{[\s\S]*?\n    \}/)?.[0]||'';
  assert.match(submit,/requestedAt\.reportValidity\(\);requestedAt\.focus\(\)/);
  assert.match(submit,/reason\.reportValidity\(\);reason\.focus\(\)/);
  assert.match(submit,/invalidReason=.*reason\.value\.trim\(\)/,'blank and oversized reasons are rejected after trimming');
  assert.match(portalAppointmentView,/reason\.name = 'reason'/,'the client-entered reason remains the submitted field value');
});

test('interface and Portal language switches load their maps before updating visible language state',()=>{
  assert.match(demo,/state\.uiLanguage \|\|= \(navigator\.language \|\| 'en'\)/,'the application retains the device-language fallback after state restoration');
  assert.match(demo,/async function changeDemoInterfaceLanguage\(language,\{renderInterface=true\}=\{\}\)[\s\S]*?await loadPortalPreviewTranslations\(language\);if\(request!==interfaceLanguageChangeRequest\|\|preferenceScope!==currentLocalDashboardPriorityViewScope\(\)\)return;state\.uiLanguage=/,'global locale changes do not update state before its map resolves and discard stale requests or scopes');
  assert.match(demo,/async function changePortalPreviewLanguage\(screen,button,language\)[\s\S]*?await loadPortalPreviewTranslations\(nextLanguage\);if\(request!==portalPreviewLanguageChangeRequest[\s\S]*?scope!==currentPortalLanguageScope\(\)/,'Portal locale changes wait for a separate map and discard actions after the agency or claim changes');
  assert.match(demo,/writePortalLanguage\(state,scope,nextLanguage\)/,'the selected Portal language is saved under its agency and claim scope');
  assert.doesNotMatch(demo,/state\.portalLanguage/,'Portal locale is not stored as one global preference');
  const translations=readFileSync(resolve(root,'src/portal-preview-i18n.js'),'utf8');
  assert.match(translations,/import\('\.\/portal-preview-translations-es\.js'\)/);
  assert.match(translations,/import\('\.\/portal-preview-translations-en\.js'\)/);
  assert.match(translations,/portalTranslationLoading/,'a separately selected Portal language can finish loading and reapply to the current tree');
});

test('Customer 360 intake guide uses scoped API reads, permission-aware unknown states, and actionable destinations',()=>{
  const progress=readFileSync(resolve(root,'src/customer-intake-progress.js'),'utf8');
  assert.match(progress,/async function countRelationPages\([\s\S]*?if\s*\(scoped\s*&&\s*!belongsToClient\(items,\s*clientId\)\)[\s\S]*?while\s*\(cursor\s*!==\s*null\)/,'every relation page is ownership-checked before its count is accepted');
  assert.match(progress,/seenCursors\.has\(nextCursor\)[\s\S]*?pageCount\s*>=\s*1000/,'repeated and excessive cursors fail closed');
  assert.match(progress,/if\s*\(!isCurrent\(\)\)\s*return null[\s\S]*?await request\(pagePath\)[\s\S]*?if\s*\(!isCurrent\(\)\)\s*return null/,'stale context stops pagination before and after each request');
  assert.match(demo,/fetchCustomerIntakeProgressSnapshot\(\{[\s\S]*?isCurrent,[\s\S]*?canAccess:/,'the Customer 360 reader supplies the active client and authorization context guard');
  assert.match(demo,/fetchCustomerIntakeProgressSnapshot\(\{[\s\S]*?belongsToClient:customerRecordsBelongToClient/,'Customer 360 supplies the API scope validator for the selected client');
  assert.match(demo,/const current=\(\)=>actor===localApiDemoActor\(\)&&clientId===localCustomerWorkspace\.clientId[\s\S]*?isRequestContextCurrent\(localCustomerRequestContext,requestContextVersion\)[\s\S]*?const isCurrent=\(\)=>request===localCustomerIntakeProgressRequest&&current\(\)/,'late reads cannot repopulate a different client, agency, actor, authorization context, or pre-mutation state');
  assert.match(progress,/if\s*\(!canAccess\(key\)\)\s*\{\s*records\[key\]\s*=\s*\{\s*status:\s*'restricted'/,'permission denial is distinct from an empty relationship');
  assert.match(progress,/requiredTotal:\s*required\.length[\s\S]*?readyToCreateClaim:\s*byId\.property\.status\s*===\s*'complete'\s*&&\s*byId\.policyholder\.status\s*===\s*'complete'/,'manual claim readiness requires property and policyholder while policy and mortgage stay optional');
  assert.match(demo,/renderLocalCustomerIntakeProgress\(\)/,'Customer profile renders the progress guide');
  assert.match(demo,/data-customer-intake-step/,'steps have explicit navigation controls');
  assert.match(demo,/data-customer-intake-retry/,'failed checks expose a retry control');
  assert.match(demo,/customer-intake-policyholders/,'the policyholder step targets its corresponding relationship section');
  assert.match(demo,/function invalidateLocalCustomerRelationReadModels\(context,[\s\S]*?invalidateLocalCustomerIntakeProgress\(\)/,'property, policy, and claim mutations invalidate progress');
  assert.match(demo,/async function saveLocalPolicyholderForm\(form\)[\s\S]*?affectsClaims:true,affectsPolicyholders:true/,'policyholder create/edit refreshes progress and active claim choices through the shared mutation invalidator');
  assert.match(demo,/function invalidateCustomerMortgageProjectionAfterMutation\(context,[\s\S]*?\)[\s\S]*?invalidateLocalCustomerIntakeProgress\(\)/,'mortgage mutations refresh progress');
  assert.match(demo,/ocs:capabilities-updated[\s\S]*?invalidateLocalCustomerIntakeProgress\(\)/,'authorization changes clear the cached progress immediately');
  assert.match(permissionState,/if \(accessPolicy\?\.mortgageVisibility !== 'visible'\)[\s\S]*?customer\.intakeProgress = \{ \.\.\.customer\.intakeProgress, status: 'idle', records: null, error: '' \}/,'mortgage visibility revocation clears cached counts');
});

test('bootstrap keeps first-run onboarding lightweight and provides an accessible retry on app load failure',()=>{
  assert.match(html,/src="\/src\/bootstrap\.js"/);
  const bootstrap=readFileSync(resolve(root,'src/demo-bootstrap.js'),'utf8');
  assert.match(bootstrap,/const loadedApp = await import\('\.\/full-demo\.js'\);\s*await loadedApp\.fullDemoReady/);
  assert.doesNotMatch(bootstrap,/portal-preview-i18n/,'the first-run bootstrap does not download the full locale runtime');
  assert.doesNotMatch(bootstrap,/import\s+[^;]*from\s+['"]\.\/portal-preview-i18n\.js['"]/,'the first-run bootstrap does not statically load the application-wide translator');
  assert.match(bootstrap,/if \(hasStoredAgency\(\)\) void startApplication\(\);\s*else void prepareFirstRunOnboarding\(\)/,'returning demo agencies load their workspace while a first visit opens the lightweight onboarding');
  assert.match(bootstrap,/navigator\.languages[\s\S]*preferredDemoLanguage\(window\.localStorage, deviceLanguages[\s\S]*catch[\s\S]*preferredDemoLanguage\(null, deviceLanguages\)/,'startup negotiates supported device locales and falls back safely when storage is unavailable');
  assert.match(bootstrap,/appShell\.inert = true/);
  assert.match(bootstrap,/role', 'status'/);
  assert.match(bootstrap,/retry\.addEventListener\('click', \(\) => void startApplication\(\)\)/);
});

test('approved Assistant document generation stays an explicit reviewer action in private quarantine',()=>{
  assert.match(demo,/selected\.actionType==='ai_proposal'&&selected\.preview\?\.actionScope==='documentGeneration'&&selected\.status==='approved'/);
  assert.match(demo,/localApprovals\.reviewerMode&&state\.roleDemo==='Admin'/);
  assert.match(demo,/askConfirmation\([^\n]*quarantine[\s\S]*?persistApprovedAiDocument\(item\)/);
  const apply=demo.slice(demo.indexOf('async function persistApprovedAiDocument'),demo.indexOf('\nfunction preparePortalDeliveryReviewDecision'));
  assert.match(apply,/\/v1\/claims\/\$\{encodeURIComponent\(item\.claimId\)\}\/document-template-artifacts\/\$\{encodeURIComponent\(item\.preview\.documentTemplateDraftId\)\}/);
  assert.match(apply,/approvalId:item\.id/);
  assert.match(apply,/if-match.*item\.version/);
  assert.match(apply,/idempotency-key/);
  assert.match(apply,/invalidateLocalDocumentReadModels\(null,item\.claimId\)/);
  assert.match(demo,/openLocalImportedClaim\(selected\.claimId,'documents'\)/);
  const route=readFileSync(resolve(root,'server/app.js'),'utf8');
  const handler=route.slice(route.indexOf("app.post('/v1/claims/:claimId/document-template-artifacts/:draftId'"),route.indexOf("const automationRuleProjection",route.indexOf("app.post('/v1/claims/:claimId/document-template-artifacts/:draftId'")));
  assert.match(handler,/current\.status!=='approved'/);
  assert.match(handler,/resolveDocumentGenerationPreview/);
  assert.match(handler,/classification,scan_status,status,visibility/);
  assert.match(handler,/externalServices:false/);
});
