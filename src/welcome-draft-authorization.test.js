import test from 'node:test';
import assert from 'node:assert/strict';
import { canReviewWelcomeDraft } from './welcome-draft-authorization.js';

const base = () => ({
  claimReference: 'OCS-12345678', actor: 'agency:adjuster-1', agencyContext: 'agency-1|adjuster-1|claims.read:allowed', canReadApprovals: true,
  displayReference: claim => claim.claimNumber || `OCS-${claim.id.slice(0, 8).toUpperCase()}`,
  directory: { actor: 'agency:adjuster-1', items: [{ id: 'client-1' }] },
  workspace: { actor: 'agency:adjuster-1', agencyContext: 'agency-1|adjuster-1|claims.read:allowed', clientId: 'client-1', data: { claims: { body: { items: [{ id: '12345678-abcd', clientId: 'client-1' }] } } } },
});

test('permits a Welcome review shortcut only for a claim in the verified client scope', () => {
  assert.equal(canReviewWelcomeDraft(base()), true);
});

test('hides and rejects stale, unverified, or mismatched Welcome review shortcuts', () => {
  const cases = [
    value => { value.directory.busy = true },
    value => { value.directory.error = 'offline' },
    value => { value.directory.actor = 'other-actor' },
    value => { value.workspace.actor = 'other-actor' },
    value => { value.agencyContext = 'agency-2|adjuster-1|claims.read:allowed' },
    value => { value.workspace.agencyContext = 'agency-2|adjuster-1|claims.read:allowed' },
    value => { value.workspace.clientId = 'client-2' },
    value => { value.workspace.data.claims.body.items[0].clientId = 'client-2' },
    value => { value.workspace.data.claims.body.items = [] },
    value => { value.workspace.busy = 'claims' },
    value => { value.canReadApprovals = false },
  ];
  for (const mutate of cases) {
    const value = base(); mutate(value);
    assert.equal(canReviewWelcomeDraft(value), false);
  }
});
