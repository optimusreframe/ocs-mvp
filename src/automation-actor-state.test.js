import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { clearAutomationActorState, clearAutomationContextState, denyAutomationWorkspaceAccess } from './automation-actor-state.js';

test('actor change clears API-backed automation records before the next actor renders', () => {
  const workspace = {
    actor: 'tenant-a-admin',
    items: [{ id: 'rule-a' }],
    preview: { claimId: 'claim-a' },
    previewRuns: [{ id: 'run-a' }],
    scheduledActions: [{ id: 'schedule-a' }],
    scheduledBusy: 'schedule-a',
    scheduledCancelRetries: { 'schedule-a': { idempotencyKey: 'synthetic-retry-key' } },
    scheduledCancelErrors: { 'schedule-a': 'uncertain' },
    scheduledHistoryById: { 'schedule-a': [{ eventType: 'leased' }] },
    scheduledHistoryBusy: 'schedule-a',
    scheduledMetrics: { queued: 3 },
    versionsByRule: { 'rule-a': { items: [{ version: 1 }] } },
    loading: true,
    scheduledLoading: true,
    scheduledLoadingStatus: 'queued',
    scheduledErrorAppend: true,
    browserItems: [{ id: 'local-demo-rule' }],
    browserDemo: true,
  };

  assert.equal(clearAutomationActorState(workspace, 'tenant-b-admin'), true);
  assert.equal(workspace.actor, '');
  assert.deepEqual(workspace.items, []);
  assert.equal(workspace.preview, null);
  assert.deepEqual(workspace.previewRuns, []);
  assert.deepEqual(workspace.scheduledActions, []);
  assert.equal(workspace.scheduledBusy, '');
  assert.deepEqual(workspace.scheduledCancelRetries, {});
  assert.deepEqual(workspace.scheduledCancelErrors, {});
  assert.deepEqual(workspace.scheduledHistoryById, {});
  assert.equal(workspace.scheduledHistoryBusy, '');
  assert.equal(workspace.scheduledMetrics, null);
  assert.deepEqual(workspace.versionsByRule, {});
  assert.equal(workspace.scopeReloadPending, true);
  assert.equal(workspace.loading, false, 'a prior actor no longer owns the loading state');
  assert.equal(workspace.scheduledLoading, false);
  assert.equal(workspace.scheduledLoadingStatus, '');
  assert.equal(workspace.scheduledErrorAppend, false);
  assert.equal(workspace.previewRunsRequest, 1);
  assert.equal(workspace.browserDemo, true, 'browser-only synthetic demo mode is not an API snapshot');
  assert.deepEqual(workspace.browserItems, [{ id: 'local-demo-rule' }]);
});

test('same actor and unbound workspace keep their current state', () => {
  const bound = { actor: 'tenant-a-admin', items: [{ id: 'rule-a' }] };
  assert.equal(clearAutomationActorState(bound, 'tenant-a-admin'), false);
  assert.deepEqual(bound.items, [{ id: 'rule-a' }]);

  const unbound = { actor: '', items: [] };
  assert.equal(clearAutomationActorState(unbound, 'tenant-a-admin'), false);
  assert.equal(unbound.scopeReloadPending, undefined);
});

test('agency or capability change clears API automation snapshots and fences every in-flight reader', () => {
  const workspace = {
    actor: 'admin-a', context: 'agency-a|admin-a', items: [{ id: 'rule-a' }], preview: { claimId: 'claim-a' },
    previewRuns: [{ id: 'run-a' }], scheduledActions: [{ id: 'scheduled-a' }], scheduledHistoryById: { x: ['private'] },
    scheduledCancelRetries: { x: { idempotencyKey: 'synthetic-retry-key' } }, scheduledCancelErrors: { x: 'uncertain' },
    scheduledMetrics: { queued: 1 }, versionsByRule: { x: { items: ['private'] } }, loading: true,
    previewRunsLoading: true, scheduledLoading: true, scheduledMetricsLoading: true,
  };

  assert.equal(clearAutomationContextState(workspace, 'agency-b|admin-a'), true);
  assert.equal(workspace.context, 'agency-b|admin-a');
  assert.deepEqual(workspace.items, []);
  assert.equal(workspace.preview, null);
  assert.deepEqual(workspace.previewRuns, []);
  assert.deepEqual(workspace.scheduledActions, []);
  assert.deepEqual(workspace.scheduledCancelRetries, {});
  assert.deepEqual(workspace.scheduledCancelErrors, {});
  assert.deepEqual(workspace.scheduledHistoryById, {});
  assert.equal(workspace.scheduledMetrics, null);
  assert.deepEqual(workspace.versionsByRule, {});
  assert.equal(workspace.loading, false);
  assert.equal(workspace.previewRunsLoading, false);
  assert.equal(workspace.scheduledLoading, false);
  assert.equal(workspace.scheduledMetricsLoading, false);
  assert.equal(workspace.scopeReloadPending, true);
  assert.equal(workspace.previewRunsRequest, 1);
  assert.equal(workspace.scheduledRequest, 1);
  assert.equal(workspace.metricsRequest, 1);
  assert.equal(workspace.historyRequest, 1);
  assert.equal(workspace.versionsRequest, 1);
  assert.equal(clearAutomationContextState(workspace, 'agency-b|admin-a'), false);
});

test('API-backed automation reads compare the current agency context after awaiting responses', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /function localAutomationContext\(\)\{return `\$\{localApiDemoActor\(\)\}\|\$\{state\.roleDemo\}\|\$\{staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID\}/);
  assert.match(source, /clearAutomationContextState\(localAutomationWorkspace,context\)/);
  for (const marker of [
    'localAutomationWorkspace.previewRunsRequest', 'localAutomationWorkspace.scheduledRequest',
    'localAutomationWorkspace.metricsRequest', 'localAutomationWorkspace.historyRequest',
    'localAutomationWorkspace.versionsRequest',
  ]) assert.match(source, new RegExp(`request!==${marker}\\|\\|localApiDemoActor\\(\\)!==actor\\|\\|context!==localAutomationContext\\(\\)`));
  assert.match(source, /if\(localApiDemoActor\(\)!==actor\|\|context!==localAutomationContext\(\)\)return;localAutomationWorkspace\.items=/);
});

test('automation mutation responses cannot overwrite another agency workspace', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  for (const [start, end] of [
    ['async function cancelLocalAutomationScheduledAction', 'async function loadLocalAutomationScheduledActions'],
    ['async function rollbackLocalAutomationRule', 'async function setLocalAutomationRuleStatus'],
    ['async function setLocalAutomationRuleStatus', 'async function archiveLocalAutomationRule'],
    ['async function previewLocalAutomationRule', 'async function createLocalAutomationApprovalDraft'],
    ['async function createLocalAutomationApprovalDraft', 'function readBrowserDemoWorkflows'],
  ]) {
    const operation = source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
    assert.match(operation, /context=localAutomationContext\(\)/, start);
    assert.match(operation, /context!==localAutomationContext\(\)/, start);
  }
  const editor = source.match(/form\.addEventListener\('submit',async event=>\{event\.preventDefault\(\);if\(!form\.reportValidity\(\)\)return;[\s\S]*?\n    workspace\.append\(form\);/)?.[0] || '';
  assert.match(editor, /context=localAutomationContext\(\),actor=localApiDemoActor\(\)/);
  assert.match(editor, /context!==localAutomationContext\(\)\|\|actor!==localApiDemoActor\(\)/);
});


test('current authorization denial clears volatile API and browser views and advances all response fences',()=>{
 const w={context:'a',actor:'admin-a',items:[{name:'private'}],editing:{name:'private'},proposalAttempts:{x:{}},preview:{private:true},versionsByRule:{x:{}},scheduledHistoryById:{x:[]},scheduledMetrics:{queued:7},browserDemo:true,browserItems:[{name:'local'}],browserDraft:{name:'local'},accessEpoch:8};
 assert.equal(denyAutomationWorkspaceAccess(w,'agency-a|admin-a',401),true);
 assert.equal(w.accessEpoch,9);assert.equal(w.accessDeniedOwner,'agency-a|admin-a');assert.equal(w.accessDeniedStatus,401);assert.equal(w.scopeReloadPending,false);assert.deepEqual(w.items,[]);assert.deepEqual(w.proposalAttempts,{});assert.deepEqual(w.versionsByRule,{});assert.deepEqual(w.scheduledHistoryById,{});assert.equal(w.scheduledMetrics,null);assert.equal(w.editing,null);assert.equal(w.preview,null);assert.equal(w.browserDemo,false);assert.deepEqual(w.browserItems,[]);assert.equal(w.browserDraft,null);
 for(const k of ['previewRunsRequest','scheduledRequest','metricsRequest','historyRequest','versionsRequest'])assert.equal(w[k],1);
 assert.equal(denyAutomationWorkspaceAccess(w,'agency-a|admin-a',403),true);assert.equal(w.accessEpoch,10);
});

test('conflicts, unavailable transport and internal errors do not manufacture an authority denial',()=>{
 for(const status of [0,404,409,412,429,500,503]){const w={items:['retained'],accessEpoch:3};assert.equal(denyAutomationWorkspaceAccess(w,'agency-a',status),false);assert.deepEqual(w,{items:['retained'],accessEpoch:3});}
});
