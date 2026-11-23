import test from 'node:test';
import assert from 'node:assert/strict';
import { automationBrowserActionLine, createAutomationBrowserVersionSnapshot, createAutomationDraftFromVersion, normalizeAutomationBrowserStorage, parseAutomationBrowserForm, transitionAutomationBrowserRule } from './automation-browser-form.js';

const knownFields = { 'claim.created': ['claimId', 'stage', 'lossType', 'region'], 'claim.stage_changed': ['claimId','fromStage','toStage'] };

test('automation form parses multiple AND conditions and task/approval proposals', () => {
  const result = parseAutomationBrowserForm({
    name: 'Intake review',
    trigger: 'claim.created',
    knownFields,
    conditionsText: 'lossType|in|water, wind\nregion|eq|FL',
    actionsText: 'task|high|Review new claim\napproval|email_draft|Prepare a welcome draft for human review',
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.value.conditions, [
    { field: 'lossType', operator: 'in', value: ['water', 'wind'] },
    { field: 'region', operator: 'eq', value: 'FL' },
  ]);
  assert.deepEqual(result.value.actions, [
    { type: 'create_task_draft', title: 'Review new claim', priority: 'high' },
    { type: 'request_human_approval', actionType: 'email_draft', summary: 'Prepare a welcome draft for human review' },
  ]);
});

test('automation form reports invalid fields, operators, proposals and empty collections by line', () => {
  const result = parseAutomationBrowserForm({
    name: 'Bad rule',
    trigger: 'claim.created',
    knownFields,
    conditionsText: 'unknown|near|value',
    actionsText: 'task|immediate|',
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.field === 'conditions' && error.line === 1));
  assert.ok(result.errors.some((error) => error.field === 'actions' && error.line === 1));
});

test('automation form converts multi-value not_in exclusions for phase fields',()=>{
  const parsed=parseAutomationBrowserForm({name:'Exclude terminal phases',trigger:'claim.stage_changed',knownFields,conditionsText:'toStage|not_in|closed, litigation',actionsText:'task|normal|Review stage change'});
  assert.equal(parsed.ok,true);
  assert.deepEqual(parsed.value.conditions,[{field:'toStage',operator:'not_in',value:['closed','litigation']}]);
});

test('AI proposal rows round-trip their configured scope without enabling execution', () => {
  const line = automationBrowserActionLine({ type: 'request_human_approval', actionType: 'ai_proposal', actionScope: 'internalTask', summary: 'Prepare a synthetic internal task for review' });
  assert.equal(line, 'approval|ai_proposal|internalTask|Prepare a synthetic internal task for review');
  const result = parseAutomationBrowserForm({ name: 'AI draft', trigger: 'claim.created', knownFields, conditionsText: 'stage|eq|intake', actionsText: line });
  assert.equal(result.ok, true);
  assert.equal(result.value.actions[0].actionScope, 'internalTask');
});

test('automation version restoration produces a validated independent draft', () => {
  const version = {
    name: 'Intake review', version: 3, trigger: 'claim.created',
    conditions: [{ field: 'stage', operator: 'eq', value: 'intake' }],
    actions: [{ type: 'create_task_draft', title: 'Review', priority: 'normal' }],
  };
  const draft = createAutomationDraftFromVersion(version, { id: 'automation-restored', now: 1800000000000, knownFields });
  assert.equal(draft.name, 'Intake review · borrador desde v3');
  assert.equal(draft.status, 'draft');
  assert.equal(draft.version, 1);
  assert.deepEqual(draft.conditions, version.conditions);
  assert.notEqual(draft.conditions[0], version.conditions[0]);
  assert.equal(createAutomationDraftFromVersion({ ...version, trigger: 'unsupported' }, { id: 'invalid', knownFields }), null);
});

test('automation localStorage accepts the former array shape and normalizes malformed collections', () => {
  const rule = { id: 'legacy-rule' };
  assert.deepEqual(normalizeAutomationBrowserStorage([rule]), { items: [rule], versions: [], runs: [], proposals: [] });
  assert.deepEqual(normalizeAutomationBrowserStorage({ items: [rule], versions: [{ version: 1 }] }), { items: [rule], versions: [{ version: 1 }], runs: [], proposals: [] });
  assert.deepEqual(normalizeAutomationBrowserStorage({ items: {}, versions: null, runs: {}, proposals: null }), { items: [], versions: [], runs: [], proposals: [] });
});

test('automation demo status lifecycle increments versions and snapshots each prior version', () => {
  const rule = { id: 'rule-demo', name: 'Intake review', trigger: 'claim.created', status: 'draft', version: 1, conditions: [{ field: 'lossType', operator: 'eq', value: 'water' }], actions: [{ type: 'create_task_draft', title: 'Review', priority: 'normal' }] };
  const activate = transitionAutomationBrowserRule(rule, 'active', { id: 'version-1', now: 100 });
  assert.equal(activate.rule.status, 'active');
  assert.equal(activate.rule.version, 2);
  assert.equal(activate.snapshot.status, 'draft');
  assert.equal(activate.snapshot.version, 1);
  assert.equal(activate.snapshot.reason, 'status:draft->active');
  assert.notEqual(activate.snapshot.conditions[0], rule.conditions[0]);
  assert.notEqual(activate.snapshot.actions[0], rule.actions[0]);

  const pause = transitionAutomationBrowserRule(activate.rule, 'paused', { id: 'version-2', now: 200 });
  assert.equal(pause.snapshot.status, 'active');
  assert.equal(pause.snapshot.version, 2);
  const archive = transitionAutomationBrowserRule(pause.rule, 'archived', { id: 'version-3', now: 300 });
  assert.equal(archive.snapshot.status, 'paused');
  const restore = transitionAutomationBrowserRule(archive.rule, 'draft', { id: 'version-4', now: 400 });
  assert.equal(restore.rule.status, 'draft');
  assert.equal(restore.rule.version, 5);
  assert.equal(restore.snapshot.status, 'archived');
  assert.equal(restore.snapshot.reason, 'status:archived->draft');
});

test('automation demo status lifecycle rejects unsupported and out-of-order transitions', () => {
  const rule = { id: 'rule-demo', name: 'Intake review', trigger: 'claim.created', status: 'draft', version: 1, conditions: [], actions: [] };
  assert.equal(transitionAutomationBrowserRule(rule, 'paused', { id: 'version-1', now: 100 }), null);
  assert.equal(transitionAutomationBrowserRule(rule, 'unknown', { id: 'version-2', now: 100 }), null);
  assert.equal(transitionAutomationBrowserRule({ ...rule, status: 'archived' }, 'active', { id: 'version-3', now: 100 }), null);
  assert.equal(transitionAutomationBrowserRule(rule, 'active', { id: '', now: 100 }), null);
  assert.equal(createAutomationBrowserVersionSnapshot({ ...rule, status: 'unknown' }, { id: 'version-4', createdAt: 100 }), null);
});

test('automation form requires collections, a supported trigger, and stays within condition/action limits', () => {
  const empty = parseAutomationBrowserForm({ name: 'Empty', trigger: 'unknown', knownFields, conditionsText: '', actionsText: '' });
  assert.ok(empty.errors.some((error) => error.field === 'trigger'));
  assert.ok(empty.errors.some((error) => error.field === 'conditions'));
  assert.ok(empty.errors.some((error) => error.field === 'actions'));

  const conditionsText = Array.from({ length: 21 }, (_, index) => `stage|eq|stage-${index}`).join('\n');
  const actionsText = Array.from({ length: 11 }, (_, index) => `task|normal|Task ${index + 1}`).join('\n');
  const limited = parseAutomationBrowserForm({ name: 'Many entries', trigger: 'claim.created', knownFields, conditionsText, actionsText });
  assert.ok(limited.errors.some((error) => error.field === 'conditions' && error.message.includes('20')));
  assert.ok(limited.errors.some((error) => error.field === 'actions' && error.message.includes('10')));
});
