import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

// Prefix rules are accepted only when their reducer is unconditional and
// intentionally covers the whole operation family. Conditional document
// filename fallbacks require exact operation rules instead.
const reviewedPrefixReducers = new Set([
  // Carrier create/update both unconditionally persist only the record ID.
  'agency.carrier.',
  'approval.',
  'staff-claim-view.',
  'staff-client-view.',
  // Four closed shared operations reduce unconditionally to {id}; unknown family members are rejected.
  'shared-',
  'agency.access-policy.',
  'agency.custom-field.backfill.',
  'agency.retention-policy-draft.',
  'agency.email-attachment-quarantine.',
  'agency.invitation-draft.',
  'agency.retention-hold.',
  'agency.role-capabilities.restore.',
  'calendar-event.',
  'claim.document.extraction.',
  'claim-note.',
  'import-batch.',
  'import-checkpoint.',
  'import-sync-page-review.',
  'integration-inbox.',
  'policy.extraction.',
  'portal.delivery.key-change.',
  'portal.delivery.key-registration.',
  'portal.provider-credential.',
  'property-mortgage.',
  'task.',
]);
const conditionalPrefixReducers = new Set(['document.', 'policy.document.']);

function idempotencyCallOperations() {
  return [...source.matchAll(/idempotentTx\(request,\s*(?:(['`])([^'`]*?)\1|approvalId\?'([^']+)':'([^']+)')\s*,/g)]
    .flatMap((match) => match[3] ? [match[3], match[4]] : [match[2]]);
}

function storedSnapshotPolicy() {
  const start = source.indexOf('const storedBody=');
  assert.notEqual(start, -1, 'the idempotency transaction must define its response snapshot policy');
  const end = source.indexOf(';\n      await db.query', start);
  assert.notEqual(end, -1, 'the snapshot policy must end before writing the idempotency row');
  const policy = source.slice(start, end);
  const exact = new Set([...policy.matchAll(/operation==='([^']+)'/g)].map((match) => match[1]));
  for (const match of policy.matchAll(/\[([^\]]+)\]\.includes\(operation\)/g)) {
    for (const operation of match[1].matchAll(/'([^']+)'/g)) exact.add(operation[1]);
  }
  const prefixes = [...policy.matchAll(/operation\.startsWith\('([^']+)'\)/g)]
    .map((match) => match[1]);
  return { exact, prefixes };
}

test('every idempotent API operation has an explicit stored snapshot minimization rule', () => {
  const operations = idempotencyCallOperations();
  assert.ok(operations.length > 0, 'idempotent route inventory must not be empty');
  const transactionCallCount = [...source.matchAll(/\bidempotentTx\s*\(/g)].length - 1;
  const explicitlyConditionalOperationCalls = [...source.matchAll(/idempotentTx\(request,\s*approvalId\?'[^']+':'[^']+'/g)].length;
  assert.equal(operations.length, transactionCallCount + explicitlyConditionalOperationCalls,
    'every idempotency call must use a literal or template operation key so the reducer audit cannot omit it');
  const { exact, prefixes } = storedSnapshotPolicy();
  const unreviewedPrefixes = prefixes.filter((prefix) => !reviewedPrefixReducers.has(prefix)
    && !conditionalPrefixReducers.has(prefix));
  assert.deepEqual(unreviewedPrefixes, [], 'new prefix reducers must be reviewed before they count as minimization coverage');
  const uncovered = [...new Set(operations.filter((operation) => {
    const staticPrefix = operation.split('${', 1)[0];
    return !exact.has(operation) && !prefixes.some((prefix) => reviewedPrefixReducers.has(prefix) && (operation.startsWith(prefix)
      || (operation.includes('${') && staticPrefix.startsWith(prefix))));
  }))].sort();
  assert.deepEqual(uncovered, [], 'new or renamed operations must not fall through to storing their full response body');
});

test('shared snapshot family is closed to the ten reviewed ID-only commands',()=>{
 const guard=source.match(/operation\.startsWith\('shared-'\)&&!\[([^\]]+)\]\.includes\(operation\)/);assert.ok(guard);const ops=[...guard[1].matchAll(/'([^']+)'/g)].map(x=>x[1]);assert.deepEqual(ops.sort(),['shared-claim-view.create','shared-client-view.create','shared-claim-grant.revoke','shared-client-grant.revoke','shared-claim-view.update','shared-client-view.update','shared-claim-view.delete','shared-client-view.delete','shared-claim-grant.create','shared-client-grant.create'].sort());
 assert.match(source,/operation\.startsWith\('shared-'\)\)\?\{id:body\?\.id\}/);
});

test('Carrier snapshot family retains an ID-only reducer and only the reviewed create/update operations',()=>{
 assert.deepEqual(idempotencyCallOperations().filter(x=>x.startsWith('agency.carrier.')).sort(),['agency.carrier.create','agency.carrier.update']);
 assert.ok(source.includes("const storedBody=operation.startsWith('agency.carrier.')?{id:body?.id}"));
});
