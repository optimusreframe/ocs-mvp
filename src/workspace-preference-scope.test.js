import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dashboardPriorityViewScope } from './dashboard-priority-views.js';
import { synchronizeWorkspacePreferenceScope, workspacePreferenceScopeForSession } from './workspace-preference-scope.js';

const demoSource = readFileSync(fileURLToPath(new URL('./full-demo.js', import.meta.url)), 'utf8');

test('workspace preferences save and restore independently by agency, actor, and role', () => {
  const state = { moduleFilters: { claims: 'open' }, moduleSorts: { customer: 'oldest' }, moduleGroups: { customdata: 2 }, activeDataTable: 'Policies', claimSort: 'desc', phoneFilters: { activity: 'sms', owner: 'Jordan Rivera', date: 'today', query: 'claim-1' }, calendarOffset: 2, signatureStatusFilter: 'waiting', signatureProviderFilter: 'OCS', uiLanguage: 'es', activeEmail: 'Synthetic thread', emailFolder: 'Archived', selectedMailbox: 'claims@example.invalid' };
  const admin = dashboardPriorityViewScope({ agencyId: 'agency-a', actor: 'actor-a', role: 'Admin' });
  const otherTenant = dashboardPriorityViewScope({ agencyId: 'agency-b', actor: 'actor-a', role: 'Admin' });
  const otherRole = dashboardPriorityViewScope({ agencyId: 'agency-a', actor: 'actor-a', role: 'Adjuster' });
  let active = synchronizeWorkspacePreferenceScope(state, admin, '', { adoptLegacy: true });
  active = synchronizeWorkspacePreferenceScope(state, otherTenant, active);
  assert.deepEqual(state.moduleFilters, {});
  state.moduleFilters.tasks = 'urgent';
  active = synchronizeWorkspacePreferenceScope(state, admin, active);
  assert.deepEqual(state.moduleFilters, { claims: 'open' });
  assert.equal(state.activeDataTable, 'Policies');
  assert.equal(state.claimSort, 'desc');
  assert.deepEqual(state.phoneFilters, { activity: 'sms', owner: 'Jordan Rivera', date: 'today', query: 'claim-1' });
  assert.equal(state.calendarOffset, 2);
  assert.equal(state.signatureStatusFilter, 'waiting');
  assert.equal(state.signatureProviderFilter, 'OCS');
  assert.equal(state.uiLanguage, 'es');
  assert.equal(state.activeEmail, 'Synthetic thread');
  assert.equal(state.emailFolder, 'Archived');
  active = synchronizeWorkspacePreferenceScope(state, otherRole, active);
  assert.deepEqual(state.moduleSorts, {});
});

test('preference state fails closed for malformed map values', () => {
  const state = { workspacePreferencesByScope: { scope: { moduleFilters: { query: 4, ok: 'open' }, moduleSorts: { bad: 'sideways', good: 'desc' }, moduleGroups: { bad: -1, good: 2 }, activeDataTable: 'Claims', claimSort: 'bad', phoneFilters: { activity: 'telnet', owner: 'outsider', date: 'forever', query: 4 }, calendarOffset: 999, signatureStatusFilter: 'forged', signatureProviderFilter: 'real-provider', uiLanguage: 'fr', activeEmail: 9, emailFolder: 'forged-folder', selectedMailbox: 'someone@example.com' } } };
  synchronizeWorkspacePreferenceScope(state, 'scope');
  assert.deepEqual(state.moduleFilters, { ok: 'open' });
  assert.deepEqual(state.moduleSorts, { good: 'desc' });
  assert.deepEqual(state.moduleGroups, { good: 2 });
  assert.equal(state.claimSort, '');
  assert.deepEqual(state.phoneFilters, { activity: 'all', owner: 'all', date: 'all', query: '' });
  assert.equal(state.calendarOffset, 0);
  assert.equal(state.signatureStatusFilter, 'all');
  assert.equal(state.signatureProviderFilter, 'all');
  assert.equal(state.uiLanguage, 'en');
  assert.equal(state.activeEmail, '');
  assert.equal(state.emailFolder, 'Inbox');
  assert.equal(state.selectedMailbox, 'claims@example.invalid');
});

test('all visible email folders survive scoped preference save and restore', () => {
  for (const emailFolder of ['Inbox', 'Starred', 'Sent', 'Drafts', 'Needs matching', 'Unrelated emails', 'Archived']) {
    const scope = `agency-a:actor-a:Admin:${emailFolder}`;
    const state = { emailFolder };
    synchronizeWorkspacePreferenceScope(state, scope, '', { adoptLegacy: true });
    assert.equal(state.emailFolder, emailFolder, `${emailFolder} remains selected after save`);
    const restored = { workspacePreferencesByScope: state.workspacePreferencesByScope };
    synchronizeWorkspacePreferenceScope(restored, scope);
    assert.equal(restored.emailFolder, emailFolder, `${emailFolder} remains selected after reload`);
  }
});

test('auth bootstrap restores both demo and verified staff preference buckets', () => {
  const state = {
    emailFolder: 'Inbox',
    workspacePreferencesByScope: {
      pending: { emailFolder: 'Inbox' },
      demo: { emailFolder: 'Unrelated emails' },
    },
  };
  const pendingScope = synchronizeWorkspacePreferenceScope(state, 'pending');
  assert.equal(state.emailFolder, 'Inbox');
  synchronizeWorkspacePreferenceScope(state, 'demo', pendingScope);
  assert.equal(state.emailFolder, 'Unrelated emails');

  const boot = demoSource.slice(demoSource.indexOf('function bootStaffAuthSession()'));
  assert.match(boot, /await staffAuthSession\.inspect\(\);\s*if \(\['demo','workspace-unavailable'\]\.includes\(staffAuthSession\.snapshot\.mode\)\) \{\s*syncWorkspacePreferenceScope\(\);\s*render\(\);/);
});

test('legacy preferences can be adopted only by the caller-authorized demo scope', () => {
  const scope = dashboardPriorityViewScope({ agencyId: 'demo', actor: 'demo-admin', role: 'Admin' });
  const state = { moduleFilters: { claims: 'open' } };
  synchronizeWorkspacePreferenceScope(state, scope, '', { adoptLegacy: true });
  assert.deepEqual(state.workspacePreferencesByScope[scope].moduleFilters, { claims: 'open' });
  const tenant = {};
  synchronizeWorkspacePreferenceScope(tenant, dashboardPriorityViewScope({ agencyId: 'tenant', actor: 'staff', role: 'Admin' }), '', { adoptLegacy: false });
  assert.deepEqual(tenant.moduleFilters, {});
});

test('saving again in the same scope persists current preference changes for reload', () => {
  const scope = dashboardPriorityViewScope({ agencyId: 'agency-a', actor: 'actor-a', role: 'Admin' });
  const state = {};
  let active = synchronizeWorkspacePreferenceScope(state, scope);
  state.moduleFilters.claims = 'open';
  active = synchronizeWorkspacePreferenceScope(state, scope, active);
  const restored = { workspacePreferencesByScope: state.workspacePreferencesByScope };
  synchronizeWorkspacePreferenceScope(restored, scope);
  assert.deepEqual(restored.moduleFilters, { claims: 'open' });
});

test('render switches preference buckets with the active actor and role scope', () => {
  assert.match(demoSource, /function syncWorkspacePreferenceScope\(\)/);
  assert.match(demoSource, /synchronizeWorkspacePreferenceScope\(state,currentLocalDashboardPriorityViewScope\(\),localWorkspacePreferenceScope,\{adoptLegacy:!staffAuthSession\.snapshot\.selectedAgency\?\.agencyId&&state\.roleDemo==='Admin'/);
  assert.match(demoSource, /defaultLanguage:\(navigator\.language\|\|'en'\)\.toLowerCase\(\)\.startsWith\('es'\)\?'es':'en'/);
  assert.match(demoSource, /syncWorkspacePreferenceScope\(\);/);
  assert.match(demoSource, /workspacePreferencesByScope: \{\}/);
});

test('preference scope includes filters, sort, groups, table selection, and claim sort', () => {
  assert.match(demoSource, /moduleFilters: \{\}/);
  assert.match(demoSource, /moduleSorts: \{\}/);
  assert.match(demoSource, /moduleGroups: \{\}/);
  assert.match(demoSource, /activeDataTable: ''/);
  assert.match(demoSource, /claimSort: ''/);
  assert.match(demoSource, /phoneFilters: \{ activity: 'all', owner: 'all', date: 'all', query: '' \}/);
  assert.match(demoSource, /calendarOffset: 0/);
  assert.match(demoSource, /signatureStatusFilter: 'all'/);
  assert.match(demoSource, /signatureProviderFilter: 'all'/);
  assert.match(demoSource, /activeEmail: ''/);
  assert.match(demoSource, /emailFolder: 'Inbox'/);
  assert.match(demoSource, /selectedMailbox: 'claims@example\.invalid'/);
  assert.match(demoSource, /const DEMO_STORAGE_KEYS = \[STORE_KEY,/);
  assert.match(demoSource, /clearDemoStateStorage\(storage, DEMO_STORAGE_KEYS\)/);
});

test('device language is the default for new scopes while an existing user choice stays scoped', () => {
  assert.match(demoSource, /defaultLanguage:\(navigator\.language\|\|'en'\)\.toLowerCase\(\)\.startsWith\('es'\)\?'es':'en'/);
  assert.match(demoSource, /preferenceScope!==currentLocalDashboardPriorityViewScope\(\)/);
  assert.match(demoSource, /state\.uiLanguage=normalizePortalLanguage\(language\);save\(\);if\(renderInterface\)\{render\(\)/);
});

const staffAuth=(agencyId='agency-a',membershipId='member-a',role='assistant')=>({mode:'workspace-unavailable',selectedAgency:{agencyId,membershipId,role}});
test('authenticated preference identity uses agency/member/role independently from empty demo actor',()=>{
 const source=staffAuth(),scope=workspacePreferenceScopeForSession(source,{actor:'',role:'Adjuster',agencyId:'demo'});assert.deepEqual(JSON.parse(scope),['agency-a','staff:member-a','assistant']);
 assert.notEqual(scope,workspacePreferenceScopeForSession(staffAuth('agency-b')));assert.notEqual(scope,workspacePreferenceScopeForSession(staffAuth('agency-a','member-b')));assert.notEqual(scope,workspacePreferenceScopeForSession(staffAuth('agency-a','member-a','adjuster')));
 assert.notEqual(scope,workspacePreferenceScopeForSession({mode:'demo'},{actor:'member-a',role:'assistant',agencyId:'agency-a'}));
});
test('invalid or unsigned preference identity never falls back to a demo principal',()=>{for(const auth of[{mode:'signed-out'},{mode:'pending'},{mode:'workspace-unavailable',selectedAgency:{agencyId:'agency-a',role:'assistant'}}])assert.equal(workspacePreferenceScopeForSession(auth,{actor:'admin-a',role:'Admin',agencyId:'agency-a'}),'');assert.equal(workspacePreferenceScopeForSession({mode:'demo'},{actor:'admin-a',role:'Admin',agencyId:'demo'}),dashboardPriorityViewScope({actor:'admin-a',role:'Admin',agencyId:'demo'}))});
test('authenticated language choice survives reload and does not bleed to another member or role',()=>{const a=workspacePreferenceScopeForSession(staffAuth()),b=workspacePreferenceScopeForSession(staffAuth('agency-a','member-b')),state={};let active=synchronizeWorkspacePreferenceScope(state,a);state.uiLanguage='es';active=synchronizeWorkspacePreferenceScope(state,a,active);const reload=JSON.parse(JSON.stringify(state));synchronizeWorkspacePreferenceScope(reload,a);assert.equal(reload.uiLanguage,'es');active=synchronizeWorkspacePreferenceScope(state,b,active);assert.equal(state.uiLanguage,'en');active=synchronizeWorkspacePreferenceScope(state,a,active);assert.equal(state.uiLanguage,'es')});
test('actual interface language delegate initializes a cold authenticated scope before persisting the choice',async()=>{
 const start=demoSource.indexOf('async function changeDemoInterfaceLanguage('),end=demoSource.indexOf('\nasync function changePortalPreviewLanguage(',start),code=demoSource.slice(start,end).replaceAll('import.meta.env.DEV','false');const auth=staffAuth(),state={uiLanguage:'en'},scope=workspacePreferenceScopeForSession(auth);let active='',renders=0;
 const sync=()=>active=synchronizeWorkspacePreferenceScope(state,scope,active),doc={querySelectorAll:()=>[],querySelector:()=>null},options={state,document:doc,currentLocalDashboardPriorityViewScope:()=>scope,syncWorkspacePreferenceScope:sync,loadPortalPreviewTranslations:async()=>{},normalizePortalLanguage:language=>language==='es'?'es':'en',save:sync,render(){renders++;sync()},toast(){}};
 const factory=script=>new Function(...Object.keys(options),`let interfaceLanguageChangeRequest=0;${script};return changeDemoInterfaceLanguage`)(...Object.values(options));
 const old=factory(code.replace('syncWorkspacePreferenceScope();const request=','const request='));await old('es');assert.equal(state.uiLanguage,'en','pre-fix cold save discards the requested language');active='';delete state.workspacePreferencesByScope;await factory(code)('es');assert.equal(state.uiLanguage,'es');assert.equal(state.workspacePreferencesByScope[scope].uiLanguage,'es');assert.equal(renders,2);
 assert.match(demoSource,/\['demo','workspace-unavailable'\]\.includes\(staffAuthSession\.snapshot\.mode\)/);
});

test('actual authenticated language delegate changes preference and document language without global render or toast',async()=>{
 const start=demoSource.indexOf('async function changeDemoInterfaceLanguage('),end=demoSource.indexOf('\nasync function changePortalPreviewLanguage(',start),code=demoSource.slice(start,end).replaceAll('import.meta.env.DEV','false'),state={uiLanguage:'en'},scope=workspacePreferenceScopeForSession(staffAuth());let active='',renders=0,toasts=0;const sync=()=>active=synchronizeWorkspacePreferenceScope(state,scope,active),document={documentElement:{lang:'en'},querySelectorAll:()=>[]},options={state,document,syncWorkspacePreferenceScope:sync,currentLocalDashboardPriorityViewScope:()=>scope,loadPortalPreviewTranslations:async()=>{},normalizePortalLanguage:x=>x==='es'?'es':'en',save:sync,render(){renders++},toast(){toasts++}};
 const change=new Function(...Object.keys(options),`let interfaceLanguageChangeRequest=0;${code};return changeDemoInterfaceLanguage`)(...Object.values(options));await change('es',{renderInterface:false});assert.equal(state.uiLanguage,'es');assert.equal(document.documentElement.lang,'es');assert.equal(renders,0);assert.equal(toasts,0);assert.equal(state.workspacePreferencesByScope[scope].uiLanguage,'es');
});
