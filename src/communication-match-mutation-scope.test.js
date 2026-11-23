import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { communicationMatchMutationAgencyMatches, reconcileCommunicationMatchMutation } from './communication-match-mutation-scope.js';

test('late committed match writes invalidate same-agency state without applying stale responses', () => {
  const calls = [];
  const result = reconcileCommunicationMatchMutation({
    expectedAgencyId: 'agency-a', currentAgencyId: 'agency-a', isCurrent: () => false,
    invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply'),
  });
  assert.deepEqual(result, { status: 'stale', committed: true, sameAgency: true });
  assert.deepEqual(calls, ['invalidate']);
});

test('current committed match writes invalidate before applying the response', () => {
  const calls = [];
  const result = reconcileCommunicationMatchMutation({
    expectedAgencyId: 'agency-a', currentAgencyId: 'agency-a', isCurrent: () => true,
    invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply'),
  });
  assert.deepEqual(result, { status: 'applied', committed: true, sameAgency: true });
  assert.deepEqual(calls, ['invalidate', 'apply']);
});

test('a committed write from another agency cannot invalidate or apply in the new agency', () => {
  const calls = [];
  assert.equal(communicationMatchMutationAgencyMatches('agency-a', 'agency-b'), false);
  const result = reconcileCommunicationMatchMutation({
    expectedAgencyId: 'agency-a', currentAgencyId: 'agency-b', isCurrent: () => true,
    invalidate: () => calls.push('invalidate'), apply: () => calls.push('apply'),
  });
  assert.deepEqual(result, { status: 'stale', committed: true, sameAgency: false });
  assert.deepEqual(calls, []);
});

test('email and phone match writers reconcile successful mutations by agency before consuming response state', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ communicationMatchMutationAgencyMatches, reconcileCommunicationMatchMutation \} from '\.\/communication-match-mutation-scope\.js'/);
  const email = source.match(/async function saveLocalEmailClaimMatch\([\s\S]*?\n\}/)?.[0] ?? '';
  const phone = source.match(/async function persistLocalPhoneMatch\([\s\S]*?\n\}/)?.[0] ?? '';
  for (const body of [email, phone]) {
    assert.notEqual(body, '', 'the match writer should exist');
    const mutation = body.indexOf("method:'PUT'");
    const reconcile = body.indexOf('reconcileCommunicationMatchMutation', mutation);
    assert.ok(mutation >= 0 && reconcile > mutation, 'successful PUTs must reconcile before consuming their response');
    assert.match(body.slice(reconcile), /expectedAgencyId:agencyId/);
  }
  const invalidator = source.match(/function invalidateLocalCommunicationMatchMutationReadModels\([\s\S]*?\n\}/)?.[0] ?? '';
  assert.notEqual(invalidator, '', 'same-agency communications read models should be invalidated');
  assert.match(invalidator, /communicationMatchMutationAgencyMatches\(agencyId,activeCommunicationMatchAgencyId\(\)\)/);
  assert.match(invalidator, /localEmailMatchRecords\.request\+\+/);
  assert.match(invalidator, /localPhoneMatchRecords\.request\+\+/);
});
