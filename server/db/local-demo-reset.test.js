import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LOCAL_DEMO_DATABASE,
  LOCAL_DEMO_DATABASE_MARKER,
  LOCAL_DEMO_RESET_CONFIRMATION,
  localDemoResetContext,
  resetLocalDemoDatabase,
} from './local-demo-reset.js';

const baseEnv = () => ({
  OCS_RUNTIME: 'local-development',
  OCS_LOCAL_QA: '1',
  OCS_LOCAL_QA_DATABASE: LOCAL_DEMO_DATABASE,
  OCS_LOCAL_DB_PORT: '55432',
  ADMIN_DATABASE_URL: 'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local',
  DATABASE_URL: 'postgres://ocs_app:synthetic@127.0.0.1:55432/ocs_local',
});

function fakeClient({ marker = null, sessions = 0 } = {}) {
  const calls = [];
  const client = {
    async connect() { calls.push(['connect']); },
    async query(sql, params = []) {
      calls.push([sql, params]);
      if (sql.includes('FROM pg_database WHERE datname')) return marker === null
        ? { rowCount: 0, rows: [] }
        : { rowCount: 1, rows: [{ marker }] };
      if (sql.includes('FROM pg_stat_activity')) return { rowCount: 1, rows: [{ count: sessions }] };
      return { rowCount: 0, rows: [] };
    },
    async end() { calls.push(['end']); },
  };
  return { client, calls };
}

test('demo reset requires exact local runtime, reserved database, explicit flag, and loopback project URLs', () => {
  const args = [LOCAL_DEMO_RESET_CONFIRMATION];
  const context = localDemoResetContext({ env: baseEnv(), args });
  assert.equal(context.databaseName, 'ocs_qa_demo');
  assert.equal(context.adminUrl.pathname, '/ocs_qa_demo');
  assert.equal(context.appUrl.pathname, '/ocs_qa_demo');
  assert.equal(context.maintenanceUrl.pathname, '/postgres');
  assert.throws(() => localDemoResetContext({ env: { ...baseEnv(), OCS_RUNTIME: 'production' }, args }), /local-development/);
  assert.throws(() => localDemoResetContext({ env: { ...baseEnv(), OCS_LOCAL_QA_DATABASE: 'ocs_qa' }, args }), /ocs_qa_demo/);
  assert.throws(() => localDemoResetContext({ env: baseEnv(), args: [] }), /confirm-reset-ocs-qa-demo/);
  assert.throws(() => localDemoResetContext({ env: { ...baseEnv(), ADMIN_DATABASE_URL: 'postgres://ocs_admin:synthetic@db.example.invalid:55432/ocs_local' }, args }), /loopback hosts/);
  assert.throws(() => localDemoResetContext({ env: { ...baseEnv(), DATABASE_URL: 'postgres://ocs_app:synthetic@127.0.0.1:5432/ocs_local' }, args }), /ocs_local target/);
});

test('first demo fixture setup creates only the reserved database and runs migrations then seed', async () => {
  const fake = fakeClient();
  const childRuns = [];
  const result = await resetLocalDemoDatabase({
    env: baseEnv(), args: [LOCAL_DEMO_RESET_CONFIRMATION], ClientClass: class { constructor() { return fake.client; } },
    run: async (script, options) => childRuns.push({ script, options }),
  });
  assert.deepEqual(result, { databaseName: 'ocs_qa_demo', createdFresh: true, externalConnections: false });
  const sql = fake.calls.map(([statement]) => statement);
  assert.equal(sql.some((statement) => statement.startsWith('DROP DATABASE')), false);
  assert.ok(sql.includes('CREATE DATABASE "ocs_qa_demo"'));
  assert.ok(sql.some((statement) => statement.startsWith('COMMENT ON DATABASE "ocs_qa_demo"')));
  assert.equal(childRuns.length, 2);
  assert.match(childRuns[0].script, /migrate\.js$/);
  assert.match(childRuns[1].script, /seed\.js$/);
  for (const { options } of childRuns) {
    assert.equal(options.env.OCS_RUNTIME, 'local-development');
    assert.equal(options.env.OCS_LOCAL_QA_DATABASE, 'ocs_qa_demo');
    assert.equal(new URL(options.env.ADMIN_DATABASE_URL).pathname, '/ocs_qa_demo');
    assert.equal(new URL(options.env.DATABASE_URL).pathname, '/ocs_qa_demo');
  }
});

test('reset drops only a marked demo database and refuses to proceed while it has sessions', async () => {
  const fake = fakeClient({ marker: LOCAL_DEMO_DATABASE_MARKER, sessions: 1 });
  let childRuns = 0;
  await assert.rejects(resetLocalDemoDatabase({
    env: baseEnv(), args: [LOCAL_DEMO_RESET_CONFIRMATION], ClientClass: class { constructor() { return fake.client; } },
    run: async () => { childRuns += 1; },
  }), /Stop the isolated demo API/);
  assert.equal(fake.calls.some(([statement]) => statement.startsWith('DROP DATABASE')), false);
  assert.equal(childRuns, 0);
});

test('reset refuses to drop an unmarked database with the reserved name', async () => {
  const fake = fakeClient({ marker: 'created by another local tool', sessions: 0 });
  await assert.rejects(resetLocalDemoDatabase({
    env: baseEnv(), args: [LOCAL_DEMO_RESET_CONFIRMATION], ClientClass: class { constructor() { return fake.client; } },
    run: async () => assert.fail('migrations must not run after refusing the target'),
  }), /unmarked database/);
  assert.equal(fake.calls.some(([statement]) => statement.startsWith('DROP DATABASE')), false);
});

test('marked demo reset drops only ocs_qa_demo and restores synthetic fixtures', async () => {
  const fake = fakeClient({ marker: LOCAL_DEMO_DATABASE_MARKER, sessions: 0 });
  const childRuns = [];
  const result = await resetLocalDemoDatabase({
    env: baseEnv(), args: [LOCAL_DEMO_RESET_CONFIRMATION], ClientClass: class { constructor() { return fake.client; } },
    run: async (script) => childRuns.push(script),
  });
  assert.deepEqual(result, { databaseName: 'ocs_qa_demo', createdFresh: false, externalConnections: false });
  const drops = fake.calls.map(([statement]) => statement).filter((statement) => statement.startsWith('DROP DATABASE'));
  assert.deepEqual(drops, ['DROP DATABASE "ocs_qa_demo"']);
  assert.equal(childRuns.length, 2);
});
