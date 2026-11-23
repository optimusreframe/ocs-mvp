import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareLocalQa } from './prepare-qa.js';

const target = 'ocs_qa_wave1354';
const baseEnv = () => ({ OCS_LOCAL_QA_DATABASE: target, OCS_LOCAL_DB_PORT: '55432' });

function fakeAdmin({ exists = false } = {}) {
  const calls = [];
  const client = {
    async connect() { calls.push(['connect']); },
    async query(sql, params = []) {
      calls.push([sql, params]);
      if (sql.includes('FROM pg_database WHERE datname')) return { rowCount: exists ? 1 : 0, rows: [] };
      return { rowCount: 0, rows: [] };
    },
    async end() { calls.push(['end']); },
  };
  return { client, calls };
}

test('QA preparation refuses an existing database with active runtime sessions before migrations or seed', async () => {
  const fake = fakeAdmin({ exists: true });
  const childRuns = [];
  await assert.rejects(prepareLocalQa({
    env: baseEnv(),
    ClientClass: class { constructor() { return fake.client; } },
    runChild: async (...args) => childRuns.push(args),
    write: () => {},
  }), /existing local QA database/);

  assert.equal(childRuns.length, 0);
  assert.equal(fake.calls.some(([sql]) => sql.startsWith('CREATE DATABASE')), false);
});

test('QA preparation refuses to reuse an idle database instead of applying migrations or seed', async () => {
  const fake = fakeAdmin({ exists: true });
  const childRuns = [];
  await assert.rejects(prepareLocalQa({
    env: baseEnv(),
    ClientClass: class { constructor() { return fake.client; } },
    runChild: async (script, options) => childRuns.push({ script, options }),
    write: () => {},
  }), /existing local QA database/);

  assert.equal(childRuns.length, 0);
  assert.equal(fake.calls.some(([sql]) => sql.startsWith('DROP DATABASE')), false);
  assert.equal(fake.calls.some(([sql]) => sql.startsWith('CREATE DATABASE')), false);
});

test('first QA preparation creates only the explicitly named local database', async () => {
  const fake = fakeAdmin();
  const childRuns = [];
  const result = await prepareLocalQa({
    env: baseEnv(),
    ClientClass: class { constructor() { return fake.client; } },
    runChild: async (script) => childRuns.push(script),
    write: () => {},
  });

  assert.deepEqual(result, { databaseName: target, externalConnections: false });
  assert.ok(fake.calls.some(([sql]) => sql === `CREATE DATABASE "${target}"`));
  assert.equal(fake.calls.some(([sql]) => sql.includes('FROM pg_stat_activity')), false);
  assert.equal(childRuns.length, 2);
});

test('QA preparation rejects database names outside the local QA namespace', async () => {
  await assert.rejects(prepareLocalQa({
    env: { ...baseEnv(), OCS_LOCAL_QA_DATABASE: 'ocs_prod' },
    ClientClass: class { constructor() { assert.fail('must reject target before connecting'); } },
  }), /must be ocs_qa/);
});
