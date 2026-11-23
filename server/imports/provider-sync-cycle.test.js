import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createEncryptedProviderCheckpoint, readEncryptedProviderCheckpoint } from './provider-cursor-repository.js';
import { ProviderSourceChangedError } from './provider-source-change.js';
import { runProviderSyncPage } from './provider-sync-cycle.js';

const AGENCY = '84a2b1d5-68bb-4a63-a2b7-61ffbe987001';
const NOW = new Date('2026-11-08T12:00:00.000Z');
const ring = { activeKeyId: 'cursor-v1', keys: new Map([['cursor-v1', randomBytes(32)]]) };

function copyState(state) {
  return {
    checkpoint: state.checkpoint ? { ...state.checkpoint, cursorEnvelope: Buffer.from(state.checkpoint.cursorEnvelope) } : null,
    pages: state.pages.map((page) => structuredClone(page)),
    fieldMappings: structuredClone(state.fieldMappings),
    fieldDefinitions: structuredClone(state.fieldDefinitions),
    sourceStatus: state.sourceStatus ? { ...state.sourceStatus } : null,
    restartRequest: state.restartRequest ? { ...state.restartRequest } : null,
  };
}

function makeDatabase() {
  const state = { checkpoint: null, pages: [], fieldMappings: [], fieldDefinitions: [], sourceStatus: null, restartRequest: null };
  const queryState = async (target, sql, parameters) => {
    if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };
    if (sql.includes('FROM public.provider_import_field_mappings')) return { rows: structuredClone(target.fieldMappings) };
    if (sql.includes('FROM public.agency_custom_fields')) return { rows: structuredClone(target.fieldDefinitions) };
    if (sql.startsWith('INSERT INTO public.provider_import_source_status')) {
      const [agencyId, source, status, updatedAt, checkpointVersion, snapshotGeneration] = parameters;
      target.sourceStatus = {
        agencyId, source, status,
        sourceChangedAt: status === 'source_changed' ? updatedAt : target.sourceStatus?.sourceChangedAt ?? null,
        checkpointVersion, snapshotGeneration,
        attemptCount: target.sourceStatus?.attemptCount ?? 0,
        lastAttemptId: target.sourceStatus?.lastAttemptId ?? null,
        lastAttemptStartedAt: target.sourceStatus?.lastAttemptStartedAt ?? null,
        lastAttemptFinishedAt: target.sourceStatus?.lastAttemptFinishedAt ?? null,
        lastAttemptResult: target.sourceStatus?.lastAttemptResult ?? 'never_run',
        updatedAt,
      };
      return { rows: [target.sourceStatus] };
    }
    if (sql.startsWith('UPDATE public.provider_import_source_status') && sql.includes('SET attempt_count=')) {
      const [agencyId, source, checkpointVersion, attemptId, startedAt, snapshotGeneration] = parameters;
      if (!target.sourceStatus || target.sourceStatus.agencyId !== agencyId || target.sourceStatus.source !== source
        || target.sourceStatus.checkpointVersion !== checkpointVersion || target.sourceStatus.snapshotGeneration !== snapshotGeneration) return { rows: [] };
      target.sourceStatus = { ...target.sourceStatus, attemptCount: Math.min(target.sourceStatus.attemptCount + 1, 2147483647),
        lastAttemptId: attemptId, lastAttemptStartedAt: startedAt, lastAttemptFinishedAt: null,
        lastAttemptResult: 'running', updatedAt: startedAt };
      return { rows: [{ attemptId, attemptCount: target.sourceStatus.attemptCount, startedAt, result: 'running' }] };
    }
    if (sql.startsWith('UPDATE public.provider_import_source_status') && sql.includes('SET last_attempt_result=')) {
      const [agencyId, source, attemptId, result, finishedAt] = parameters;
      if (!target.sourceStatus || target.sourceStatus.agencyId !== agencyId || target.sourceStatus.source !== source
        || target.sourceStatus.lastAttemptId !== attemptId || target.sourceStatus.lastAttemptResult !== 'running') return { rows: [] };
      target.sourceStatus = { ...target.sourceStatus, lastAttemptResult: result, lastAttemptFinishedAt: finishedAt, updatedAt: finishedAt };
      return { rows: [{ attemptId, result, finishedAt }] };
    }
    if (sql.startsWith('SELECT') && sql.includes('FROM public.provider_import_source_status')) return { rows: target.sourceStatus ? [{ status: target.sourceStatus.status, checkpointVersion: target.sourceStatus.checkpointVersion, snapshotGeneration: target.sourceStatus.snapshotGeneration }] : [] };
    if (sql.startsWith('SELECT') && sql.includes('FROM public.provider_import_sync_restart_requests')) return { rows: target.restartRequest?.status === 'pending' ? [{ id: target.restartRequest.id, expectedCheckpointVersion: target.restartRequest.expectedCheckpointVersion }] : [] };
    if (sql.startsWith('UPDATE public.provider_import_sync_restart_requests')) {
      if (!target.restartRequest || target.restartRequest.id !== parameters[1]) return { rows: [] };
      Object.assign(target.restartRequest, sql.includes("status='completed'")
        ? { status: 'completed', completedGeneration: parameters[2], updatedAt: parameters[3] }
        : { status: 'superseded', updatedAt: parameters[2] });
      return { rows: [{ id: target.restartRequest.id }] };
    }
    if (sql.startsWith('INSERT INTO provider_import_sync_checkpoints')) {
      const [agencyId, source, cursorKeyId, cursorEnvelope, cursorExpiresAt, updatedAt] = parameters;
      target.checkpoint = {
        agencyId, source, status: 'ready', cursorKeyId, cursorEnvelope: Buffer.from(cursorEnvelope), cursorExpiresAt,
        version: 1, pageCount: 0, consecutiveFailures: 0, retryExhausted: false,
        nextRetryAt: null, snapshotGeneration: 1, updatedAt,
      };
      return { rows: [target.checkpoint] };
    }
    if (sql.startsWith('SELECT') && (sql.includes('FROM provider_import_sync_checkpoints')||sql.includes('FROM public.provider_import_sync_checkpoints'))) {
      return { rows: target.checkpoint ? [{ ...target.checkpoint, cursorEnvelope: Buffer.from(target.checkpoint.cursorEnvelope) }] : [] };
    }
    if (sql.startsWith('UPDATE provider_import_sync_checkpoints')||sql.startsWith('UPDATE public.provider_import_sync_checkpoints')) {
      if (sql.includes('snapshot_generation=$8')) {
        const [agencyId, source, version, cursorKeyId, cursorEnvelope, cursorExpiresAt, nextVersion, snapshotGeneration, updatedAt] = parameters;
        const row = target.checkpoint;
        if (!row || row.agencyId !== agencyId || row.source !== source || row.version !== version) return { rows: [] };
        target.checkpoint = { ...row, status: 'ready', cursorKeyId, cursorEnvelope: Buffer.from(cursorEnvelope), cursorExpiresAt, version: nextVersion, snapshotGeneration, pageCount: 0, consecutiveFailures: 0, retryExhausted: false, nextRetryAt: null, updatedAt };
        return { rows: [target.checkpoint] };
      }
      const [agencyId, source, version, cursorKeyId, cursorEnvelope, cursorExpiresAt, updatedAt] = parameters;
      const row = target.checkpoint;
      if (!row || row.agencyId !== agencyId || row.source !== source || row.version !== version || row.status !== 'ready') return { rows: [] };
      target.checkpoint = {
        ...row, cursorKeyId, cursorEnvelope: Buffer.from(cursorEnvelope), cursorExpiresAt,
        version: row.version + 1, pageCount: row.pageCount + 1, consecutiveFailures: 0,
        retryExhausted: false, nextRetryAt: null, updatedAt,
      };
      return { rows: [target.checkpoint] };
    }
    if (sql === 'INSERT INTO synthetic_provider_page_records') {
      target.pages.push({ pageKey: parameters[0], items: JSON.parse(parameters[1]) });
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE public.provider_import_source_status')) {
      const [agencyId, source, checkpointVersion, snapshotGeneration, updatedAt] = parameters;
      if (!target.sourceStatus || target.sourceStatus.agencyId !== agencyId || target.sourceStatus.source !== source || target.sourceStatus.status !== 'source_changed') return { rows: [] };
      target.sourceStatus = { ...target.sourceStatus, status: 'ready', checkpointVersion, snapshotGeneration, updatedAt };
      return { rows: [{ checkpointVersion, snapshotGeneration }] };
    }
    throw new Error('Unexpected synthetic database query.');
  };
  const database = {
    async query(sql, parameters) { return queryState(state, sql, parameters); },
    async withTenantTransaction(operation) {
      const staged = copyState(state);
      const result = await operation({ query: (sql, parameters) => queryState(staged, sql, parameters) });
      state.checkpoint = staged.checkpoint;
      state.pages = staged.pages;
      state.sourceStatus = staged.sourceStatus;
      state.restartRequest = staged.restartRequest;
      return result;
    },
  };
  return { database, state };
}

async function setup(source = 'ClaimWizard') {
  const { database, state } = makeDatabase();
  await createEncryptedProviderCheckpoint({
    database, agencyId: AGENCY, source, cursor: 'cursor-page-1',
    cursorExpiresAt: '2026-11-08T13:00:00.000Z', keyRing: ring, now: NOW,
  });
  return { database, state };
}

test('a changed Google Sheets source returns a safe restart state without committing a page or cursor', async () => {
  const { database, state } = await setup('Google Sheets');
  let committed = false;
  const result = await runProviderSyncPage({
    agencyId: AGENCY, source: 'Google Sheets', database, keyRing: ring,
    adapter: { async readPage() { throw new ProviderSourceChangedError(); } },
    commitPage: async () => { committed = true; },
    now: NOW,
  });
  assert.deepEqual(result, { status: 'source_changed', processed: 0 });
  assert.equal(committed, false);
  assert.equal(state.pages.length, 0);
  assert.equal(state.checkpoint.version, 1);
  assert.equal(state.checkpoint.pageCount, 0);
  assert.deepEqual(state.sourceStatus, {
    agencyId: AGENCY, source: 'Google Sheets', status: 'source_changed',
    sourceChangedAt: NOW.toISOString(), checkpointVersion: 1, snapshotGeneration: 1,
    attemptCount: 1, lastAttemptId: state.sourceStatus.lastAttemptId,
    lastAttemptStartedAt: NOW.toISOString(), lastAttemptFinishedAt: NOW.toISOString(),
    lastAttemptResult: 'source_changed', updatedAt: NOW.toISOString(),
  });
  assert.match(state.sourceStatus.lastAttemptId, /^[0-9a-f-]{36}$/);
});

test('an Admin restart request is fenced, advances snapshot generation, and reads from a fresh start cursor', async () => {
  const { database, state } = await setup('Google Sheets');
  await runProviderSyncPage({
    agencyId: AGENCY, source: 'Google Sheets', database, keyRing: ring,
    adapter: { async readPage() { throw new ProviderSourceChangedError(); } },
    commitPage: async () => assert.fail('changed source cannot be committed'), now: NOW,
  });
  state.restartRequest = { id: 'synthetic-restart-request-1', expectedCheckpointVersion: 1, status: 'pending' };
  let cursorSeen = '';
  const result = await runProviderSyncPage({
    agencyId: AGENCY, source: 'Google Sheets', database, keyRing: ring,
    adapter: { async readPage(request) { cursorSeen = request.cursor; return page(); } },
    commitPage: async ({ snapshotGeneration }) => assert.equal(snapshotGeneration, 2), now: NOW,
  });
  assert.deepEqual(result, { status: 'advanced', version: 3, pageCount: 1 });
  assert.equal(cursorSeen, 'start');
  assert.equal(state.checkpoint.snapshotGeneration, 2);
  assert.equal(state.checkpoint.pageCount, 1);
  assert.equal(state.restartRequest.status, 'completed');
  assert.equal(state.restartRequest.completedGeneration, 2);
  assert.equal(state.sourceStatus.status, 'ready');
  assert.equal(state.sourceStatus.snapshotGeneration, 2);
  assert.equal(state.sourceStatus.checkpointVersion, 3);
});

test('a changed source is not queried again until an Admin requests a new snapshot', async () => {
  const { database } = await setup('Google Sheets');
  await runProviderSyncPage({ agencyId: AGENCY, source: 'Google Sheets', database, keyRing: ring,
    adapter: { async readPage() { throw new ProviderSourceChangedError(); } }, commitPage: async () => {}, now: NOW });
  let reads = 0;
  const result = await runProviderSyncPage({ agencyId: AGENCY, source: 'Google Sheets', database, keyRing: ring,
    adapter: { async readPage() { reads += 1; return page(); } }, commitPage: async () => {}, now: NOW });
  assert.deepEqual(result, { status: 'source_changed', processed: 0 });
  assert.equal(reads, 0);
});

test('a restart request for a superseded checkpoint is marked stale without advancing the snapshot',async()=>{
  const {database,state}=await setup('Google Sheets');
  await runProviderSyncPage({agencyId:AGENCY,source:'Google Sheets',database,keyRing:ring,
    adapter:{async readPage(){throw new ProviderSourceChangedError()}},commitPage:async()=>{},now:NOW});
  state.restartRequest={id:'synthetic-stale-restart-request',expectedCheckpointVersion:2,status:'pending'};
  const originalEnvelope=Buffer.from(state.checkpoint.cursorEnvelope);
  let reads=0;
  const result=await runProviderSyncPage({agencyId:AGENCY,source:'Google Sheets',database,keyRing:ring,
    adapter:{async readPage(){reads+=1;return page()}},commitPage:async()=>{},now:NOW});
  assert.deepEqual(result,{status:'source_changed',processed:0});
  assert.equal(state.restartRequest.status,'superseded');
  assert.equal(state.checkpoint.snapshotGeneration,1);
  assert.equal(state.checkpoint.version,1);
  assert.deepEqual(state.checkpoint.cursorEnvelope,originalEnvelope);
  assert.equal(reads,0,'a stale human request cannot cause a provider read');
});

test('a canceled worker read keeps the fresh start cursor so the next lease can retry it',async()=>{
  const {database,state}=await setup('Google Sheets');
  await runProviderSyncPage({agencyId:AGENCY,source:'Google Sheets',database,keyRing:ring,
    adapter:{async readPage(){throw new ProviderSourceChangedError()}},commitPage:async()=>{},now:NOW});
  state.restartRequest={id:'synthetic-retry-restart-request',expectedCheckpointVersion:1,status:'pending'};
  const controller=new AbortController();let beginRead;
  const reading=new Promise(resolve=>{beginRead=resolve});
  const interrupted=runProviderSyncPage({agencyId:AGENCY,source:'Google Sheets',database,keyRing:ring,signal:controller.signal,
    adapter:{readPage({signal}){beginRead();return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('synthetic lease lost')),{once:true}))}},
    commitPage:async()=>assert.fail('aborted worker must not commit a page'),now:NOW});
  await reading;controller.abort();
  await assert.rejects(interrupted,/could not be processed safely/);
  const afterLoss=await readEncryptedProviderCheckpoint({database,agencyId:AGENCY,source:'Google Sheets',keyRing:ring});
  assert.equal(afterLoss.cursor,'start');
  assert.equal(afterLoss.version,2);
  assert.equal(afterLoss.snapshotGeneration,2);
  assert.equal(afterLoss.pageCount,0);
  assert.equal(state.restartRequest.status,'completed','the request records the atomic cursor reset, not external read completion');

  let retryCursor='';
  const retried=await runProviderSyncPage({agencyId:AGENCY,source:'Google Sheets',database,keyRing:ring,
    adapter:{async readPage(request){retryCursor=request.cursor;return page()}},
    commitPage:async({snapshotGeneration})=>assert.equal(snapshotGeneration,2),now:NOW});
  assert.equal(retryCursor,'start');
  assert.deepEqual(retried,{status:'advanced',version:3,pageCount:1});
  assert.equal(state.sourceStatus.status,'ready');
});

const page = () => ({
  items: [{ sourceRecordId: 'synthetic-claim-17', lossType: 'wind', email: 'synthetic@example.invalid', accessToken: 'discard-me' }],
  nextCursor: 'cursor-page-2',
  cursorExpiresAt: '2026-11-08T13:00:00.000Z',
});

test('provider sync commits one page and its encrypted cursor advance in one tenant transaction', async () => {
  const { database, state } = await setup();
  let request;
  const sourceResponse = page();
  const result = await runProviderSyncPage({
    agencyId: AGENCY, source: 'ClaimWizard', database, keyRing: ring,
    adapter: { async readPage(value) { request = value; return sourceResponse; } },
    commitPage: async ({ database: transaction, pageKey, items }) => {
      assert.match(pageKey, /^[a-f0-9]{64}$/);
      await transaction.query('INSERT INTO synthetic_provider_page_records', [pageKey, JSON.stringify(items)]);
    },
    now: NOW,
  });
  assert.deepEqual({ status: result.status, version: result.version, pageCount: result.pageCount }, { status: 'advanced', version: 2, pageCount: 1 });
  assert.deepEqual({ agencyId: request.agencyId, source: request.source, cursor: request.cursor, accessMode: request.accessMode }, {
    agencyId: AGENCY, source: 'ClaimWizard', cursor: 'cursor-page-1', accessMode: 'read_only',
  });
  assert.equal(state.pages.length, 1);
  assert.deepEqual(state.pages[0].items[0], { sourceRecordId: 'synthetic-claim-17', lossType: 'wind', customFields: { client: {}, claim: {} }, mappingVersion: 1, mappedFieldVersions: [] });
  assert.deepEqual(sourceResponse.items, []);
  assert.equal(state.checkpoint.version, 2);
  assert.equal(state.sourceStatus.status, 'ready');
  assert.equal(state.checkpoint.cursorEnvelope.includes(Buffer.from('cursor-page-2')), false);
});

test('provider sync projects only mapped, current custom fields into the review proposal', async () => {
  const { database, state } = await setup();
  const fieldId = 'a1e348d7-6bb8-4a77-940e-26309d15173a';
  state.fieldMappings = [{ version: 4, mappings: [{ sourceField: 'policy_tier', entityType: 'client', fieldKey: 'policy_tier', fieldId, fieldVersion: 2 }] }];
  state.fieldDefinitions = [{ id: fieldId, entityType: 'client', fieldKey: 'policy_tier', fieldType: 'select', options: ['standard', 'premium'], required: false, classification: 'internal', status: 'active', version: 2 }];
  let committed;
  const sourceResponse = { items: [{ sourceRecordId: 'synthetic-claim-18', policy_tier: 'premium', email: 'must-drop@example.invalid', unrelated: 'must-drop' }], nextCursor: 'cursor-page-2', cursorExpiresAt: '2026-11-08T13:00:00.000Z' };
  await runProviderSyncPage({
    agencyId: AGENCY, source: 'ClaimWizard', database, keyRing: ring,
    adapter: { async readPage() { return sourceResponse; } },
    commitPage: async ({ items }) => { committed = structuredClone(items); },
    now: NOW,
  });
  assert.deepEqual(committed, [{
    sourceRecordId: 'synthetic-claim-18',
    customFields: { client: { policy_tier: 'premium' }, claim: {} },
    mappingVersion: 4,
    mappedFieldVersions: [{ id: fieldId, version: 2 }],
  }]);
  assert.equal(JSON.stringify(committed).includes('email'), false);
  assert.equal(JSON.stringify(committed).includes('unrelated'), false);
  assert.deepEqual(sourceResponse.items, []);
});

test('provider sync rolls back page data when persistence or checkpoint advance fails', async () => {
  const { database, state } = await setup();
  await assert.rejects(runProviderSyncPage({
    agencyId: AGENCY, source: 'ClaimWizard', database, keyRing: ring,
    adapter: { async readPage() { return page(); } },
    commitPage: async ({ database: transaction, pageKey, items }) => {
      await transaction.query('INSERT INTO synthetic_provider_page_records', [pageKey, JSON.stringify(items)]);
      throw new Error('private storage failure marker');
    },
    now: NOW,
  }), (error) => {
    assert.equal(error.message, 'Provider sync page could not be processed safely.');
    assert.doesNotMatch(error.message, /private storage failure marker/);
    return true;
  });
  assert.equal(state.pages.length, 0);
  assert.equal(state.checkpoint.version, 1);
});

test('provider sync rechecks checkpoint version and cursor after the external read before committing', async () => {
  const { database, state } = await setup();
  let commits = 0;
  await assert.rejects(runProviderSyncPage({
    agencyId: AGENCY, source: 'ClaimWizard', database, keyRing: ring,
    adapter: { async readPage() {
      state.checkpoint.version = 2;
      return page();
    } },
    commitPage: async () => { commits += 1; },
    now: NOW,
  }), /could not be processed safely/);
  assert.equal(commits, 0);
  assert.equal(state.pages.length, 0);
});

test('provider sync cancels timed out reads and scrubs a late synthetic response', async () => {
  const { database, state } = await setup();
  let resolveRead;
  let observedSignal;
  const pending = new Promise((resolve) => { resolveRead = resolve; });
  const running = runProviderSyncPage({
    agencyId: AGENCY, source: 'ClaimWizard', database, keyRing: ring,
    adapter: { readPage(request) { observedSignal = request.signal; return pending; } },
    commitPage: async () => assert.fail('timed out page must not be committed'),
    readTimeoutMs: 10,
    now: NOW,
  });
  await assert.rejects(running, /could not be processed safely/);
  assert.equal(observedSignal.aborted, true);
  const late = page();
  resolveRead(late);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(late.items, []);
  assert.equal(late.nextCursor, null);
  assert.equal(state.checkpoint.version, 1);
});

test('provider sync promptly aborts a pending read when the owning worker stops', async () => {
  const { database, state } = await setup();
  const controller = new AbortController();
  let resolveRead;
  let observedSignal;
  const pending = new Promise((resolve) => { resolveRead = resolve; });
  const running = runProviderSyncPage({
    agencyId: AGENCY, source: 'ClaimWizard', database, keyRing: ring,
    adapter: { readPage(request) { observedSignal = request.signal; return pending; } },
    commitPage: async () => assert.fail('aborted page must not be committed'),
    signal: controller.signal,
    readTimeoutMs: 30_000,
    now: NOW,
  });
  await new Promise((resolve) => setImmediate(resolve));
  controller.abort();
  await assert.rejects(running, /could not be processed safely/);
  assert.equal(observedSignal.aborted, true);
  const late = page();
  resolveRead(late);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(late.items, []);
  assert.equal(state.checkpoint.version, 1);
});

test('provider sync stops before checkpoint access when already cancelled', async () => {
  const controller = new AbortController();
  controller.abort();
  let databaseReads = 0;
  let providerReads = 0;
  const result = await runProviderSyncPage({
    agencyId: AGENCY,
    source: 'ClaimWizard',
    database: { async query() { databaseReads += 1; return { rows: [] }; }, async withTenantTransaction() { assert.fail(); } },
    keyRing: ring,
    adapter: { async readPage() { providerReads += 1; return page(); } },
    commitPage: async () => assert.fail(),
    signal: controller.signal,
    now: NOW,
  });
  assert.deepEqual(result, { status: 'stopped', processed: 0 });
  assert.equal(databaseReads, 0);
  assert.equal(providerReads, 0);
});

test('provider sync rejects malformed or oversized pages before opening a page-commit transaction', async () => {
  for (const invalidPage of [
    { ...page(), unexpected: true },
    { ...page(), nextCursor: '' },
    { ...page(), cursorExpiresAt: 'not-a-date' },
    { ...page(), items: Array.from({ length: 101 }, () => ({})) },
    { ...page(), items: [{ value: 'x'.repeat(300 * 1024) }] },
    { ...page(), items: [{ sourceRecordId: 'synthetic-17', claimNumber: 'x'.repeat(121) }] },
    { ...page(), items: [{ sourceRecordId: 'synthetic-17', propertyAddress: { private: 'unprojectable' } }] },
  ]) {
    const { database, state } = await setup();
    let transactions = 0;
    const original = database.withTenantTransaction;
    database.withTenantTransaction = async (operation) => { transactions += 1; return original(operation); };
    await assert.rejects(runProviderSyncPage({
      agencyId: AGENCY, source: 'ClaimWizard', database, keyRing: ring,
      adapter: { async readPage() { return invalidPage; } },
      commitPage: async () => {},
      now: NOW,
    }), /could not be processed safely/);
    assert.equal(transactions, 3,'the worker observes restart state, records a bounded attempt, then records its safe failure; malformed pages never open the page-commit transaction');
    assert.equal(state.sourceStatus.lastAttemptResult, 'failed');
    assert.equal(state.sourceStatus.lastAttemptFinishedAt, NOW.toISOString());
    assert.equal(state.checkpoint.version, 1);
  }
});

test('provider sync does not advance after the caller aborts during page application', async () => {
  const { database, state } = await setup();
  const controller = new AbortController();
  await assert.rejects(runProviderSyncPage({
    agencyId: AGENCY, source: 'ClaimWizard', database, keyRing: ring,
    adapter: { async readPage() { return page(); } },
    commitPage: async () => { controller.abort(); },
    signal: controller.signal,
    now: NOW,
  }), /could not be processed safely/);
  assert.equal(state.checkpoint.version, 1);
});

test('provider sync accepts an immutable provider page and still uses a sanitized clone', async () => {
  const { database, state } = await setup();
  let applied;
  const immutablePage = Object.freeze({ ...page(), items: Object.freeze(page().items.map((item) => Object.freeze(item))) });
  const result = await runProviderSyncPage({
    agencyId: AGENCY, source: 'ClaimWizard', database, keyRing: ring,
    adapter: { async readPage() { return immutablePage; } },
    commitPage: async ({ items }) => { applied = structuredClone(items); },
    now: NOW,
  });
  assert.equal(result.status, 'advanced');
  assert.deepEqual(applied, [{ sourceRecordId: 'synthetic-claim-17', lossType: 'wind', customFields: { client: {}, claim: {} }, mappingVersion: 1, mappedFieldVersions: [] }]);
  assert.equal(state.checkpoint.version, 2);
});
