import assert from 'node:assert/strict';
import test from 'node:test';
import { invalidateClaimRelationshipProjections } from './claim-detail-relation-invalidation.js';

test('invalidates cached property, policy, and mortgage projections and supersedes pending reads', () => {
  const detail = {
    data: {
      propertyPolicy: { body: { property: { id: 'property-old' } } },
      mortgages: { body: { items: [{ id: 'mortgage-old' }] } },
      tasks: { body: { items: [{ id: 'task-current' }] } },
    },
    pageErrors: { propertyPolicy: 'stale error', mortgages: 'stale error', tasks: 'keep task error' },
    requestVersions: { propertyPolicy: 4, mortgages: 8, tasks: 2 },
    busy: 'mortgages',
    publicationPolicyholders: [{ id: 'policyholder-old' }],
    publicationPolicyholdersError: 'stale recipient error',
  };

  assert.deepEqual(invalidateClaimRelationshipProjections(detail), {
    changed: true,
    tabs: ['propertyPolicy', 'mortgages'],
  });
  assert.equal('propertyPolicy' in detail.data, false);
  assert.equal('mortgages' in detail.data, false);
  assert.deepEqual(detail.data.tasks, { body: { items: [{ id: 'task-current' }] } });
  assert.equal('propertyPolicy' in detail.pageErrors, false);
  assert.equal('mortgages' in detail.pageErrors, false);
  assert.equal(detail.pageErrors.tasks, 'keep task error');
  assert.equal(detail.requestVersions.propertyPolicy, 5);
  assert.equal(detail.requestVersions.mortgages, 9);
  assert.equal(detail.requestVersions.tasks, 2);
  assert.equal(detail.busy, '');
  assert.equal(detail.publicationPolicyholders, undefined);
  assert.equal(detail.publicationPolicyholdersError, '');
});

test('is safe when there is no claim detail to invalidate', () => {
  assert.deepEqual(invalidateClaimRelationshipProjections(null), { changed: false, tabs: [] });
});
