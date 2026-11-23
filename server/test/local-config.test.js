import assert from 'node:assert/strict';
import test from 'node:test';
import { parse } from 'pg-connection-string';
import { assertLoopbackDatabaseUrl, assertOcsLocalAdminMigrationDatabaseUrl, assertOcsLocalDatabasePair, assertOcsLocalDatabaseUrl, assertOcsTestDatabaseUrl, localAdminDatabaseUrl, localPolicyWorkerDatabaseUrl, localAutomationScheduleWorkerDatabaseUrl, localQaDatabaseName, localQaDatabaseUrl } from '../db/local-config.js';

// This file verifies the standard local port contract and uses no database connections.
process.env.OCS_LOCAL_DB_PORT = '55432';

test('local database port override remains bounded and loopback-only', () => {
  const previous = {
    port: process.env.OCS_LOCAL_DB_PORT,
    admin: process.env.ADMIN_DATABASE_URL,
    app: process.env.DATABASE_URL,
  };
  try {
    process.env.OCS_LOCAL_DB_PORT = '55433';
    delete process.env.ADMIN_DATABASE_URL;
    delete process.env.DATABASE_URL;
    const adminUrl = localAdminDatabaseUrl();
    assert.equal(new URL(adminUrl).port, '55433');
    assert.equal(new URL(localQaDatabaseUrl(adminUrl, 'ocs_admin')).pathname, '/ocs_qa');
    assert.equal(assertOcsLocalDatabaseUrl(adminUrl, 'ocs_admin').hostname, '127.0.0.1');
    assert.throws(
      () => assertOcsLocalDatabaseUrl('postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local', 'ocs_admin'),
      /55433/,
    );
    assert.throws(() => localQaDatabaseUrl('postgres://ocs_admin:synthetic@203.0.113.7:55433/ocs_local', 'ocs_admin'), /loopback hosts/);

    for (const invalidPort of ['0', '543', '65536', 'abc', '55433;host=example.test']) {
      process.env.OCS_LOCAL_DB_PORT = invalidPort;
      assert.throws(() => localAdminDatabaseUrl(), /valid loopback port/);
    }
  } finally {
    for (const [name, value] of Object.entries({
      OCS_LOCAL_DB_PORT: previous.port,
      ADMIN_DATABASE_URL: previous.admin,
      DATABASE_URL: previous.app,
    })) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('automation schedule worker URL is local, bounded to its login, and fixes its capability role',()=>{
  const env={OCS_AUTOMATION_SCHEDULE_WORKER_DATABASE_PASSWORD:'synthetic-worker-secret-with-32-characters',DATABASE_URL:'postgres://ocs_app:local-only-ocs-app@127.0.0.1:55432/ocs_local'};
  const url=new URL(localAutomationScheduleWorkerDatabaseUrl({env}));
  assert.equal(url.username,'ocs_automation_scheduled_worker_local');
  assert.equal(url.searchParams.get('options'),'-c role=ocs_automation_scheduled_worker');
  assert.equal(assertOcsLocalDatabaseUrl(url.href,'ocs_automation_scheduled_worker_local').pathname,'/ocs_local');
  assert.throws(()=>assertOcsLocalDatabaseUrl('postgres://ocs_automation_scheduled_worker_local:secret@example.invalid/ocs_local','ocs_automation_scheduled_worker_local'),/loopback hosts/);
});

test('loopback database guard rejects a node-postgres host override without connecting', () => {
  const target = 'postgres://ocs_app:synthetic@127.0.0.1/ocs_local?host=203.0.113.10';

  assert.equal(parse(target).host, '203.0.113.10');
  assert.throws(() => assertLoopbackDatabaseUrl(target), /routing overrides/);
});

test('loopback database guard rejects alternate routing aliases without connecting', () => {
  for (const key of ['hostaddr', 'service', 'servicefile', 'port', 'user']) {
    assert.throws(
      () => assertLoopbackDatabaseUrl(`postgres://ocs_app:synthetic@localhost/ocs_local?${key}=203.0.113.10`),
      /routing overrides/,
    );
  }
});

test('loopback database guard blocks pg-connection-string authority overrides', () => {
  const alternatePort = 'postgres://ocs_app:synthetic@127.0.0.1:55432/ocs_local?port=5432';
  const alternateRole = 'postgres://ocs_app:synthetic@127.0.0.1:55432/ocs_local?user=postgres';
  assert.equal(parse(alternatePort).port, '5432');
  assert.equal(parse(alternateRole).user, 'postgres');
  assert.throws(() => assertLoopbackDatabaseUrl(alternatePort), /routing overrides/);
  assert.throws(() => assertLoopbackDatabaseUrl(alternateRole), /routing overrides/);
});

test('loopback database guard accepts a direct loopback PostgreSQL URL', () => {
  const url = assertLoopbackDatabaseUrl('postgres://ocs_app:synthetic@127.0.0.1:55432/ocs_local');

  assert.equal(parse(url.href).host, '127.0.0.1');
  assert.equal(url.port, '55432');
});

test('loopback database guard accepts IPv6 loopback in URL hostname form', () => {
  const url = assertLoopbackDatabaseUrl('postgres://ocs_app:synthetic@[::1]:55432/ocs_local');

  assert.equal(url.hostname, '[::1]');
  assert.equal(url.port, '55432');
});

test('loopback database guard rejects alternate textual spellings of loopback without resolving DNS', () => {
  for (const hostname of [
    '127.1',
    '2130706433',
    '0x7f000001',
    '0177.0.0.1',
    '127.000.000.001',
    'localhost.',
    'localhost..',
    'db.localhost。',
  ]) {
    const value = `postgres://ocs_app:synthetic@${hostname}:55432/ocs_local`;
    assert.throws(() => assertLoopbackDatabaseUrl(value), /loopback hosts/, hostname);
    assert.throws(() => assertOcsLocalDatabaseUrl(value, 'ocs_app'), /loopback hosts|only its loopback/, hostname);
  }
});

test('loopback database guard rejects non-PostgreSQL schemes before returning a URL', () => {
  assert.throws(() => assertLoopbackDatabaseUrl('http://127.0.0.1/ocs_local'), /PostgreSQL URLs only/);
});

test('QA database helper accepts only the project database and expected local role', () => {
  assert.equal(
    new URL(localQaDatabaseUrl('postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local', 'ocs_admin')).pathname,
    '/ocs_qa',
  );
  assert.equal(
    new URL(localQaDatabaseUrl('postgres://ocs_app:synthetic@127.0.0.1:55432/ocs_local', 'ocs_app')).pathname,
    '/ocs_qa',
  );
});

test('QA database selector allows only the default or a bounded isolated local QA name', () => {
  const env = { OCS_LOCAL_QA_DATABASE: 'ocs_qa_wave1' };
  assert.equal(localQaDatabaseName(env), 'ocs_qa_wave1');
  assert.equal(new URL(localQaDatabaseUrl('postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local', 'ocs_admin', { env })).pathname, '/ocs_qa_wave1');
  assert.equal(assertOcsLocalDatabaseUrl('postgres://ocs_app:synthetic@127.0.0.1:55432/ocs_qa_wave1', 'ocs_app', { allowQa: true, qaDatabaseName: localQaDatabaseName(env) }).pathname, '/ocs_qa_wave1');
  assert.equal(assertOcsLocalAdminMigrationDatabaseUrl('postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_qa_wave1', { allowQa: true, qaDatabaseName: localQaDatabaseName(env) }).pathname, '/ocs_qa_wave1');
  for (const name of ['ocs_local', 'ocs_qa_', 'ocs_qa_bad-name', 'ocs_qa_wave_1', 'ocs_qa_12345678901234567', 'postgres']) {
    assert.throws(() => localQaDatabaseName({ OCS_LOCAL_QA_DATABASE: name }), /ocs_qa or an isolated ocs_qa_/);
  }
  assert.throws(() => assertOcsLocalDatabaseUrl('postgres://ocs_app:synthetic@127.0.0.1:55432/ocs_qa', 'ocs_app', { allowQa: true, qaDatabaseName: localQaDatabaseName(env) }), /ocs_qa_wave1/);
});

test('QA database helper rejects alternate loopback databases, ports, hosts, and roles before connecting', () => {
  for (const target of [
    'postgres://ocs_admin:synthetic@127.0.0.1:55432/postgres',
    'postgres://ocs_admin:synthetic@127.0.0.1:5432/ocs_local',
    'postgres://ocs_admin:synthetic@localhost:55432/ocs_local',
    'postgres://other_admin:synthetic@127.0.0.1:55432/ocs_local',
  ]) {
    assert.throws(() => localQaDatabaseUrl(target, 'ocs_admin'), /only the project ocs_local target/);
  }
});

test('project database guard accepts only exact OCS loopback databases and service roles', () => {
  assert.equal(assertOcsLocalDatabaseUrl('postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local','ocs_admin').pathname,'/ocs_local');
  assert.equal(assertOcsLocalDatabaseUrl('postgres://ocs_app:synthetic@127.0.0.1:55432/ocs_qa','ocs_app',{allowQa:true}).pathname,'/ocs_qa');
  for (const target of [
    'postgres://ocs_admin:synthetic@127.0.0.1:55432/postgres',
    'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_qa',
    'postgres://other:synthetic@127.0.0.1:55432/ocs_local',
    'postgres://ocs_admin:synthetic@127.0.0.1:5432/ocs_local',
    'postgres://ocs_admin:synthetic@localhost:55432/ocs_local',
    'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local?host=203.0.113.10',
  ]) assert.throws(() => assertOcsLocalDatabaseUrl(target,'ocs_admin'),/OCS (accepts only its loopback|local development does not allow)/);
});

test('local policy worker database URL uses its separate login identity', () => {
  const previous = {
    admin: process.env.ADMIN_DATABASE_URL,
    app: process.env.DATABASE_URL,
    worker: process.env.OCS_POLICY_WORKER_DATABASE_URL,
    password: process.env.OCS_POLICY_WORKER_DATABASE_PASSWORD,
  };
  try {
    process.env.ADMIN_DATABASE_URL = 'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local';
    process.env.DATABASE_URL = 'postgres://ocs_app:synthetic@127.0.0.1:55432/ocs_local';
    delete process.env.OCS_POLICY_WORKER_DATABASE_URL;
    process.env.OCS_POLICY_WORKER_DATABASE_PASSWORD = 'synthetic-worker-secret-long-enough';
    const workerUrl = assertOcsLocalDatabaseUrl(localPolicyWorkerDatabaseUrl(), 'ocs_policy_worker_local');
    assert.equal(workerUrl.pathname, '/ocs_local');
    assert.equal(workerUrl.username, 'ocs_policy_worker_local');
    assert.throws(() => assertOcsLocalDatabaseUrl('postgres://ocs_policy_worker_local:synthetic@203.0.113.10:55432/ocs_local','ocs_policy_worker_local'),/only to loopback hosts/);
  } finally {
    for (const [name, value] of Object.entries({
      ADMIN_DATABASE_URL: previous.admin,
      DATABASE_URL: previous.app,
      OCS_POLICY_WORKER_DATABASE_URL: previous.worker,
      OCS_POLICY_WORKER_DATABASE_PASSWORD: previous.password,
    })) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('project database pair requires the expected roles and one identical target', () => {
  const pair=assertOcsLocalDatabasePair({
    adminDatabaseUrl:'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local',
    appDatabaseUrl:'postgres://ocs_app:synthetic@127.0.0.1:55432/ocs_local',
  });
  assert.equal(pair.adminUrl.pathname,pair.appUrl.pathname);
  assert.throws(() => assertOcsLocalDatabasePair({
    adminDatabaseUrl:'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local',
    appDatabaseUrl:'postgres://ocs_app:synthetic@127.0.0.1:55432/ocs_qa',
  }),/OCS accepts only its loopback/);
  assert.throws(() => assertOcsLocalDatabasePair({
    adminDatabaseUrl:'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local',
    appDatabaseUrl:'postgres://ocs_app:synthetic@127.0.0.1:55432/ocs_qa',
    allowQa:true,
  }),/same project-local database/);
});

test('migrator and fixture seeder require an explicit exact local database target', () => {
  assert.equal(assertOcsLocalAdminMigrationDatabaseUrl('postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local').pathname,'/ocs_local');
  assert.throws(()=>assertOcsLocalAdminMigrationDatabaseUrl('postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_qa'),/OCS accepts only its loopback/);
  assert.equal(assertOcsLocalAdminMigrationDatabaseUrl('postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_qa',{allowQa:true}).pathname,'/ocs_qa');
  assert.throws(()=>assertOcsLocalAdminMigrationDatabaseUrl('postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local',{allowQa:true}),/explicit local ocs_qa/);
  assert.throws(()=>assertOcsLocalAdminMigrationDatabaseUrl('postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_unrelated',{allowQa:true}),/OCS accepts only its loopback/);
});

test('test database guard accepts only isolated generated database and service test roles', () => {
  assert.equal(assertOcsTestDatabaseUrl('postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_test_123_0123456789','ocs_admin').pathname,'/ocs_test_123_0123456789');
  assert.equal(assertOcsTestDatabaseUrl('postgres://ocs_scan_test_123_0123abcd:synthetic@127.0.0.1:55432/ocs_test_123_0123456789?options=-c%20role%3Docs_scanner','ocs_scanner').username,'ocs_scan_test_123_0123abcd');
  assert.equal(assertOcsTestDatabaseUrl('postgres://ocs_policy_test_123_0123abcd:synthetic@127.0.0.1:55432/ocs_test_123_0123456789','ocs_policy_worker').username,'ocs_policy_test_123_0123abcd');
  for (const target of [
    'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_local',
    'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_test_other',
    'postgres://other:synthetic@127.0.0.1:55432/ocs_test_123_0123456789',
    'postgres://ocs_admin:synthetic@localhost:55432/ocs_test_123_0123456789',
    'postgres://ocs_admin:synthetic@127.0.0.1:55432/ocs_test_123_0123456789?host=203.0.113.10',
  ]) assert.throws(() => assertOcsTestDatabaseUrl(target,'ocs_admin'),/isolated ocs_test_\*|loopback hosts|routing overrides/);
  assert.throws(() => assertOcsTestDatabaseUrl('postgres://ocs_scan_test_123_0123abcd:synthetic@127.0.0.1:55432/ocs_test_123_0123456789?options=-c%20role%3Docs_admin','ocs_scanner'),/isolated ocs_test_\*/);
  assert.throws(() => assertOcsTestDatabaseUrl('postgres://ocs_policy_test_123_0123abcd:synthetic@127.0.0.1:55432/ocs_local','ocs_policy_worker'),/isolated ocs_test_\*/);
});
