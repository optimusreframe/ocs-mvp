import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { assertOcsTestDatabaseUrl, localAdminDatabaseUrl } from '../db/local-config.js';
import { HISTORICAL_MIGRATION_ROLE_CATALOG as catalog } from '../db/historical-role-inspection.js';
import { applyMigrationsFromDirectory } from '../db/migration-runner.js';
import { administrativeWorkspace } from './administrative-schema-fixture.js';

const url = assertOcsTestDatabaseUrl(localAdminDatabaseUrl(), 'ocs_admin');
const client = new pg.Client({ connectionString: url.href }); await client.connect(); after(() => client.end());
const directory = fileURLToPath(new URL('../db/migrations/', import.meta.url));
const migrationFileCount=(await readdir(directory)).filter(name=>name.endsWith('.sql')).length;
const mutates = sql => /^\s*(CREATE|ALTER|COMMENT|GRANT|REVOKE|INSERT|UPDATE|DELETE)\b/i.test(sql);
const reject = code => error => error.code === code && !/SCRAM|synthetic-private-canary/.test(error.message);
const ledger = () => client.query('SELECT name,checksum FROM schema_migrations ORDER BY name').then(x => x.rows);
function observed() { const calls = []; return { calls, db: { query: (q, args) => { calls.push(q); return client.query(q, args); } } }; }
const quote = s => "'" + s.replaceAll("'", "''") + "'";
async function marker(role) { return (await client.query("SELECT shobj_description(oid,'pg_authid') AS value FROM pg_roles WHERE rolname=$1", [role])).rows[0].value; }

test('applied no-op verifies all 19 current roles under shared catalog locks without role DCL or credential changes', async () => {
  const before = (await client.query("SELECT oid,rolname,rolcanlogin,rolbypassrls,rolpassword IS NOT NULL AS password,shobj_description(oid,'pg_authid') AS marker FROM pg_authid WHERE rolname=ANY($1) ORDER BY rolname", [catalog.map(r => r.role)])).rows;
  const checks = []; let locks;
  const proxy = { query: async (sql, args) => {
    if (sql.includes('FROM pg_catalog.pg_authid r WHERE')) {
      checks.push(args[0]);
      locks = (await client.query("SELECT relation::regclass::text AS relation,database FROM pg_locks WHERE pid=pg_backend_pid() AND mode='ShareRowExclusiveLock' ORDER BY relation::regclass::text")).rows;
    }
    assert.ok(!/^(CREATE|ALTER|COMMENT|GRANT|REVOKE) ROLE/.test(sql)); return client.query(sql, args);
  } };
  assert.deepEqual(await applyMigrationsFromDirectory(proxy, directory), { appliedCount: 0, backfilledCount: 0, migrationCount: migrationFileCount });
  assert.deepEqual(checks.sort(), catalog.map(r => r.role).sort());
  assert.deepEqual(locks, ['pg_auth_members', 'pg_authid', 'pg_db_role_setting'].map(relation => ({ relation, database: 0 })));
  assert.deepEqual((await client.query("SELECT oid,rolname,rolcanlogin,rolbypassrls,rolpassword IS NOT NULL AS password,shobj_description(oid,'pg_authid') AS marker FROM pg_authid WHERE rolname=ANY($1) ORDER BY rolname", [catalog.map(r => r.role)])).rows, before);
});

test('each of 19 applied roles rejects incompatible attributes before any ledger or schema mutation without repair', async () => {
  const before = await ledger();
  for (const row of catalog) {
    const hostile = row.login ? 'INHERIT' : 'LOGIN', restore = row.login ? 'NOINHERIT' : 'NOLOGIN';
    await client.query(`ALTER ROLE ${row.role} ${hostile}`);
    try {
      const { db, calls } = observed();
      await assert.rejects(applyMigrationsFromDirectory(db, directory), reject('OCS_MIGRATION_ROLE_INCOMPATIBLE'));
      assert.ok(!calls.some(mutates)); assert.equal(calls.at(-1), 'ROLLBACK'); assert.deepEqual(await ledger(), before);
      assert.equal((await client.query('SELECT rolcanlogin AS login,rolinherit AS inherit FROM pg_roles WHERE rolname=$1', [row.role])).rows[0][row.login ? 'inherit' : 'login'], true);
    } finally { await client.query(`ALTER ROLE ${row.role} ${restore}`); }
  }
});

test('all 19 missing markers reject applied state without adopting or writing a marker', async () => {
  for (const { role } of catalog) {
    const original = await marker(role); await client.query(`COMMENT ON ROLE ${role} IS NULL`);
    try {
      const { db, calls } = observed(); await assert.rejects(applyMigrationsFromDirectory(db, directory), reject('OCS_MIGRATION_ROLE_UNATTESTED'));
      assert.ok(!calls.some(mutates)); assert.equal(await marker(role), null);
    } finally { await client.query(`COMMENT ON ROLE ${role} IS ${quote(original)}`); }
  }
});

test('application membership is rejected on every applied profile while legitimate worker memberships survive no-op', async () => {
  for (const { role } of catalog) {
    await client.query(`GRANT ${role} TO ocs_app`);
    try { const { db, calls } = observed(); await assert.rejects(applyMigrationsFromDirectory(db, directory), reject('OCS_MIGRATION_ROLE_INCOMPATIBLE')); assert.ok(!calls.some(mutates)); }
    finally { await client.query(`REVOKE ${role} FROM ocs_app`); }
  }
  assert.equal((await applyMigrationsFromDirectory(client, directory)).appliedCount, 0);
});

test('actually absent applied role rejects rather than recreating its identity', async () => {
  const role = 'ocs_template_source_intent_transition', renamed = `ocs_preflight_${process.pid}_${randomBytes(4).toString('hex')}`;
  assert.ok(catalog.some(r => r.role === role));
  const oid = (await client.query('SELECT oid FROM pg_roles WHERE rolname=$1', [role])).rows[0].oid;
  await client.query(`ALTER ROLE ${role} RENAME TO ${renamed}`);
  try {
    const { db, calls } = observed(); await assert.rejects(applyMigrationsFromDirectory(db, directory), reject('OCS_MIGRATION_ROLE_INCOMPATIBLE'));
    assert.ok(!calls.some(mutates)); assert.equal((await client.query('SELECT count(*)::int AS n FROM pg_roles WHERE rolname=$1', [role])).rows[0].n, 0);
  } finally { await client.query(`ALTER ROLE ${renamed} RENAME TO ${role}`); }
  assert.equal((await client.query('SELECT oid FROM pg_roles WHERE rolname=$1', [role])).rows[0].oid, oid);
});

test('hostile applied role blocks earlier pending DDL and legacy checksum backfill', async t => {
  const root = await administrativeWorkspace(t), dir = path.join(root, 'server/db/migrations');
  await writeFile(path.join(dir, '000_synthetic_preflight_probe.sql'), 'CREATE TABLE synthetic_preflight_pending(id integer);');
  const first = (await ledger())[0], role = catalog.at(-1).role;
  await client.query('UPDATE schema_migrations SET checksum=NULL WHERE name=$1', [first.name]);
  await client.query(`ALTER ROLE ${role} LOGIN`);
  try {
    const { db, calls } = observed(); await assert.rejects(applyMigrationsFromDirectory(db, dir), reject('OCS_MIGRATION_ROLE_INCOMPATIBLE'));
    assert.ok(!calls.some(mutates));
    assert.equal((await client.query('SELECT checksum FROM schema_migrations WHERE name=$1', [first.name])).rows[0].checksum, null);
    assert.equal((await client.query("SELECT to_regclass('public.synthetic_preflight_pending') AS relation")).rows[0].relation, null);
  } finally { await client.query(`ALTER ROLE ${role} NOLOGIN`); await client.query('UPDATE schema_migrations SET checksum=$2 WHERE name=$1', [first.name, first.checksum]); }
});

test('preflight waits on another database global-role DCL and observes its commit or rollback before verification', async () => {
  const database = `ocs_preflight_${process.pid}_${randomBytes(5).toString('hex')}`;
  await client.query(`CREATE DATABASE ${database}`);
  const target = new URL(url.href); target.pathname = `/${database}`;
  const blocker = new pg.Client({ connectionString: target.href }), observer = new pg.Client({ connectionString: url.href });
  const role = catalog.at(-1).role;
  await blocker.connect(); await observer.connect();
  try {
    for (const commit of [false, true]) {
      await blocker.query('BEGIN'); await blocker.query(`ALTER ROLE ${role} LOGIN`);
      const { db, calls } = observed();
      const running = applyMigrationsFromDirectory(db, directory).then(value => ({ value }), error => ({ error }));
      let waiting;
      try {
        for (let i = 0; i < 100; i++) {
          waiting = (await observer.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE pid=$1 AND database=0 AND NOT granted AND mode='ShareRowExclusiveLock') AS waiting", [client.processID])).rows[0].waiting;
          if (waiting) break; await delay(20);
        }
        assert.equal(waiting, true); assert.ok(!calls.some(mutates));
      } finally { await blocker.query(commit ? 'COMMIT' : 'ROLLBACK'); }
      const outcome = await running;
      try { if (commit) { assert.equal(outcome.error?.code, 'OCS_MIGRATION_ROLE_INCOMPATIBLE'); assert.ok(!calls.some(mutates)); } else { assert.equal(outcome.error, undefined); assert.equal(outcome.value.appliedCount, 0); } }
      finally { if (commit) await blocker.query(`ALTER ROLE ${role} NOLOGIN`); }
    }
  } finally { await blocker.end(); await observer.end(); await client.query(`DROP DATABASE ${database}`); }
});
