import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { calendarMutationAgencyMatches, reconcileCalendarEventMutation } from './calendar-event-mutation-scope.js';

test('calendar mutation reconciliation invalidates same-agency reads after a stale confirmed write', () => {
  const calls = [];
  const result = reconcileCalendarEventMutation({
    expectedAgencyId: 'agency-a', currentAgencyId: 'agency-a', isCurrent: () => false,
    invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply'),
  });
  assert.deepEqual(result, { status: 'stale', committed: true, sameAgency: true });
  assert.deepEqual(calls, ['invalidate']);
});

test('calendar mutation reconciliation applies a current same-agency result after invalidation', () => {
  const calls = [];
  const result = reconcileCalendarEventMutation({
    expectedAgencyId: 'agency-a', currentAgencyId: 'agency-a', isCurrent: () => true,
    invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply'),
  });
  assert.deepEqual(result, { status: 'applied', committed: true, sameAgency: true });
  assert.deepEqual(calls, ['invalidate', 'apply']);
});

test('calendar mutation reconciliation never invalidates or applies another agency projection', () => {
  const calls = [];
  assert.equal(calendarMutationAgencyMatches('agency-a', 'agency-b'), false);
  const result = reconcileCalendarEventMutation({
    expectedAgencyId: 'agency-a', currentAgencyId: 'agency-b', isCurrent: () => true,
    invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply'),
  });
  assert.deepEqual(result, { status: 'stale', committed: true, sameAgency: false });
  assert.deepEqual(calls, []);
});

test('API calendar writes and approved portal scheduling reconcile committed stale responses by agency', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ calendarMutationAgencyMatches, reconcileCalendarEventMutation \} from '\.\/calendar-event-mutation-scope\.js'/);
  const invalidator = source.match(/function invalidateLocalCalendarMutationReadModels\(agencyId,[\s\S]*?\n  \}/)?.[0] ?? '';
  assert.notEqual(invalidator, '', 'calendar read-model invalidator should exist');
  assert.match(invalidator, /calendarMutationAgencyMatches\(agencyId,staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID\)/);
  assert.match(invalidator, /localCalendarEvents\.request\+\+/);
  assert.match(invalidator, /localDashboardSummary\.request\+\+/);
  const body=source.slice(source.indexOf('async function persistLocalCalendarMutation('),source.indexOf('function retryLocalCalendarMutation('));
  assert.match(body,/reconcileCalendarEventMutation\(\{/);
  assert.match(body,/invalidateLocalCalendarMutationReadModels\(op\.scope\.agencyId/);
  assert.doesNotMatch(body.slice(0,body.indexOf('committed:op')),/if\(!isCurrent\(\)\)return/);
  for(const name of ['submitLocalCalendarEvent','cancelLocalCalendarEvent'])assert.match(source.slice(source.indexOf(`async function ${name}(`),source.indexOf(`async function ${name}(`)+1800),/persistLocalCalendarMutation\(newLocalCalendarMutation\(/);
  assert.match(source, /reconcileCalendarEventMutation\(\{expectedAgencyId:scheduleAgencyId[\s\S]*?portalRequest:true/);
  assert.match(source, /invalidateLocalCalendarMutationReadModelsForAgency=invalidateLocalCalendarMutationReadModels/);
});
