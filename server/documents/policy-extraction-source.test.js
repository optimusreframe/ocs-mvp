import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { readLeasedPolicyExtractionSource } from './policy-extraction-source.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const actorId = '22222222-2222-4222-8222-222222222222';
const documentId = '33333333-3333-4333-8333-333333333333';
const jobId = '44444444-4444-4444-8444-444444444444';
const bytes = Buffer.from('%PDF-1.7 synthetic policy source');
const sha256 = createHash('sha256').update(bytes).digest('hex');

function fixture({ failCommit = false, failRollback = false } = {}) {
  const operations = [];
  let returnedBytes;
  const source = {
    job_id: jobId,
    agency_id: agencyId,
    client_id: randomUUID(),
    document_id: documentId,
    storage_key: `${agencyId}/${documentId}/${sha256}.quarantine`,
    source_content_sha256: sha256,
    byte_size: String(bytes.length),
    document_type: 'policy_source',
    classification: 'internal',
    visibility: 'internal',
    document_status: 'available_internal',
    scan_status: 'clean',
    media_type: 'application/pdf',
  };
  const client = {
    async query(sql) {
      operations.push(sql);
      if (sql === 'ROLLBACK' && failRollback) throw new Error('synthetic rollback failure');
      if (sql === 'SELECT * FROM app_read_leased_policy_extraction_source($1,$2,$3)') return { rows: [source] };
      if (sql === 'COMMIT' && failCommit) throw new Error('synthetic private transaction failure');
      return { rows: [] };
    },
    release(destroy = false) { operations.push(destroy ? 'DESTROY' : 'RELEASE'); },
  };
  const pool = { async connect() { return client; } };
  const privateStorageAdapter = {
    kind: 'synthetic-policy-storage',
    async write() {},
    async read() { returnedBytes = Buffer.from(bytes); return returnedBytes; },
    async remove() {},
  };
  return { pool, privateStorageAdapter, operations, get returnedBytes() { return returnedBytes; } };
}

const lease = Object.freeze({ agency_id: agencyId, id: jobId, lease_token: '55555555-5555-4555-8555-555555555555', lease_actor_id: actorId });

test('leased source returns verified bytes after commit and leaves the lease transaction closed', async () => {
  const testFixture = fixture();
  const result = await readLeasedPolicyExtractionSource({ pool: testFixture.pool, privateStorageAdapter: testFixture.privateStorageAdapter, lease });
  assert.deepEqual(result.bytes, bytes);
  assert.deepEqual(testFixture.operations.slice(-2), ['COMMIT', 'RELEASE']);
});

test('leased source zeroes verified bytes when commit fails and returns only a safe error', async () => {
  const testFixture = fixture({ failCommit: true });
  await assert.rejects(
    readLeasedPolicyExtractionSource({ pool: testFixture.pool, privateStorageAdapter: testFixture.privateStorageAdapter, lease }),
    (error) => error.code === 'POLICY_SOURCE_INVALID' && !error.message.includes('synthetic private transaction failure'),
  );
  assert.ok(testFixture.returnedBytes.every((byte) => byte === 0));
  assert.deepEqual(testFixture.operations.slice(-2), ['ROLLBACK', 'RELEASE']);
});

test('leased source destroys its pooled client when rollback cannot be confirmed',async()=>{
  const testFixture=fixture({failCommit:true,failRollback:true});
  await assert.rejects(readLeasedPolicyExtractionSource({pool:testFixture.pool,privateStorageAdapter:testFixture.privateStorageAdapter,lease}),error=>error.code==='POLICY_SOURCE_INVALID');
  assert.ok(testFixture.returnedBytes.every(byte=>byte===0));
  assert.deepEqual(testFixture.operations.slice(-2),['ROLLBACK','DESTROY']);
});
