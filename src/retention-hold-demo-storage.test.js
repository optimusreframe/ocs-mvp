import assert from 'node:assert/strict';
import test from 'node:test';
import { readRetentionHoldDemoBucket, resetRetentionHoldDemoBucket, writeRetentionHoldDemoBucket } from './retention-hold-demo-storage.js';
import { RETENTION_AGENCY_HOLDABLE_CLASSES } from '../packages/ocs-domain/src/retention-policy.js';

function storage(initial = null) {
  const values = new Map(initial === null ? [] : [['ocs.retention-holds.browser-demo.v1', initial]]);
  return {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); },
    removeItem(key) { values.delete(key); },
  };
}

const hold = (id) => ({ id, dataClass: 'claim_record', scope: 'data_class', reference: `DEMO-${id}`, status: 'active', version: 1, createdAt: '2026-11-08T12:00:00.000Z' });

test('the browser hold validator tracks the agency policy holdable class catalog', async () => {
  const source = await import('node:fs/promises').then(fs => fs.readFile(new URL('./retention-hold-demo-storage.js', import.meta.url), 'utf8'));
  const literal = source.match(/const HOLD_CLASSES = new Set\(\[(.*?)\]\);/s)?.[1] || '';
  const classes = [...literal.matchAll(/'([^']+)'/g)].map(match => match[1]);
  assert.deepEqual(classes, [...RETENTION_AGENCY_HOLDABLE_CLASSES]);
});

test('retention demo holds persist independently by agency', () => {
  const store = storage();
  writeRetentionHoldDemoBucket(store, 'agency-a', [hold('hold-a')]);
  writeRetentionHoldDemoBucket(store, 'agency-b', [hold('hold-b')]);
  assert.deepEqual(readRetentionHoldDemoBucket(store, 'agency-a'), { items: [hold('hold-a')], legacy: false, invalidCount: 0 });
  assert.deepEqual(readRetentionHoldDemoBucket(store, 'agency-b'), { items: [hold('hold-b')], legacy: false, invalidCount: 0 });
  assert.deepEqual(readRetentionHoldDemoBucket(store, 'agency-c'), { items: [], legacy: false, invalidCount: 0 });
});

test('legacy and malformed holds fail closed and require explicit reset before writes', () => {
  const legacy = JSON.stringify([hold('legacy')]);
  const store = storage(legacy);
  assert.deepEqual(readRetentionHoldDemoBucket(store, 'agency-a'), { items: [], legacy: true, invalidCount: 0 });
  assert.throws(() => writeRetentionHoldDemoBucket(store, 'agency-a', [hold('new')]), /restablece explícitamente/);
  assert.equal(store.getItem('ocs.retention-holds.browser-demo.v1'), legacy);
  resetRetentionHoldDemoBucket(store, 'agency-a');
  writeRetentionHoldDemoBucket(store, 'agency-a', [hold('new')]);
  assert.deepEqual(readRetentionHoldDemoBucket(store, 'agency-a').items, [hold('new')]);
});

test('reset removes only the selected agency holds and preserves other agencies', () => {
  const store = storage();
  writeRetentionHoldDemoBucket(store, 'agency-a', [hold('hold-a')]);
  writeRetentionHoldDemoBucket(store, 'agency-b', [hold('hold-b')]);
  resetRetentionHoldDemoBucket(store, 'agency-a');
  assert.deepEqual(readRetentionHoldDemoBucket(store, 'agency-a').items, []);
  assert.deepEqual(readRetentionHoldDemoBucket(store, 'agency-b').items, [hold('hold-b')]);
});

test('invalid rows and duplicate IDs fail closed; writes reject unsupported or malformed holds', () => {
  const malformed = storage(JSON.stringify({ version: 2, byAgency: { 'agency-a': [hold('good'), { ...hold('bad'), status: 'unknown' }] } }));
  assert.deepEqual(readRetentionHoldDemoBucket(malformed, 'agency-a'), { items: [], legacy: false, invalidCount: 1 });
  const duplicate = storage(JSON.stringify({ version: 2, byAgency: { 'agency-a': [hold('same'), hold('same')] } }));
  assert.deepEqual(readRetentionHoldDemoBucket(duplicate, 'agency-a'), { items: [], legacy: false, invalidCount: 1 });
  const store = storage();
  assert.throws(() => writeRetentionHoldDemoBucket(store, 'agency-a', [{ ...hold('bad'), dataClass: 'platform_operator' }]), /valid agency-scoped/);
  assert.throws(() => writeRetentionHoldDemoBucket(store, 'agency-a', [{ ...hold('bad'), reference: ' ' }]), /valid agency-scoped/);
  assert.throws(() => writeRetentionHoldDemoBucket(store, 'agency-a', [{ ...hold('bad'), releasedAt: '2026-11-08T11:59:59.000Z' }]), /valid agency-scoped/);
});
