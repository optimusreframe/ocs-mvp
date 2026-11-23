import assert from 'node:assert/strict';
import test from 'node:test';
import { invalidateCustomerRelationReadModels } from './customer-relation-read-model-invalidation.js';

test('clears Customer 360 relation caches and supersedes every pending tab read', () => {
  const workspace = {
    data: {
      profile: { body: { id: 'client-a' } },
      claims: { body: { items: [{ id: 'claim-old' }] } },
      mortgages: { body: { items: [{ id: 'mortgage-old' }] } },
    },
    claimDetail: {
      data: {
        propertyPolicy: { body: { property: { id: 'property-old' } } },
        mortgages: { body: { items: [{ id: 'mortgage-old' }] } },
        tasks: { body: { items: [{ id: 'task-current' }] } },
      },
      pageErrors: { propertyPolicy: 'stale', mortgages: 'stale', tasks: 'keep' },
      requestVersions: { propertyPolicy: 3, mortgages: 8, tasks: 2 },
      busy: 'mortgages',
      publicationPolicyholders: [{ id: 'holder-old' }],
      publicationPolicyholdersError: 'stale recipients',
    },
  };
  const tabs = [['profile'], ['claims'], ['documents'], ['properties'], ['policies'], ['mortgages'], ['activity'], ['notes']];
  const tabRequestVersions = new Map([['adjuster-a:client-a:claims', 4]]);
  let intakeInvalidations = 0;

  const changed = invalidateCustomerRelationReadModels({
    context: { actor: 'adjuster-a', clientId: 'client-a', isWorkspaceCurrent: () => true },
    workspace,
    tabs,
    tabRequestVersions,
    invalidateIntakeProgress: () => { intakeInvalidations += 1; },
  });

  assert.equal(changed, true);
  assert.deepEqual(workspace.data, {});
  assert.equal(intakeInvalidations, 1);
  assert.equal(tabRequestVersions.size, tabs.length);
  for (const [tab] of tabs) assert.equal(tabRequestVersions.get(`adjuster-a:client-a:${tab}`), tab === 'claims' ? 5 : 1);
  assert.equal('propertyPolicy' in workspace.claimDetail.data, false);
  assert.equal('mortgages' in workspace.claimDetail.data, false);
  assert.deepEqual(workspace.claimDetail.data.tasks, { body: { items: [{ id: 'task-current' }] } });
  assert.equal('propertyPolicy' in workspace.claimDetail.pageErrors, false);
  assert.equal('mortgages' in workspace.claimDetail.pageErrors, false);
  assert.equal(workspace.claimDetail.pageErrors.tasks, 'keep');
  assert.equal(workspace.claimDetail.requestVersions.propertyPolicy, 4);
  assert.equal(workspace.claimDetail.requestVersions.mortgages, 9);
  assert.equal(workspace.claimDetail.busy, '');
  assert.equal(workspace.claimDetail.publicationPolicyholders, undefined);
  assert.equal(workspace.claimDetail.publicationPolicyholdersError, '');
});

test('a stale workspace cannot invalidate the current client or invoke side effects', () => {
  const workspace = { data: { profile: { body: { id: 'client-current' } } }, claimDetail: { data: { tasks: { body: [] } } } };
  const before = structuredClone(workspace);
  const versions = new Map([['adjuster-a:client-old:claims', 2]]);
  let intakeInvalidations = 0;

  const changed = invalidateCustomerRelationReadModels({
    context: { actor: 'adjuster-a', clientId: 'client-old', isWorkspaceCurrent: () => false },
    workspace,
    tabs: [['claims']],
    tabRequestVersions: versions,
    invalidateIntakeProgress: () => { intakeInvalidations += 1; },
  });

  assert.equal(changed, false);
  assert.deepEqual(workspace, before);
  assert.deepEqual([...versions], [['adjuster-a:client-old:claims', 2]]);
  assert.equal(intakeInvalidations, 0);
});
