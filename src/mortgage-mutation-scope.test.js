import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mortgageMutationAgencyMatches, reconcileMortgageMutation } from './mortgage-mutation-scope.js';

test('confirmed late mortgage writes invalidate their same-agency projection without applying stale UI state', () => {
  const calls = [];
  const result = reconcileMortgageMutation({ expectedAgencyId: 'agency-a', currentAgencyId: 'agency-a', isCurrent: () => false, invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply') });
  assert.deepEqual(result, { status: 'stale', committed: true, sameAgency: true });
  assert.deepEqual(calls, ['invalidate']);
});

test('current mortgage writes invalidate before applying their response', () => {
  const calls = [];
  const result = reconcileMortgageMutation({ expectedAgencyId: 'agency-a', currentAgencyId: 'agency-a', isCurrent: () => true, invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply') });
  assert.deepEqual(result, { status: 'applied', committed: true, sameAgency: true });
  assert.deepEqual(calls, ['invalidate', 'apply']);
});

test('a committed mortgage write cannot invalidate or apply into another active agency', () => {
  const calls = [];
  assert.equal(mortgageMutationAgencyMatches('agency-a', 'agency-b'), false);
  const result = reconcileMortgageMutation({ expectedAgencyId: 'agency-a', currentAgencyId: 'agency-b', isCurrent: () => true, invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply') });
  assert.deepEqual(result, { status: 'stale', committed: true, sameAgency: false });
  assert.deepEqual(calls, []);
});

test('mortgage create, edit, archive, restore, and delete reconcile confirmed writes before consuming stale context', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ mortgageMutationAgencyMatches, reconcileMortgageMutation \} from '\.\/mortgage-mutation-scope\.js'/);
  for (const name of ['submitLocalMortgage', 'archiveLocalMortgage', 'deleteLocalMortgage']) {
    const start = source.indexOf(`async function ${name}(`);
    const end = source.indexOf('\n}', start + 1);
    const body = source.slice(start, end);
    assert.match(body, /reconcileMortgageMutation\(\{/);
    assert.match(body, /expectedAgencyId:context\.agencyId/);
    assert.match(body, /invalidateCustomerMortgageProjectionAfterMutation\(context,/);
  }
  const invalidator = source.match(/function invalidateCustomerMortgageProjectionAfterMutation\(context,[\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(invalidator, /mortgageMutationAgencyMatches\(context\.agencyId/);
  assert.match(invalidator, /localCustomerWorkspace\.data\.mortgages=null/);
  assert.match(invalidator, /localCustomerTabAllowed\('mortgages'\)/);
});
