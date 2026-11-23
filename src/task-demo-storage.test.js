import assert from 'node:assert/strict';
import test from 'node:test';
import { commitTaskDemoSnapshot, readTaskDemoBucket, writeTaskDemoBucket } from './task-demo-storage.js';

function storage(initial = null) {
  const values = new Map(initial === null ? [] : [['ocs.browser-demo.tasks.v1', initial]]);
  return {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); },
  };
}

const task = (id, title = id) => ({ id, title, claimRef: 'DEMO-101', status: 'open', dueDate: '', createdAt: 10, updatedAt: 10 });

test('demo task buckets persist independently per agency and keep proposal metadata', () => {
  const store = storage();
  const agencyA = [task('a'), { ...task('automated'), priority: 'high', automationProposalId: 'proposal-a', automationRuleId: 'rule-a' }, { ...task('assistant'), priority: 'urgent', assistantProposalId: 'whatsapp-proposal-a' }];
  const agencyB = [task('b')];

  writeTaskDemoBucket(store, 'agency-a', agencyA);
  writeTaskDemoBucket(store, 'agency-b', agencyB);

  assert.deepEqual(readTaskDemoBucket(store, 'agency-a'), { items: agencyA, legacy: false, invalidCount: 0 });
  assert.deepEqual(readTaskDemoBucket(store, 'agency-b'), { items: agencyB, legacy: false, invalidCount: 0 });
  assert.deepEqual(readTaskDemoBucket(store, 'agency-c'), { items: [], legacy: false, invalidCount: 0 });
});

test('legacy unscoped task arrays fail closed and cannot be overwritten implicitly', () => {
  const legacy = JSON.stringify([task('old')]);
  const store = storage(legacy);
  assert.deepEqual(readTaskDemoBucket(store, 'agency-a'), { items: [], legacy: true, invalidCount: 0 });
  assert.throws(() => writeTaskDemoBucket(store, 'agency-a', [task('new')]), /no tienen un tenant identificable/);
  assert.equal(store.getItem('ocs.browser-demo.tasks.v1'), legacy, 'legacy data stays intact until the user resets demo data');
});

test('a malformed tenant bucket fails closed rather than rendering partial task state', () => {
  const store = storage(JSON.stringify({ version: 2, byAgency: { 'agency-a': [task('valid'), { ...task('bad'), status: 'unknown' }] } }));
  assert.deepEqual(readTaskDemoBucket(store, 'agency-a'), { items: [], legacy: false, invalidCount: 1 });
  assert.deepEqual(readTaskDemoBucket(store, 'agency-b'), { items: [], legacy: false, invalidCount: 0 });
});

test('writes reject invalid task state and malformed storage documents', () => {
  assert.throws(() => writeTaskDemoBucket(storage(), 'agency-a', [{ ...task('bad'), status: 'deleted' }]), /valid agency-scoped/);
  assert.throws(() => readTaskDemoBucket(storage('{'), 'agency-a'), SyntaxError);
  assert.throws(() => writeTaskDemoBucket(storage('null'), 'agency-a', []), /formato válido/);
});

test('task snapshot commit keeps the confirmed list when browser persistence fails', () => {
  const current = [task('before')];
  const next = [task('after')];
  const result = commitTaskDemoSnapshot(current, next, () => false);
  assert.equal(result.items, current);
  assert.equal(result.persisted, false);
});

test('task snapshot commit publishes the proposed list only after persistence succeeds', () => {
  const current = [task('before')];
  const next = [task('after')];
  const result = commitTaskDemoSnapshot(current, next, persisted => persisted === next);
  assert.equal(result.items, next);
  assert.equal(result.persisted, true);
});
