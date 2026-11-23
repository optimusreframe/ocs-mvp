import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDocumentScanWorker } from '../documents/scan-worker.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const leased = { id: '21111111-1111-4111-8111-111111111111', storageKey: 'synthetic/demo.quarantine', contentSha256: 'a'.repeat(64), byteSize: 12, scanAttempts: 1, leaseToken: '31111111-1111-4111-8111-111111111111' };

function createLeasePool() {
  const statements = [];
  const client = {
    async query(sql) {
      statements.push(sql);
      if (sql.includes('app_lease_document_scan_job')) return { rows: [leased] };
      if (sql.includes('app_finish_document_scan_fenced')) throw new Error('cancelled scan must not finish its lease');
      return { rows: [] };
    },
    release() {},
  };
  return { statements, async connect() { return client; } };
}

test('scan worker never finishes a lease when shutdown races a clean scanner result', async () => {
  const pool = createLeasePool();
  const controller = new AbortController();
  let receivedSignal;
  const worker = createDocumentScanWorker({
    pool,
    documentRoot: '/tmp/ocs-synthetic-private-storage',
    agencyId,
    scan: async (input) => {
      receivedSignal = input.signal;
      controller.abort();
      return { status: 'clean', reason: 'synthetic_late_result' };
    },
  });

  assert.deepEqual(await worker.processOne({ signal: controller.signal }), { status: 'interrupted' });
  assert.equal(receivedSignal, controller.signal);
  assert.equal(pool.statements.some((sql) => sql.includes('app_finish_document_scan_fenced')), false);
});

test('scan worker rolls back a finished result when shutdown arrives before transaction commit', async () => {
  const statements = [];
  const controller = new AbortController();
  const client = {
    async query(sql) {
      statements.push(sql);
      if (sql.includes('app_lease_document_scan_job')) return { rows: [leased] };
      if (sql.includes('app_finish_document_scan_fenced')) {
        controller.abort();
        return { rows: [{ status: 'clean', retryAfterSeconds: null }] };
      }
      return { rows: [] };
    },
    release() {},
  };
  const worker = createDocumentScanWorker({
    pool: { async connect() { return client; } },
    documentRoot: '/tmp/ocs-synthetic-private-storage',
    agencyId,
    scan: async () => ({ status: 'clean', reason: 'synthetic_clean' }),
  });

  assert.deepEqual(await worker.processOne({ signal: controller.signal }), { status: 'interrupted' });
  const finishIndex = statements.findIndex((sql) => sql.includes('app_finish_document_scan_fenced'));
  assert.notEqual(finishIndex, -1);
  const terminalStatements = statements.slice(finishIndex + 1);
  assert.ok(terminalStatements.includes('ROLLBACK'), 'the uncommitted fenced result is rolled back');
  assert.equal(terminalStatements.includes('COMMIT'), false, 'shutdown prevents the result transaction from committing');
});

test('scan worker does not lease a new document after shutdown was requested', async () => {
  const pool = createLeasePool();
  const controller = new AbortController();
  controller.abort();
  const worker = createDocumentScanWorker({ pool, documentRoot: '/tmp/ocs-synthetic-private-storage', agencyId, scan: async () => assert.fail('scanner must not start') });

  assert.deepEqual(await worker.processOne({ signal: controller.signal }), { status: 'interrupted' });
  assert.equal(pool.statements.length, 0);
});

test('scan worker destroys a pooled client when lease rollback cannot be confirmed',async()=>{
  const statements=[];let releaseValue;const client={async query(sql){statements.push(sql);if(sql.includes('app_lease_document_scan_job'))throw new Error('synthetic lease query failure');if(sql==='ROLLBACK')throw new Error('synthetic rollback failure');return{rows:[]}},release(destroy=false){releaseValue=destroy}};
  const worker=createDocumentScanWorker({pool:{async connect(){return client}},documentRoot:'/tmp/ocs-synthetic-private-storage',agencyId,scan:async()=>({status:'clean'})});
  await assert.rejects(worker.processOne(),/synthetic lease query failure/);
  assert.equal(releaseValue,true);assert.deepEqual(statements.slice(-1),['ROLLBACK']);
});

test('scan worker destroys a pooled client when finish rollback cannot be confirmed',async()=>{
  const statements=[];let releaseValue;const client={async query(sql){statements.push(sql);if(sql.includes('app_lease_document_scan_job'))return{rows:[leased]};if(sql.includes('app_finish_document_scan_fenced'))throw new Error('synthetic finish query failure');if(sql==='ROLLBACK')throw new Error('synthetic rollback failure');return{rows:[]}},release(destroy=false){releaseValue=destroy}};
  const worker=createDocumentScanWorker({pool:{async connect(){return client}},documentRoot:'/tmp/ocs-synthetic-private-storage',agencyId,scan:async()=>({status:'clean',reason:'synthetic_clean'})});
  await assert.rejects(worker.processOne(),/synthetic finish query failure/);
  assert.equal(releaseValue,true);assert.deepEqual(statements.slice(-1),['ROLLBACK']);
});
