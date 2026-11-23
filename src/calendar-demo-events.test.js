import test from 'node:test';
import assert from 'node:assert/strict';
import { filterCalendarDemoEvents } from './calendar-demo-events.js';

const events = [
  { id: 'later', title: 'Roof inspection', claimRef: 'DEMO-2', location: 'Miami', status: 'scheduled', startsAt: '2026-11-03T14:00:00Z', updatedAt: 3 },
  { id: 'early', title: 'Client call', claimRef: 'DEMO-1', location: 'Orlando', status: 'confirmed', startsAt: '2026-11-02T14:00:00Z', updatedAt: 1 },
  { id: 'latest-edit', title: 'Document review', claimRef: 'DEMO-3', location: 'Miami', status: 'scheduled', startsAt: '2026-11-04T14:00:00Z', updatedAt: 8 },
];

test('calendar demo filters synthetic events and sorts without mutating source rows', () => {
  assert.deepEqual(filterCalendarDemoEvents(events, { status: 'scheduled' }).map((item) => item.id), ['later', 'latest-edit']);
  assert.deepEqual(filterCalendarDemoEvents(events, { query: 'miami', sort: 'title_asc' }).map((item) => item.id), ['latest-edit', 'later']);
  assert.deepEqual(filterCalendarDemoEvents(events, { sort: 'starts_desc' }).map((item) => item.id), ['latest-edit', 'later', 'early']);
  assert.deepEqual(filterCalendarDemoEvents(events, { sort: 'recently_updated' }).map((item) => item.id), ['latest-edit', 'later', 'early']);
  assert.equal(events[0].id, 'later');
});

test('calendar demo rejects unsupported views and malformed collections', () => {
  assert.throws(() => filterCalendarDemoEvents({}, {}), /array/);
  assert.throws(() => filterCalendarDemoEvents(events, { sort: 'random' }), /Unsupported/);
});
