import assert from 'node:assert/strict';
import test from 'node:test';
import { readProviderImportReviewProposals, stageProviderImportReviewProposal } from './provider-import-review-repository.js';

const AGENCY = '84a2b1d5-68bb-4a63-a2b7-61ffbe987001';
const RUNTIME = 'b14c66f5-38d9-49c3-8841-bb48752cae61';
const PAGE_KEY = 'a'.repeat(64);
const items = [{ sourceRecordId: 'synthetic-record-17', sourceVersion: 'rev-17', claimNumber: 'DEMO-17', customerName: 'Demo Client', email: 'discard@example.invalid', accessToken: 'discard-token' }];
const createdAt = '2026-11-08T12:00:00.000Z';

function fakeDatabase() {
  const rows = [];
  const calls = [];
  let currentGeneration=1;
  return {
    rows,
    calls,
    setGeneration(value){currentGeneration=value},
    async query(sql, parameters) {
      calls.push({ sql, parameters });
      if(sql.includes('FROM public.provider_import_source_status'))return {rows:[{snapshotGeneration:currentGeneration}]};
      if (sql.includes('INSERT INTO public.provider_import_review_proposals')) {
        const [agencyId, source, pageKey, checkpointVersion, snapshotGeneration, workerRuntimeId, json, itemCount, payloadHash] = parameters;
        const existing = rows.find((row) => row.agencyId === agencyId && row.source === source && row.pageKey === pageKey);
        if (existing) return { rows: [] };
        const row = { id: 'e0b21b90-1fc2-4c7d-b0b7-0be938cc7b14', agencyId, source, pageKey, checkpointVersion, snapshotGeneration, workerRuntimeId, items: JSON.parse(json), itemCount, payloadHash: Buffer.from(payloadHash), createdAt: new Date(createdAt) };
        rows.push(row);
        return { rows: [{ id: row.id, itemCount, createdAt: row.createdAt }] };
      }
      if (sql.includes('FROM public.provider_import_review_proposals') && sql.startsWith('SELECT id,checkpoint_version')) {
        const row = rows.find((candidate) => candidate.agencyId === parameters[0] && candidate.source === parameters[1] && candidate.pageKey === parameters[2]);
        return { rows: row ? [{ id: row.id, checkpointVersion: row.checkpointVersion, snapshotGeneration:row.snapshotGeneration, itemCount: row.itemCount, payloadHash: Buffer.from(row.payloadHash), createdAt: row.createdAt }] : [] };
      }
      if (sql.includes('FROM public.provider_import_review_proposals') && sql.startsWith('SELECT id,source')) {
        const filtered = rows.filter((row) => row.agencyId === parameters[0] && row.source === parameters[1]);
        return { rows: filtered.slice(0, parameters[4]).map(({ id, source, pageKey, checkpointVersion,snapshotGeneration, items, itemCount, createdAt: at }) => ({ id, source, pageKey, checkpointVersion,snapshotGeneration, items: structuredClone(items), itemCount, createdAt: at, cursorCreatedAt: '2026-11-08T12:00:00.000000Z' })) };
      }
      throw new Error('Unexpected query.');
    },
  };
}

test('provider proposal repository persists only projected fields with a tenant/page idempotency key', async () => {
  const database = fakeDatabase();
  const input = { database, agencyId: AGENCY, source: 'ClaimWizard', pageKey: PAGE_KEY, checkpointVersion: 4, workerRuntimeId: RUNTIME, items };
  const created = await stageProviderImportReviewProposal(input);
  assert.deepEqual(created, { id: 'e0b21b90-1fc2-4c7d-b0b7-0be938cc7b14', itemCount: 1, createdAt, status: 'pending_review', duplicate: false });
  assert.deepEqual(database.rows[0].items, [{ sourceRecordId: 'synthetic-record-17', sourceVersion: 'rev-17', claimNumber: 'DEMO-17', customerName: 'Demo Client' }]);
  assert.equal(database.rows[0].workerRuntimeId, RUNTIME);
  assert.equal(database.rows[0].payloadHash.length, 32);
  assert.deepEqual(database.calls[0].parameters.slice(0, 6), [AGENCY, 'ClaimWizard', PAGE_KEY, 4, 1, RUNTIME]);
  assert.equal(database.calls[0].sql.includes('ON CONFLICT (agency_id,source,page_key) DO NOTHING'), true);
});

test('provider proposal retries return the same pending proposal but reject a changed replay', async () => {
  const database = fakeDatabase();
  const input = { database, agencyId: AGENCY, source: 'ClaimWizard', pageKey: PAGE_KEY, checkpointVersion: 4, workerRuntimeId: RUNTIME, items };
  const first = await stageProviderImportReviewProposal(input);
  const replay = await stageProviderImportReviewProposal(input);
  assert.equal(replay.id, first.id);
  assert.equal(replay.duplicate, true);
  await assert.rejects(stageProviderImportReviewProposal({ ...input, items: [{ sourceRecordId: 'synthetic-record-18' }] }), /invalid or unavailable/);
  await assert.rejects(stageProviderImportReviewProposal({ ...input, checkpointVersion: 5 }), /invalid or unavailable/);
});

test('provider proposal reads are tenant/source scoped, bounded, and return only a sanitized page', async () => {
  const database = fakeDatabase();
  await stageProviderImportReviewProposal({ database, agencyId: AGENCY, source: 'ClaimWizard', pageKey: PAGE_KEY, checkpointVersion: 4, workerRuntimeId: RUNTIME, items });
  const page = await readProviderImportReviewProposals({ database, agencyId: AGENCY, source: 'ClaimWizard', limit: 25 });
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].status, 'pending_review');
  assert.equal(page.items[0].snapshotGeneration, 1);
  assert.deepEqual(page.items[0].items[0], { sourceRecordId: 'synthetic-record-17', sourceVersion: 'rev-17', claimNumber: 'DEMO-17', customerName: 'Demo Client' });
  assert.equal(page.items[0].payloadHash, undefined);
  assert.equal(page.items[0].workerRuntimeId, undefined);
  assert.equal(page.nextCursor, null);
  assert.deepEqual(database.calls.at(-1).parameters, [AGENCY, 'ClaimWizard', null, null, 26]);
  database.setGeneration(2);
  const stale=await readProviderImportReviewProposals({database,agencyId:AGENCY,source:'ClaimWizard'});
  assert.equal(stale.items[0].status,'stale','a fresh snapshot invalidates the old proposal without deleting its lineage');
  await assert.rejects(readProviderImportReviewProposals({ database, agencyId: AGENCY, source: 'Airtable', limit: 0 }), /invalid or unavailable/);
  await assert.rejects(readProviderImportReviewProposals({ database, agencyId: AGENCY, source: 'Airtable', beforeCreatedAt: createdAt }), /invalid or unavailable/);
});

test('provider proposal persists typed mapped custom values and schema versions without source headers', async () => {
  const database = fakeDatabase();
  const fieldId = 'a1e348d7-6bb8-4a77-940e-26309d15173a';
  const row = {
    sourceRecordId: 'synthetic-record-19',
    sourceVersion: 'rev-19',
    customerName: 'Demo Client',
    customFields: { client: { policy_tier: 'premium' }, claim: { inspection_complete: true } },
    mappingVersion: 3,
    mappedFieldVersions: [{ id: fieldId, version: 7 }],
    policy_tier: 'raw-source-value-must-not-persist',
    email: 'must-not-persist@example.invalid',
  };
  await stageProviderImportReviewProposal({ database, agencyId: AGENCY, source: 'ClaimWizard', pageKey: PAGE_KEY, checkpointVersion: 4, workerRuntimeId: RUNTIME, items: [row] });
  const persisted = database.rows[0].items[0];
  assert.deepEqual(persisted.customFields, row.customFields);
  assert.equal(persisted.mappingVersion, 3);
  assert.deepEqual(persisted.mappedFieldVersions, [{ id: fieldId, version: 7 }]);
  assert.equal(JSON.stringify(persisted).includes('policy_tier'), true, 'target custom field key is retained');
  assert.equal(JSON.stringify(persisted).includes('raw-source-value'), false);
  assert.equal(JSON.stringify(persisted).includes('email'), false);
  const read = await readProviderImportReviewProposals({ database, agencyId: AGENCY, source: 'ClaimWizard' });
  assert.deepEqual(read.items[0].items[0].customFields, row.customFields);
});

test('provider proposal reads return a frozen empty page for an uninitialized tenant/source without writes', async () => {
  for (const agencyId of [AGENCY, '84a2b1d5-68bb-4a63-a2b7-61ffbe987002']) {
    for (const source of ['ClaimWizard', 'Airtable', 'Google Sheets']) {
      const calls = [];
      const database = { async query(sql, parameters) {
        calls.push({ sql, parameters });
        assert.match(sql, /^SELECT /);
        assert.deepEqual(parameters, [agencyId, source]);
        if (sql.includes('FROM public.provider_import_source_status')) return { rows: [] };
        assert.match(sql, /SELECT EXISTS/);
        assert.ok(!sql.includes('created_at'), 'existence check must not hide inconsistent rows behind a cursor');
        return { rows: [{ hasProposals: false }] };
      } };
      for (const cursor of [{}, { beforeCreatedAt: createdAt, beforeId: RUNTIME }]) {
        const page = await readProviderImportReviewProposals({ database, agencyId, source, ...cursor });
        assert.deepEqual(page, { items: [], nextCursor: null });
        assert.ok(Object.isFrozen(page) && Object.isFrozen(page.items));
      }
      assert.equal(calls.length, 4);
    }
  }
});

test('provider proposal reads fail closed for missing metadata with any stored proposal, independent of cursor', async () => {
  for (const hasProposals of [true, undefined, null, 0, 'false']) {
    const database = { async query(sql) {
      if (sql.includes('FROM public.provider_import_source_status')) return { rows: [] };
      return { rows: [{ hasProposals }] };
    } };
    await assert.rejects(readProviderImportReviewProposals({ database, agencyId: AGENCY, source: 'ClaimWizard', beforeCreatedAt: '2000-01-01T00:00:00.000Z', beforeId: RUNTIME }), /invalid or unavailable/);
  }
});

test('provider proposal reads distinguish absent metadata from invalid stored generation', async () => {
  for (const generation of [undefined, null, 0, -1, 1.5, NaN, Infinity, '1']) {
    let queries = 0;
    const database = { async query() { queries++; return { rows: [{ snapshotGeneration: generation }] }; } };
    await assert.rejects(readProviderImportReviewProposals({ database, agencyId: AGENCY, source: 'ClaimWizard' }), /invalid or unavailable/);
    assert.equal(queries, 1, 'invalid generation must not fall through to empty success');
  }
  let queries = 0;
  const database = { async query() { queries++; throw Error('must not query'); } };
  await assert.rejects(readProviderImportReviewProposals({ database, agencyId: AGENCY, source: 'ClaimWizard', beforeCreatedAt: 'bad', beforeId: RUNTIME }), /invalid or unavailable/);
  assert.equal(queries, 0);
});
