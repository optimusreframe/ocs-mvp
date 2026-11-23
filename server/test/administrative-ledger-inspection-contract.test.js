import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inspectAdministrativeLedger as inspect } from '../db/administrative-schema.js';
const names = (await readdir(new URL('../db/migrations/', import.meta.url))).filter(n => n.endsWith('.sql')).sort();
const rows = await Promise.all(names.map(async name => ({ name, checksum: createHash('sha256').update(await readFile(new URL(`../db/migrations/${name}`, import.meta.url))).digest('hex') })));
function fixture({ appliedRows = [], exists = true, checksums = true, error = false } = {}) {
  const queries = []; let released;
  return { queries, get released() { return released; }, pool: { connect: async () => ({
    query: async sql => { queries.push(sql); if (error) throw new Error('synthetic-private-canary'); return { rows: sql.includes('to_regclass') ? [{ tableExists: exists, checksumColumnExists: checksums }] : sql.startsWith('SELECT name,') ? appliedRows : [] }; },
    release: value => { released = value; },
  }) } };
}

test('inspection validates explicit pool and schema before connecting, including prototype-like names', async () => {
  const pool = { connect: () => assert.fail('invalid options must not connect') };
  for (const options of [undefined, {}, { pool }, { pool, schema: '__proto__' }, { pool, schema: 'constructor' }, { pool: {}, schema: 'tenant' }]) await assert.rejects(inspect(options), TypeError);
});

test('full source comparison reports current with a closed frozen DTO and no fingerprints or execution authority', async () => {
  const f = fixture({ appliedRows: rows }), result = await inspect({ pool: f.pool, schema: 'tenant', directory: '/synthetic-private-canary' });
  assert.equal(result.status, 'review_required'); assert.equal(result.ledgerState, 'current');
  assert.deepEqual(result.counts, { applied: rows.length, source: rows.length, pending: 0, issues: 0, unknownApplied: 0 });
  assert.equal(result.authorityGranted, false); assert.equal(result.productionEvidence, false);
  assert.deepEqual(Object.keys(result).sort(), ['status','schema','readOnly','metadataOnly','ledgerState','counts','issues','pending','authorityGranted','productionEvidence'].sort());
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.counts) && Object.isFrozen(result.pending) && Object.isFrozen(result.issues));
  const wire = JSON.stringify(result); assert.ok(!wire.includes(rows[0].checksum) && !/Checksum|databaseName|synthetic-private-canary/.test(wire));
  assert.equal(f.queries[0], 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); assert.equal(f.queries.at(-1), 'COMMIT'); assert.equal(f.released, false);
  assert.ok(f.queries.every(q => !/\b(CREATE|ALTER|INSERT|UPDATE|DELETE|GRANT|REVOKE)\b/.test(q)));
});

test('empty, pending, legacy and drift remain distinct without writes or checksum disclosure', async () => {
  for (const [options, state] of [[{ exists: false },'empty'],[{},'pending'],[{ appliedRows: [{ name: rows[0].name, checksum: null }], checksums: false },'legacy_unverified'],[{ appliedRows: [{ name: rows[0].name, checksum: '0'.repeat(64) }] },'drift']]) {
    const f = fixture(options), result = await inspect({ pool: f.pool, schema: 'tenant' });
    assert.equal(result.ledgerState, state); assert.equal(result.status, 'review_required');
    assert.ok(result.pending.length >= 411); assert.ok(!JSON.stringify(result).includes('000000000000'));
    if (state === 'drift') assert.deepEqual(result.issues, [{ migration: rows[0].name, status: 'drift' }]);
  }
});

test('unknown applied names are counted without exporting arbitrary ledger names or hash prefixes', async () => {
  const f = fixture({ appliedRows: [...rows, { name: '999_synthetic_private_canary.sql', checksum: 'a'.repeat(64) }] });
  const result = await inspect({ pool: f.pool, schema: 'tenant' });
  assert.equal(result.ledgerState, 'source_missing'); assert.equal(result.counts.unknownApplied, 1); assert.equal(result.counts.issues, 1);
  assert.deepEqual(result.issues, []); assert.ok(!/canary|aaaaaaaaaaaa/.test(JSON.stringify(result)));
});

test('malformed ledger data and oversized inventories return unavailable rather than current or leaking input', async () => {
  for (const appliedRows of [[{ name: '../synthetic-private-canary', checksum: null }], [{ name: rows[0].name, checksum: 'synthetic-private-canary' }], [rows[0],rows[0]], Array.from({ length: 10001 }, () => rows[0])]) {
    const f = fixture({ appliedRows }), result = await inspect({ pool: f.pool, schema: 'tenant' });
    assert.equal(result.status, 'unavailable'); assert.equal(result.counts, undefined); assert.equal(f.queries.at(-1), 'ROLLBACK'); assert.equal(f.released, true);
    assert.ok(!JSON.stringify(result).includes('canary'));
  }
});

test('connection or metadata failure has one bounded unavailable DTO and discards acquired clients', async () => {
  const f = fixture({ error: true });
  const failed = await inspect({ pool: f.pool, schema: 'tenant' });
  assert.equal(failed.status, 'unavailable'); assert.equal(f.released, true);
  assert.deepEqual(await inspect({ pool: { connect: async () => { throw new Error('synthetic-private-canary'); } }, schema: 'tenant' }), failed);
  assert.ok(!JSON.stringify(failed).includes('canary'));
});
