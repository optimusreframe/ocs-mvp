import assert from 'node:assert/strict';
import test from 'node:test';
import { commitCalendarDemoSnapshot, readCalendarDemoBucket, resetCalendarDemoBucket, writeCalendarDemoBucket } from './calendar-demo-storage.js';

function storage(initial = null) {
  const values = new Map(initial === null ? [] : [['ocs.browser-demo.calendar.v1', initial]]);
  return {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); },
    removeItem(key) { values.delete(key); },
  };
}

const event = (id) => ({
  id, title: 'Synthetic demo appointment', startsAt: '2026-11-09T14:00:00.000Z', endsAt: '2026-11-09T14:30:00.000Z',
  eventType: 'appointment', claimRef: 'DEMO-CLM-1042', status: 'scheduled', location: 'Synthetic location',
  description: 'Synthetic event only.', createdAt: 10, updatedAt: 10,
});

test('calendar demo snapshots persist independently by agency', () => {
  const store = storage();
  const agencyA = [event('event-a')];
  const agencyB = [event('event-b')];
  writeCalendarDemoBucket(store, 'agency-a', agencyA);
  writeCalendarDemoBucket(store, 'agency-b', agencyB);
  assert.deepEqual(readCalendarDemoBucket(store, 'agency-a'), { items: agencyA, legacy: false, invalidCount: 0 });
  assert.deepEqual(readCalendarDemoBucket(store, 'agency-b'), { items: agencyB, legacy: false, invalidCount: 0 });
  assert.deepEqual(readCalendarDemoBucket(store, 'agency-c'), { items: [], legacy: false, invalidCount: 0 });
});

test('malformed events fail closed for the whole agency bucket', () => {
  const store = storage(JSON.stringify({ version: 2, byAgency: { 'agency-a': [event('valid'), { ...event('bad'), endsAt: 'not a date' }], 'agency-b': [event('other')] } }));
  assert.deepEqual(readCalendarDemoBucket(store, 'agency-a'), { items: [], legacy: false, invalidCount: 1 });
  assert.deepEqual(readCalendarDemoBucket(store, 'agency-b'), { items: [event('other')], legacy: false, invalidCount: 0 });
});

test('legacy unscoped calendars require an explicit reset before new writes', () => {
  const legacy = JSON.stringify([event('legacy')]);
  const store = storage(legacy);
  assert.deepEqual(readCalendarDemoBucket(store, 'agency-a'), { items: [], legacy: true, invalidCount: 0 });
  assert.throws(() => writeCalendarDemoBucket(store, 'agency-a', [event('new')]), /restablece explícitamente/);
  assert.equal(store.getItem('ocs.browser-demo.calendar.v1'), legacy, 'unscoped data is preserved until the user confirms reset');
  resetCalendarDemoBucket(store, 'agency-a');
  assert.deepEqual(readCalendarDemoBucket(store, 'agency-a'), { items: [], legacy: false, invalidCount: 0 });
});

test('reset deletes only the active agency bucket and preserves other demo agencies', () => {
  const store = storage();
  writeCalendarDemoBucket(store, 'agency-a', [event('event-a')]);
  writeCalendarDemoBucket(store, 'agency-b', [event('event-b')]);
  resetCalendarDemoBucket(store, 'agency-a');
  assert.deepEqual(readCalendarDemoBucket(store, 'agency-a'), { items: [], legacy: false, invalidCount: 0 });
  assert.deepEqual(readCalendarDemoBucket(store, 'agency-b'), { items: [event('event-b')], legacy: false, invalidCount: 0 });
});

test('calendar demo writes reject invalid status, time order, and overlong content', () => {
  const store = storage();
  assert.throws(() => writeCalendarDemoBucket(store, 'agency-a', [{ ...event('bad'), status: 'unknown' }]), /valid agency-scoped/);
  assert.throws(() => writeCalendarDemoBucket(store, 'agency-a', [{ ...event('bad'), endsAt: '2026-11-09T13:00:00Z' }]), /valid agency-scoped/);
  assert.throws(() => writeCalendarDemoBucket(store, 'agency-a', [{ ...event('bad'), description: 'x'.repeat(1001) }]), /valid agency-scoped/);
  assert.throws(() => writeCalendarDemoBucket(store, 'agency-a', [event('duplicate'), event('duplicate')]), /valid agency-scoped/);
  assert.throws(() => writeCalendarDemoBucket(store, 'agency-a', [{ ...event('bad'), startsAt: '2026-11-09' }]), /valid agency-scoped/);
});

test('duplicate IDs fail closed rather than making event actions ambiguous', () => {
  const store = storage(JSON.stringify({ version: 2, byAgency: { 'agency-a': [event('duplicate'), event('duplicate')] } }));
  const result = readCalendarDemoBucket(store, 'agency-a');
  assert.deepEqual(result, { items: [], legacy: false, invalidCount: 1 });
});

test('failed calendar persistence keeps the previous visible snapshot', () => {
  const current = [event('before')];
  const next = [event('after')];
  const result = commitCalendarDemoSnapshot(current, next, () => false);
  assert.deepEqual(result, { items: current, persisted: false });
  assert.equal(result.items, current);
});

test('successful calendar persistence commits the proposed visible snapshot', () => {
  const current = [event('before')];
  const next = [event('after')];
  const result = commitCalendarDemoSnapshot(current, next, () => true);
  assert.deepEqual(result, { items: next, persisted: true });
  assert.equal(result.items, next);
});
