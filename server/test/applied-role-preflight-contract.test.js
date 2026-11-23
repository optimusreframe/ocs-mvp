import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyMigrationsFromDirectory } from '../db/migration-runner.js';
import { migrationChecksum } from '../db/migration-checksum.js';

const name = '405_template_source_bindings.sql';
const source = await readFile(new URL(`../db/migrations/${name}`, import.meta.url), 'utf8');
async function directory(t, files = { [name]: source }) {
  const root = await mkdtemp(path.join(tmpdir(), 'ocs-applied-role-contract-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [file, sql] of Object.entries(files)) await writeFile(path.join(root, file), sql);
  return root;
}
function fixture({ compatible = true, attested = true, missing = false, checksum = migrationChecksum(source) } = {}) {
  const calls = [];
  return { calls, client: { query: async (sql, args) => {
    calls.push({ sql, args });
    if (sql.includes("to_regclass('public.schema_migrations')")) return { rows: [{ tableExists: true, checksumColumnExists: true }] };
    if (sql.startsWith('SELECT name, checksum')) return { rows: [{ name, checksum }] };
    if (sql.includes('FROM pg_catalog.pg_authid r WHERE')) return { rows: missing ? [] : [{ compatible, attested }] };
    return { rows: [] };
  } } };
}
const mutates = sql => /^\s*(CREATE|ALTER|COMMENT|GRANT|REVOKE|INSERT|UPDATE|DELETE)\b/i.test(sql);

test('applied hostile role blocks before ledger DDL or checksum backfill without repair', async t => {
  const root = await directory(t), { client, calls } = fixture({ compatible: false, checksum: null });
  await assert.rejects(applyMigrationsFromDirectory(client, root), { code: 'OCS_MIGRATION_ROLE_INCOMPATIBLE' });
  assert.equal(calls.some(x => mutates(x.sql)), false); assert.equal(calls.at(-1).sql, 'ROLLBACK');
});

test('missing or unmarked applied roles fail without role recreation or authority changes', async t => {
  const root = await directory(t);
  for (const [options, code] of [[{ missing: true }, 'OCS_MIGRATION_ROLE_INCOMPATIBLE'], [{ attested: false }, 'OCS_MIGRATION_ROLE_UNATTESTED']]) {
    const { client, calls } = fixture(options);
    await assert.rejects(applyMigrationsFromDirectory(client, root), { code });
    assert.equal(calls.some(x => mutates(x.sql)), false); assert.equal(calls.at(-1).sql, 'ROLLBACK');
  }
});

test('compatible applied roles commit verification before any legacy checksum or ledger mutation', async t => {
  const root = await directory(t), { client, calls } = fixture({ checksum: null });
  assert.deepEqual(await applyMigrationsFromDirectory(client, root), { appliedCount: 0, backfilledCount: 1, migrationCount: 1 });
  const commit = calls.findIndex(x => x.sql === 'COMMIT'), firstMutation = calls.findIndex(x => mutates(x.sql));
  assert.ok(commit > calls.findIndex(x => x.sql.includes('FROM pg_catalog.pg_authid r WHERE')));
  assert.ok(firstMutation > commit); assert.equal(calls.filter(x => x.sql.startsWith('LOCK TABLE')).length, 1);
  assert.ok(!calls.some(x => /^(CREATE|ALTER|COMMENT|GRANT|REVOKE) ROLE/.test(x.sql)));
});

test('checksum drift precedes any role verification transaction', async t => {
  const root = await directory(t), { client, calls } = fixture({ compatible: false, checksum: '0'.repeat(64) });
  await assert.rejects(applyMigrationsFromDirectory(client, root), { code: 'OCS_MIGRATION_DRIFT' });
  assert.ok(!calls.some(x => x.sql === 'BEGIN' || mutates(x.sql)));
});

test('all 19 applied descriptors are verified under one catalog lock before ledger DDL', async t => {
  const { HISTORICAL_MIGRATION_ROLE_CATALOG: catalog } = await import('../db/historical-role-inspection.js');
  const files = {};
  for (const row of catalog) files[row.migration] = await readFile(new URL(`../db/migrations/${row.migration}`, import.meta.url), 'utf8');
  const root = await directory(t, files), calls = [], checked = [];
  await applyMigrationsFromDirectory({ query: async (sql, args) => {
    calls.push(sql);
    if (sql.includes("to_regclass('public.schema_migrations')")) return { rows: [{ tableExists: true, checksumColumnExists: true }] };
    if (sql.startsWith('SELECT name, checksum')) return { rows: Object.entries(files).map(([name, source]) => ({ name, checksum: migrationChecksum(source) })) };
    if (sql.includes('FROM pg_catalog.pg_authid r WHERE')) { checked.push(args[0]); return { rows: [{ compatible: true, attested: true }] }; }
    return { rows: [] };
  } }, root);
  assert.deepEqual(checked.sort(), catalog.map(x => x.role).sort());
  assert.equal(calls.filter(q => q.startsWith('LOCK TABLE')).length, 1);
  assert.ok(calls.findIndex(q => q === 'COMMIT') < calls.findIndex(mutates));
});

test('verification rejects unissued or independently extracted group children before querying', async () => {
  const { verifyAppliedHistoricalGlobalRoles, historicalGlobalRoleRecipe } = await import('../db/migration-global-roles.js');
  const { migrationSqlBody } = await import('../db/migration-runner.js');
  const name = '249_guard_backup_expiry_with_tenant_holds.sql';
  const sql = await readFile(new URL(`../db/migrations/${name}`, import.meta.url), 'utf8');
  const recipe = historicalGlobalRoleRecipe(name, sql, migrationSqlBody(sql));
  const client = { query: () => assert.fail('unissued input must not query') };
  for (const value of [null, [{}], [recipe.roles[0]]]) await assert.rejects(verifyAppliedHistoricalGlobalRoles(client, value), { code: 'OCS_MIGRATION_ROLE_SOURCE_DRIFT' });
  await verifyAppliedHistoricalGlobalRoles(client, []);
});
