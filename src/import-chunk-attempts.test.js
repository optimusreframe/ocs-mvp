import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import {
  importChunkAttemptKey,
  importChunkAttemptMappingSnapshot,
  isImportChunkAttemptAmbiguousStatus,
  importChunkMappingFingerprint,
  linkImportChunkProposal,
  normalizeImportChunkAttempts,
  prepareImportChunkAttempt,
  resolveImportChunkAttempt,
  sendImportChunkProposal,
} from './import-chunk-attempts.js';

const FILE = 'a'.repeat(64);
const UUID = '7c4a9910-645d-4a47-9dd6-1cdf9d91a889';

test('Import Studio persists a stable idempotency key per file chunk without persisting request rows', async () => {
  const payload = { source: 'ClaimWizard', sourceRecordIds: ['CW-DEMO-1'], rows: [{ record_id: 'CW-DEMO-1', customer_name: 'Demo Client' }] };
  const mapping = await importChunkMappingFingerprint({ claimNumber: 'claim_number' }, {}, webcrypto);
  assert.equal(importChunkAttemptKey(FILE, 0), `${FILE}:0`);
  const first = prepareImportChunkAttempt({ attempts: {}, fileFingerprint: FILE, chunkIndex: 0, mappingFingerprint: mapping, createIdempotencyKey: () => UUID });
  const retried = prepareImportChunkAttempt({ attempts: { [first.key]: first.attempt }, fileFingerprint: FILE, chunkIndex: 0, mappingFingerprint: mapping, createIdempotencyKey: () => assert.fail('a retry must reuse its original key') });
  assert.equal(first.reused, false);
  assert.equal(retried.reused, true);
  assert.equal(retried.attempt.idempotencyKey, UUID);
  const persisted = JSON.stringify(normalizeImportChunkAttempts({ [first.key]: { ...first.attempt, rows: payload.rows, requestBody: payload } }));
  assert.equal(persisted.includes('Demo Client'), false);
  assert.equal(persisted.includes('requestBody'), false);
});

test('Import Studio blocks mapping drift and resolves only the matching session chunk', async () => {
  const mapping = await importChunkMappingFingerprint({ claimNumber: 'claim_number' }, {}, webcrypto);
  const changedMapping = await importChunkMappingFingerprint({ claimNumber: 'external_claim' }, {}, webcrypto);
  const first = prepareImportChunkAttempt({ attempts: {}, fileFingerprint: FILE, chunkIndex: 0, mappingFingerprint: mapping, createIdempotencyKey: () => UUID });
  const attempts = { [first.key]: first.attempt };
  assert.throws(() => prepareImportChunkAttempt({ attempts, fileFingerprint: FILE, chunkIndex: 0, mappingFingerprint: changedMapping, createIdempotencyKey: () => assert.fail('must not rotate key after mapping change') }), { code: 'IMPORT_CHUNK_ATTEMPT_MISMATCH' });
  const sameKeyAfterDecisionChange = prepareImportChunkAttempt({ attempts, fileFingerprint: FILE, chunkIndex: 0, mappingFingerprint: mapping, createIdempotencyKey: () => assert.fail('request changes reuse the original server key') });
  assert.equal(sameKeyAfterDecisionChange.attempt.idempotencyKey, UUID);
  assert.deepEqual(resolveImportChunkAttempt(attempts, FILE, 0), {});
  assert.deepEqual(normalizeImportChunkAttempts({
    [`${FILE}:0`]: first.attempt,
    [`${FILE}:100`]: { ...first.attempt, chunkIndex: 100 },
    [`${'b'.repeat(64)}:1`]: { ...first.attempt, fileFingerprint: 'b'.repeat(64), chunkIndex: 1, idempotencyKey: 'not-a-uuid' },
  }), { [first.key]: first.attempt });
});

test('a replayed create response links the same CSV proposal without advancing the cursor twice', () => {
  const secondFile = 'b'.repeat(64);
  const proposalId = '59d01c9e-6c5b-4b2b-bab7-b1ed7c8e0a55';
  const attempt = { fileFingerprint: FILE, chunkIndex: 0, mappingFingerprint: 'c'.repeat(64), idempotencyKey: UUID };
  const initial = {
    csvFingerprint: FILE,
    csvChunkIndex: 0,
    csvChunkBatches: {},
    csvChunkAttempts: { [`${FILE}:0`]: attempt },
  };

  const afterFirstResponse = linkImportChunkProposal(initial, {
    fileFingerprint: FILE, chunkIndex: 0, batchId: proposalId, batchCount: 3,
  });
  assert.equal(afterFirstResponse.csvChunkIndex, 1);
  assert.deepEqual(afterFirstResponse.csvChunkBatches, { 0: proposalId });
  assert.deepEqual(afterFirstResponse.csvChunkAttempts, {});

  const afterReplay = linkImportChunkProposal(JSON.parse(JSON.stringify(afterFirstResponse)), {
    fileFingerprint: FILE, chunkIndex: 0, batchId: proposalId, batchCount: 3,
  });
  assert.deepEqual(afterReplay, afterFirstResponse);
  assert.throws(() => linkImportChunkProposal(afterReplay, {
    fileFingerprint: FILE, chunkIndex: 0, batchId: '79c86eb7-0b92-42dc-9b22-754c767012d3', batchCount: 3,
  }), /vinculado a otra propuesta/);
  assert.throws(() => linkImportChunkProposal({ ...initial, csvFingerprint: secondFile }, {
    fileFingerprint: FILE, chunkIndex: 0, batchId: proposalId, batchCount: 3,
  }), /archivo o el lote activo cambió/);
  assert.throws(() => linkImportChunkProposal({ ...initial, csvChunkIndex: 1 }, {
    fileFingerprint: FILE, chunkIndex: 0, batchId: proposalId, batchCount: 3,
  }), /cursor ya cambió/);
  const lastChunk = linkImportChunkProposal({ ...initial, csvChunkBatches: {}, csvChunkAttempts: {} }, {
    fileFingerprint: FILE, chunkIndex: 0, batchId: proposalId, batchCount: 1,
  });
  assert.equal(lastChunk.csvChunkIndex, 0, 'the final chunk does not select a nonexistent next chunk');
});

test('client transport replay persists before POST, reuses its key after a lost response, and links one server batch', async () => {
  const proposalId = '59d01c9e-6c5b-4b2b-bab7-b1ed7c8e0a55';
  const workspace = { csvFingerprint: FILE, csvChunkIndex: 0, csvChunkBatches: {}, csvChunkAttempts: {} };
  let stored = JSON.stringify(workspace);
  let creates = 0;
  let dropFirstResponse = true;
  const receipts = new Map();
  const requestKeys = [];
  const send = async ({ method, headers }) => {
    assert.equal(method, 'POST');
    assert.ok(JSON.parse(stored).csvChunkAttempts[`${FILE}:0`], 'the idempotency attempt is persisted before transport starts');
    const key = headers['idempotency-key'];
    requestKeys.push(key);
    let batchId = receipts.get(key);
    if (!batchId) {
      creates += 1;
      batchId = proposalId;
      receipts.set(key, batchId);
    }
    if (dropFirstResponse) {
      dropFirstResponse = false;
      throw new TypeError('synthetic response loss after server commit');
    }
    return { body: { id: batchId } };
  };
  const persistWorkspace = (value) => { stored = JSON.stringify(value); };
  const request = (currentWorkspace, createIdempotencyKey) => sendImportChunkProposal({
    workspace: currentWorkspace,
    fileFingerprint: FILE,
    chunkIndex: 0,
    mappingFingerprint: 'd'.repeat(64),
    createIdempotencyKey,
    persistWorkspace,
    send,
  });

  await assert.rejects(request(workspace, () => UUID), /response loss/);
  const restored = JSON.parse(stored);
  const replay = await request(restored, () => assert.fail('retry must retain the persisted key'));
  assert.equal(replay.reused, true);
  const linked = linkImportChunkProposal(replay.workspace, {
    fileFingerprint: FILE, chunkIndex: 0, batchId: replay.response.body.id, batchCount: 3,
  });
  assert.deepEqual(requestKeys, [UUID, UUID]);
  assert.equal(creates, 1, 'replay must resolve to the single server-side creation');
  assert.deepEqual(linked.csvChunkBatches, { 0: proposalId });
  assert.equal(linked.csvChunkIndex, 1);
  assert.deepEqual(linked.csvChunkAttempts, {});
});

test('a pending CSV attempt can restore its original bounded mapping without retaining rows or request data', async () => {
  const mapping = await importChunkMappingFingerprint({ claimNumber: 'claim_number' }, { client: { preferred: 'customer_name' }, claim: {} }, webcrypto);
  const first = prepareImportChunkAttempt({
    attempts: {}, fileFingerprint: FILE, chunkIndex: 1, mappingFingerprint: mapping,
    mappingSnapshot: { mapping: { claimNumber: 'claim_number' }, customFieldMapping: { client: { preferred: 'customer_name' }, claim: {} } },
    createIdempotencyKey: () => UUID,
  });
  const saved = normalizeImportChunkAttempts({ [first.key]: { ...first.attempt, rows: [{ customer_name: 'Synthetic Person' }], requestBody: { secret: 'must-not-persist' } } });
  assert.deepEqual(importChunkAttemptMappingSnapshot(saved, FILE, 1), {
    mapping: { claimNumber: 'claim_number' },
    customFieldMapping: { client: { preferred: 'customer_name' }, claim: {} },
  });
  const persisted = JSON.stringify(saved);
  assert.equal(persisted.includes('Synthetic Person'), false);
  assert.equal(persisted.includes('must-not-persist'), false);
  assert.equal(importChunkAttemptMappingSnapshot(saved, FILE, 0), null);
  assert.equal(importChunkAttemptMappingSnapshot({ [`${FILE}:1`]: { ...first.attempt, mappingSnapshot: { mapping: { token: 'x'.repeat(161) }, customFieldMapping: { client: {}, claim: {} } } } }, FILE, 1), null);
});

test('ambiguous HTTP responses keep the chunk idempotency attempt while definitive client rejections can clear it', async () => {
  for (const status of [408, 409, 425, 429]) assert.equal(isImportChunkAttemptAmbiguousStatus(status), true, `HTTP ${status} must keep the same idempotency key`);
  for (const status of [400, 401, 403, 404, 413, 415, 422]) assert.equal(isImportChunkAttemptAmbiguousStatus(status), false, `HTTP ${status} is a definitive request rejection`);
  const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  assert.match(demo, /error\.status>=400&&error\.status<500&&!isImportChunkAttemptAmbiguousStatus\(error\.status\)/,
    'only definitive 4xx responses discard the persisted CSV attempt');
  assert.match(demo, /if\(pendingCsvAttempt&&error\.status===409\)[\s\S]*?same request key is retained/,
    '409 reconciliation keeps the original request key');
});

test('timeout recovery blocks a divergent mapping and resumes with the saved mapping and identical idempotency key', async () => {
  const originalMap = { claimNumber: 'claim_number' };
  const snapshot = { mapping: originalMap, customFieldMapping: { client: {}, claim: {} } };
  const originalFingerprint = await importChunkMappingFingerprint(snapshot.mapping, snapshot.customFieldMapping, webcrypto);
  const changedFingerprint = await importChunkMappingFingerprint({ claimNumber: 'external_claim' }, snapshot.customFieldMapping, webcrypto);
  const created = prepareImportChunkAttempt({ attempts: {}, fileFingerprint: FILE, chunkIndex: 0, mappingFingerprint: originalFingerprint, mappingSnapshot: snapshot, createIdempotencyKey: () => UUID });
  const attemptsAfterTimeout = normalizeImportChunkAttempts({ [created.key]: created.attempt });
  assert.throws(() => prepareImportChunkAttempt({ attempts: attemptsAfterTimeout, fileFingerprint: FILE, chunkIndex: 0, mappingFingerprint: changedFingerprint, createIdempotencyKey: () => assert.fail('divergent mappings must not rotate a key') }), { code: 'IMPORT_CHUNK_ATTEMPT_MISMATCH' });
  const restored = importChunkAttemptMappingSnapshot(attemptsAfterTimeout, FILE, 0);
  const retried = prepareImportChunkAttempt({ attempts: attemptsAfterTimeout, fileFingerprint: FILE, chunkIndex: 0, mappingFingerprint: await importChunkMappingFingerprint(restored.mapping, restored.customFieldMapping, webcrypto), mappingSnapshot: restored, createIdempotencyKey: () => assert.fail('the original key must be reused') });
  assert.equal(retried.reused, true);
  assert.equal(retried.attempt.idempotencyKey, UUID);
});

test('409 conflict linking requires a same-context full-batch match and never adopts reversed or partial records', async () => {
  const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const view = await readFile(new URL('./import-studio-view.js', import.meta.url), 'utf8');
  assert.match(demo, /conflict\?\.context===context&&conflict\.fileFingerprint===importWorkspace\(\)\.csvFingerprint&&conflict\.chunkIndex===\(importWorkspace\(\)\.csvChunkIndex\|\|0\)/,
    'an explicit adopt action stays bound to the active agency/actor context, file, and chunk');
  assert.match(demo, /!\['draft','pending','applied'\]\.includes\(exact\.status\)\|\|exact\.itemCount!==ids\.length\|\|ids\.length!==found\.length/,
    'a partial set, larger proposal, or reversed batch cannot advance the cursor');
  assert.match(view, /conflict\.matches\[0\]\.itemCount===conflict\.sourceRecordIds\.length/,
    'the UI offers explicit linking only for a complete one-batch result');
  assert.match(view, /match\.status==='reversed'/,
    'reversed lineage is visibly handled as unresolved review');
  assert.match(view, /Restaurar mapeo del intento pendiente/, 'a changed mapping has a recovery action tied to the pending file chunk');
  assert.match(demo, /importChunkAttemptMappingSnapshot\(workspace\.csvChunkAttempts,csv\?\.fingerprint,chunkIndex\)/, 'restore is scoped to the reselected file fingerprint and exact chunk');
  assert.match(demo, /mappingSnapshot:\{mapping:workspace\.mapping,customFieldMapping:workspace\.customFieldMapping\}/, 'attempt recovery persists only a validated field mapping, not row payload');
});
