import test from 'node:test';
import assert from 'node:assert/strict';
import { preparePortalRequestScheduleRetry } from './portal-request-schedule-retry.js';

test('portal appointment retry preserves the exact tenant-scoped request and form values', () => {
  let sequence = 0;
  const makeId = () => `schedule-key-${++sequence}`;
  const input = {
    agencyId: 'agency-a', actor: 'admin-demo', role: 'Admin', claimId: 'claim-a', requestId: 'request-a', version: 2,
    payload: { title: 'Synthetic appointment', startsAt: '2026-12-01T15:00:00.000Z', endsAt: '2026-12-01T16:00:00.000Z', location: 'Demo office', description: 'Reviewed request' },
    formValues: { title: 'Synthetic appointment', startsAt: '2026-12-01T10:00', endsAt: '2026-12-01T11:00', location: 'Demo office' },
    makeId,
  };
  const first = preparePortalRequestScheduleRetry(null, input);
  assert.equal(preparePortalRequestScheduleRetry(first, input), first);
  assert.equal(first.idempotencyKey, 'schedule-key-1');
  for (const change of [
    { agencyId: 'agency-b' },
    { actor: 'adjuster-demo' },
    { role: 'Adjuster' },
    { claimId: 'claim-b' },
    { requestId: 'request-b' },
    { version: 3 },
    { payload: { ...input.payload, location: 'Another demo office' } },
  ]) assert.notEqual(preparePortalRequestScheduleRetry(first, { ...input, ...change, makeId }).idempotencyKey, first.idempotencyKey);
  assert.equal(sequence, 8);
  assert.deepEqual(first.formValues, input.formValues);
});
