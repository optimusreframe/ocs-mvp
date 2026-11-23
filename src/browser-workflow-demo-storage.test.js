import assert from 'node:assert/strict';
import test from 'node:test';
import {
  commitAutomationBrowserDemoSnapshot,
  commitWorkflowBrowserDemoSnapshot,
  readAutomationBrowserDemo, readWorkflowBrowserDemo,
  resetAutomationBrowserDemo, resetWorkflowBrowserDemo,
  writeAutomationBrowserDemo, writeWorkflowBrowserDemo,
} from './browser-workflow-demo-storage.js';
import { createAutomationBrowserVersionSnapshot, transitionAutomationBrowserRule } from './automation-browser-form.js';
import { decideAutomationReviewProposal, previewAutomationRule } from './automation-run-engine.js';

function storage(key, initial = null) {
  const values = new Map(initial === null ? [] : [[key, initial]]);
  return { getItem: name => values.get(name) ?? null, setItem: (name, value) => values.set(name, value), removeItem: name => values.delete(name) };
}

const rule = id => ({ id, name: `Demo rule ${id}`, trigger: 'claim.created', conditions: [{ field: 'stage', operator: 'eq', value: 'intake' }], actions: [{ type: 'create_task_draft', title: 'Review demo claim', priority: 'normal' }], status: 'draft', version: 1, createdAt: 10, updatedAt: 10 });
const automationSnapshot = id => ({ items: [rule(id)], versions: [], runs: [], proposals: [] });
const workflow = id => ({ id, name: `Demo workflow ${id}`, initialStage: 'intake', stages: [{ key: 'intake', label: 'Intake' }, { key: 'review', label: 'Review' }], transitions: [{ key: 'to_review', from: 'intake', to: 'review', requiredDocumentTypes: [] }], status: 'draft', version: 1, createdAt: 10, updatedAt: 10 });
const workflowSnapshot = id => ({ items: [workflow(id)], versions: [] });

test('automation and workflow snapshots persist independently by agency', () => {
  const automations = storage('ocs.automation.browser-demo.v1');
  writeAutomationBrowserDemo(automations, 'agency-a', automationSnapshot('rule-a'));
  writeAutomationBrowserDemo(automations, 'agency-b', automationSnapshot('rule-b'));
  assert.equal(readAutomationBrowserDemo(automations, 'agency-a').items[0].id, 'rule-a');
  assert.equal(readAutomationBrowserDemo(automations, 'agency-b').items[0].id, 'rule-b');
  assert.deepEqual(readAutomationBrowserDemo(automations, 'agency-c').items, []);

  const workflows = storage('ocs.workflow.browser-demo.v1');
  writeWorkflowBrowserDemo(workflows, 'agency-a', workflowSnapshot('workflow-a'));
  writeWorkflowBrowserDemo(workflows, 'agency-b', workflowSnapshot('workflow-b'));
  assert.equal(readWorkflowBrowserDemo(workflows, 'agency-a').items[0].id, 'workflow-a');
  assert.equal(readWorkflowBrowserDemo(workflows, 'agency-b').items[0].id, 'workflow-b');
  assert.deepEqual(readWorkflowBrowserDemo(workflows, 'agency-c').items, []);
});

test('unscoped legacy data is hidden and write-blocked until explicit reset', () => {
  const automationKey = 'ocs.automation.browser-demo.v1';
  const legacyAutomation = JSON.stringify(automationSnapshot('legacy').items);
  const automations = storage(automationKey, legacyAutomation);
  assert.equal(readAutomationBrowserDemo(automations, 'agency-a').legacy, true);
  assert.throws(() => writeAutomationBrowserDemo(automations, 'agency-a', automationSnapshot('new')), /restablece el almacenamiento/);
  assert.equal(automations.getItem(automationKey), legacyAutomation);
  resetAutomationBrowserDemo(automations, 'agency-a');
  assert.equal(readAutomationBrowserDemo(automations, 'agency-a').legacy, false);

  const workflowKey = 'ocs.workflow.browser-demo.v1';
  const legacyWorkflow = JSON.stringify(workflowSnapshot('legacy'));
  const workflows = storage(workflowKey, legacyWorkflow);
  assert.equal(readWorkflowBrowserDemo(workflows, 'agency-a').legacy, true);
  assert.throws(() => writeWorkflowBrowserDemo(workflows, 'agency-a', workflowSnapshot('new')), /restablece el almacenamiento/);
  assert.equal(workflows.getItem(workflowKey), legacyWorkflow);
  resetWorkflowBrowserDemo(workflows, 'agency-a');
  assert.equal(readWorkflowBrowserDemo(workflows, 'agency-a').legacy, false);
});

test('reset deletes only current agency records and preserves the other agency bucket', () => {
  const automations = storage('ocs.automation.browser-demo.v1');
  writeAutomationBrowserDemo(automations, 'agency-a', automationSnapshot('a'));
  writeAutomationBrowserDemo(automations, 'agency-b', automationSnapshot('b'));
  resetAutomationBrowserDemo(automations, 'agency-a');
  assert.deepEqual(readAutomationBrowserDemo(automations, 'agency-a').items, []);
  assert.equal(readAutomationBrowserDemo(automations, 'agency-b').items[0].id, 'b');

  const workflows = storage('ocs.workflow.browser-demo.v1');
  writeWorkflowBrowserDemo(workflows, 'agency-a', workflowSnapshot('a'));
  writeWorkflowBrowserDemo(workflows, 'agency-b', workflowSnapshot('b'));
  resetWorkflowBrowserDemo(workflows, 'agency-a');
  assert.deepEqual(readWorkflowBrowserDemo(workflows, 'agency-a').items, []);
  assert.equal(readWorkflowBrowserDemo(workflows, 'agency-b').items[0].id, 'b');
});

test('corrupt collections fail closed and reject invalid or duplicate entity IDs', () => {
  const automationKey = 'ocs.automation.browser-demo.v1';
  const corrupted = storage(automationKey, JSON.stringify({ version: 2, byAgency: { 'agency-a': { items: [rule('good'), { ...rule('bad'), status: 'sent' }], versions: [], runs: [], proposals: [] } } }));
  assert.equal(readAutomationBrowserDemo(corrupted, 'agency-a').invalid, true);
  assert.deepEqual(readAutomationBrowserDemo(corrupted, 'agency-a').items, []);
  assert.throws(() => writeAutomationBrowserDemo(storage(automationKey), 'agency-a', { ...automationSnapshot('same'), items: [rule('same'), rule('same')] }), /valid agency-scoped/);

  const workflowKey = 'ocs.workflow.browser-demo.v1';
  const malformed = storage(workflowKey, JSON.stringify({ version: 2, byAgency: { 'agency-a': { items: [{ ...workflow('bad'), initialStage: 'missing' }], versions: [] } } }));
  assert.equal(readWorkflowBrowserDemo(malformed, 'agency-a').invalid, true);
  assert.deepEqual(readWorkflowBrowserDemo(malformed, 'agency-a').items, []);
  assert.throws(() => writeWorkflowBrowserDemo(storage(workflowKey), 'agency-a', { ...workflowSnapshot('same'), items: [workflow('same'), workflow('same')] }), /valid agency-scoped/);
});

test('automation simulation history and human-review proposals round-trip through strict validation', () => {
  const store = storage('ocs.automation.browser-demo.v1');
  const draft = rule('rule-roundtrip');
  const transition = transitionAutomationBrowserRule(draft, 'active', { id: 'version-active', now: 20 });
  const simulation = previewAutomationRule(transition.rule, { runId: 'run-roundtrip', now: 30 });
  const approvedProposal = decideAutomationReviewProposal(simulation.proposals[0], 'approve', 40);
  const snapshot = {
    items: [transition.rule],
    versions: [transition.snapshot, createAutomationBrowserVersionSnapshot(transition.rule, { id: 'version-copy', createdAt: 30, reason: 'copy' })],
    runs: [simulation.run],
    proposals: [approvedProposal],
  };
  writeAutomationBrowserDemo(store, 'agency-a', snapshot);
  assert.deepEqual(readAutomationBrowserDemo(store, 'agency-a'), { ...snapshot, legacy: false, invalid: false });
});

test('automation snapshot keeps every confirmed collection after persistence failure', () => {
  const current = automationSnapshot('before');
  const next = automationSnapshot('after');
  const failed = commitAutomationBrowserDemoSnapshot(current, next, () => false);
  assert.equal(failed.snapshot, current);
  assert.equal(failed.persisted, false);
  const saved = commitAutomationBrowserDemoSnapshot(current, next, value => value === next);
  assert.equal(saved.snapshot, next);
  assert.equal(saved.persisted, true);
  const malformed = { ...next, runs: [{ id: 'invalid-run' }] };
  const rejected = commitAutomationBrowserDemoSnapshot(current, malformed, () => assert.fail('invalid snapshots must not reach persistence'));
  assert.equal(rejected.snapshot, current);
  assert.equal(rejected.persisted, false);
});

test('published workflow versions round-trip through strict validation', () => {
  const store = storage('ocs.workflow.browser-demo.v1');
  const item = workflow('published-workflow');
  item.status = 'published';
  item.version = 2;
  const snapshot = { items: [item], versions: [{ id: 'published-version-2', workflowId: item.id, name: item.name, version: 2, stages: item.stages, transitions: item.transitions, initialStage: item.initialStage, createdAt: 20 }] };
  writeWorkflowBrowserDemo(store, 'agency-a', snapshot);
  assert.deepEqual(readWorkflowBrowserDemo(store, 'agency-a'), { ...snapshot, legacy: false, invalid: false });
});

test('workflow snapshot stays confirmed when persistence fails', () => {
  const current = workflowSnapshot('before');
  const next = workflowSnapshot('after');
  const result = commitWorkflowBrowserDemoSnapshot(current, next, () => false);
  assert.equal(result.snapshot, current);
  assert.equal(result.persisted, false);
});

test('workflow snapshot commits only after successful persistence', () => {
  const current = workflowSnapshot('before');
  const next = workflowSnapshot('after');
  const result = commitWorkflowBrowserDemoSnapshot(current, next, value => value === next);
  assert.equal(result.snapshot, next);
  assert.equal(result.persisted, true);
});
