import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { importMutationAgencyMatches, reconcileImportBatchMutation } from './import-batch-mutation-scope.js';

test('late confirmed import writes invalidate same-agency projections without applying stale UI state', () => {
  const calls = [];
  const result = reconcileImportBatchMutation({
    expectedAgencyId: 'agency-a', currentAgencyId: 'agency-a', isCurrent: () => false,
    invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply'),
  });
  assert.deepEqual(result, { status: 'stale', committed: true, sameAgency: true });
  assert.deepEqual(calls, ['invalidate']);
});

test('current import writes invalidate projections before applying the confirmed result', () => {
  const calls = [];
  const result = reconcileImportBatchMutation({
    expectedAgencyId: 'agency-a', currentAgencyId: 'agency-a', isCurrent: () => true,
    invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply'),
  });
  assert.deepEqual(result, { status: 'applied', committed: true, sameAgency: true });
  assert.deepEqual(calls, ['invalidate', 'apply']);
});

test('import writes do not change projections after switching agencies', () => {
  const calls = [];
  assert.equal(importMutationAgencyMatches('agency-a', 'agency-b'), false);
  const result = reconcileImportBatchMutation({
    expectedAgencyId: 'agency-a', currentAgencyId: 'agency-b', isCurrent: () => true,
    invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply'),
  });
  assert.deepEqual(result, { status: 'stale', committed: true, sameAgency: false });
  assert.deepEqual(calls, []);
});

test('import batch and provider conversion writers use agency-scoped committed-write reconciliation', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ importMutationAgencyMatches, reconcileImportBatchMutation \} from '\.\/import-batch-mutation-scope\.js'/);
  for (const name of ['actOnLocalImportBatch', 'convertLocalProviderImportProposal']) {
    const start = source.indexOf(`async function ${name}(`);
    const end = source.indexOf('\nasync function ', start + 1);
    const body = source.slice(start, end);
    assert.match(body, /reconcileImportBatchMutation\(\{/);
    assert.match(body, /expectedAgencyId:agencyId/);
    assert.doesNotMatch(body.slice(0, body.indexOf('catch(error)')), /if\(!isCurrent\(\)\)return/);
  }
  const conversion = source.match(/async function convertLocalProviderImportProposal\(button\)\{[\s\S]*?\n\}/)?.[0] ?? '';
  assert.ok(conversion.indexOf('reconcileImportBatchMutation') < conversion.indexOf("!['draft','pending','applied','rejected','cancelled','reversed'].includes(batch.status)"), 'a confirmed conversion is invalidated before its response body is validated');
  const invalidator = source.match(/function invalidateLocalImportMutationReadModels\(agencyId,[\s\S]*?\n\}/)?.[0] ?? '';
  assert.notEqual(invalidator, '', 'import read-model invalidator should exist');
  assert.match(invalidator, /importMutationAgencyMatches\(agencyId,staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID\)/);
  assert.match(invalidator, /localImportBatches\.requestToken\+\+/);
  assert.match(invalidator, /localImportRecords\.sequence\+\+/);
  assert.match(invalidator, /invalidateCustomerClaimReadModels\(\)/);
});
