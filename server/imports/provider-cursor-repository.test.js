import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  advanceEncryptedProviderCheckpoint,
  createEncryptedProviderCheckpoint,
  listProviderCursorKeyIds,
  readEncryptedProviderCheckpoint,
} from './provider-cursor-repository.js';

const AGENCY = '84a2b1d5-68bb-4a63-a2b7-61ffbe987001';
const NOW = new Date('2026-11-07T12:00:00Z');
const ring = { activeKeyId: 'cursor-v1', keys: new Map([['cursor-v1', randomBytes(32)]]) };

function row(overrides = {}) {
  return {
    agencyId: AGENCY,
    source: 'Google Sheets',
    status: 'ready',
    cursorExpiresAt: '2026-11-07T13:00:00.000Z',
    version: 1,
    snapshotGeneration: 1,
    pageCount: 0,
    consecutiveFailures: 0,
    retryExhausted: false,
    nextRetryAt: null,
    updatedAt: '2026-11-07T12:00:00.000Z',
    ...overrides,
  };
}

test('provider cursor repository persists only ciphertext and returns metadata on create', async () => {
  const cursor = 'sensitive-provider-cursor-value';
  let call;
  const database = { async query(sql, parameters) { call = { sql, parameters }; return { rows: [row()] }; } };
  const result = await createEncryptedProviderCheckpoint({
    database, agencyId: AGENCY, source: 'Google Sheets', cursor,
    cursorExpiresAt: '2026-11-07T13:00:00Z', keyRing: ring, now: NOW,
  });
  assert.equal(result.version, 1);
  assert.equal(result.cursor, undefined);
  assert.match(call.sql, /INSERT INTO provider_import_sync_checkpoints/);
  assert.ok(Buffer.isBuffer(call.parameters[3]));
  assert.equal(call.parameters[3].includes(Buffer.from(cursor)), false);
  assert.equal(JSON.stringify(call.parameters).includes(cursor), false);
});

test('provider cursor repository advances with expected version and does not return plaintext', async () => {
  let call;
  const database = { async query(sql, parameters) { call = { sql, parameters }; return { rows: [row({ version: 2, pageCount: 1 })] }; } };
  const updated = await advanceEncryptedProviderCheckpoint({
    database, agencyId: AGENCY, source: 'Google Sheets', expectedVersion: 1,
    cursor: 'cursor-page-2-secret', cursorExpiresAt: '2026-11-07T13:00:00Z', keyRing: ring, now: NOW,
  });
  assert.match(call.sql, /WHERE agency_id=\$1 AND source=\$2 AND version=\$3 AND status='ready'/);
  assert.equal(call.parameters[2], 1);
  assert.equal(updated.version, 2);
  assert.equal(updated.pageCount, 1);
  assert.equal(updated.cursor, undefined);
  assert.equal(JSON.stringify(call.parameters).includes('cursor-page-2-secret'), false);
});

test('provider cursor repository decrypts only after tenant/source lookup and verifies key metadata', async () => {
  const cursor = 'cursor-readable-only-by-sync-worker';
  let envelope;
  let keyId;
  const writer = { async query(_sql, parameters) { envelope = parameters[3]; keyId = parameters[2]; return { rows: [row()] }; } };
  await createEncryptedProviderCheckpoint({
    database: writer, agencyId: AGENCY, source: 'Google Sheets', cursor,
    cursorExpiresAt: '2026-11-07T13:00:00Z', keyRing: ring, now: NOW,
  });
  let select;
  const reader = { async query(sql, parameters) {
    select = { sql, parameters };
    return { rows: [{ ...row(), cursorEnvelope: envelope, cursorKeyId: keyId }] };
  } };
  const result = await readEncryptedProviderCheckpoint({ database: reader, agencyId: AGENCY, source: 'Google Sheets', keyRing: ring });
  assert.match(select.sql, /WHERE agency_id=\$1 AND source=\$2/);
  assert.equal(select.parameters[0], AGENCY);
  assert.equal(result.cursor, cursor);
  assert.equal(result.version, 1);
  assert.equal(Object.isFrozen(result), true);
});

test('provider checkpoint repository rejects invalid expiry, versions, duplicate scope and key metadata', async () => {
  let callCount = 0;
  const db = { async query() { callCount += 1; return { rows: [] }; } };
  await assert.rejects(createEncryptedProviderCheckpoint({
    database: db, agencyId: AGENCY, source: 'Airtable', cursor: 'cursor',
    cursorExpiresAt: '2026-11-08T12:00:01Z', keyRing: ring, now: NOW,
  }), /next 24 hours/);
  await assert.rejects(advanceEncryptedProviderCheckpoint({
    database: db, agencyId: AGENCY, source: 'Airtable', expectedVersion: 0, cursor: 'cursor',
    cursorExpiresAt: '2026-11-07T13:00:00Z', keyRing: ring, now: NOW,
  }), /version or time is invalid/);
  await assert.rejects(createEncryptedProviderCheckpoint({
    database: db, agencyId: AGENCY, source: 'Airtable', cursor: 'cursor',
    cursorExpiresAt: '2026-11-07T13:00:00Z', keyRing: ring, now: NOW,
  }), /already exists or is outside/);
  assert.equal(callCount, 1);

  const envelope = Buffer.alloc(64);
  await assert.rejects(readEncryptedProviderCheckpoint({
    database: { async query() { return { rows: [{ ...row({ source: 'Airtable' }), cursorEnvelope: envelope, cursorKeyId: 'cursor-v1' }] }; } },
    agencyId: AGENCY, source: 'Airtable', keyRing: ring,
  }), /envelope is invalid/);
});

test('provider cursor key inventory returns tenant-scoped IDs only and validates database output', async () => {
  let call;
  const database = { async query(sql, parameters) {
    call = { sql, parameters };
    return { rows: [{ keyId: 'cursor-v1' }, { keyId: 'cursor-v2' }] };
  } };
  const keyIds = await listProviderCursorKeyIds({ database, agencyId: AGENCY });
  assert.deepEqual(keyIds, ['cursor-v1', 'cursor-v2']);
  assert.equal(Object.isFrozen(keyIds), true);
  assert.match(call.sql, /WHERE agency_id=\$1[\s\S]*GROUP BY cursor_key_id[\s\S]*ORDER BY cursor_key_id/);
  assert.deepEqual(call.parameters, [AGENCY]);
  await assert.rejects(listProviderCursorKeyIds({ database, agencyId: 'not-an-agency' }), /scope is invalid/);
  await assert.rejects(listProviderCursorKeyIds({
    database: { async query() { return { rows: [{ keyId: 'bad key' }] }; } }, agencyId: AGENCY,
  }), /key inventory is invalid/);
});
