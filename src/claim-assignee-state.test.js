import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeClaimAssigneePages, validateClaimAssigneePage } from './claim-assignee-state.js';

const first = { membershipId: '11111111-1111-4111-8111-111111111111', role: 'adjuster' };
const second = { membershipId: '22222222-2222-4222-8222-222222222222', role: 'agency_admin' };

test('validates eligible assignees against the requested region and approved roles', () => {
  const page = validateClaimAssigneePage({ region: 'FL', items: [first], nextCursor: 'cursor-1' }, 'FL');
  assert.deepEqual(page.items, [first]);
  assert.equal(page.region, 'FL');
  assert.equal(page.nextCursor, 'cursor-1');
  assert.ok(Object.isFrozen(page) && Object.isFrozen(page.items) && Object.isFrozen(page.items[0]));
});

test('rejects cross-region, malformed, duplicate, and unsupported assignee pages', () => {
  const valid = { region: 'FL', items: [first], nextCursor: null };
  for (const [body, region, limit] of [
    [{ ...valid, region: 'TX' }, 'FL', 100],
    [{ ...valid, items: [{ ...first, role: 'superadmin' }] }, 'FL', 100],
    [{ ...valid, items: [{ ...first, membershipId: 'not-a-uuid' }] }, 'FL', 100],
    [{ ...valid, items: [first, first] }, 'FL', 100],
    [{ ...valid, nextCursor: 'x'.repeat(501) }, 'FL', 100],
    [valid, 'fl', 100],
    [valid, 'FL', 101],
  ]) assert.throws(() => validateClaimAssigneePage(body, region, limit), TypeError);
});

test('merges cursor pages without duplicates while preserving server order', () => {
  assert.deepEqual(mergeClaimAssigneePages([first], [first, second]), [first, second]);
});
