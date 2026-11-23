import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, access, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { selectApiTestFiles } from './api-test-file-selection.js';
import { assertDisposableApiTestRuntime, createDisposableApiTestEnvironment } from './disposable-api-environment.js';

const available = ['api.test.js', 'audit-changes.test.js'];

test('disposable API default composes local runtime and replaces inherited database targets without mutating caller', () => {
  const environment = Object.freeze({ ADMIN_DATABASE_URL: 'synthetic-foreign-admin', DATABASE_URL: 'synthetic-foreign-app', OCS_LOCAL_DB_PORT: '55432', OCS_TEST_FILE: 'api.test.js', OCS_TEST_NAME_PATTERN: 'synthetic selection' });
  const composed = createDisposableApiTestEnvironment(environment, 55485);
  assert.equal(composed.OCS_RUNTIME, 'local-development');
  assert.equal(composed.OCS_LOCAL_DB_PORT, '55485');
  assert.equal(new URL(composed.ADMIN_DATABASE_URL).hostname, '127.0.0.1');
  assert.equal(new URL(composed.ADMIN_DATABASE_URL).port, '55485');
  assert.equal(new URL(composed.ADMIN_DATABASE_URL).pathname, '/ocs_local');
  assert.equal(new URL(composed.ADMIN_DATABASE_URL).username, 'ocs_admin');
  assert.equal(new URL(composed.DATABASE_URL).username, 'ocs_app');
  assert.equal(composed.OCS_TEST_FILE, environment.OCS_TEST_FILE);
  assert.equal(composed.OCS_TEST_NAME_PATTERN, environment.OCS_TEST_NAME_PATTERN);
  assert.equal(Object.hasOwn(environment, 'OCS_RUNTIME'), false);
  assert.equal(environment.DATABASE_URL, 'synthetic-foreign-app');
  assert.ok(Object.isFrozen(composed));
});

test('default runtime composition equals the previously explicit local invocation', () => {
  const caller = { OCS_TEST_FILE: 'api.test.js' };
  const previous = { ...caller, OCS_RUNTIME: 'local-development', OCS_LOCAL_DB_PORT: '55485', ADMIN_DATABASE_URL: 'postgres://ocs_admin:local-only-ocs-admin@127.0.0.1:55485/ocs_local', DATABASE_URL: 'postgres://ocs_app:local-only-ocs-app@127.0.0.1:55485/ocs_local' };
  assert.deepEqual(createDisposableApiTestEnvironment(caller, 55485), previous);
  assert.deepEqual(createDisposableApiTestEnvironment({ ...caller, OCS_RUNTIME: 'local-development' }, 55485), previous);
});

test('runtime composition rejects incompatible and malformed caller values without reflecting them', () => {
  for (const value of ['production', 'staging', '', ' local-development', 'SYNTHETIC-PRIVATE-CANARY', null, 1]) {
    assert.throws(() => assertDisposableApiTestRuntime({ OCS_RUNTIME: value }), error => error instanceof TypeError && error.message === 'Disposable API tests require the local development runtime.');
  }
  for (const environment of [null, [], undefined, 'local-development']) assert.throws(() => assertDisposableApiTestRuntime(environment), TypeError);
});

test('runtime composition rejects invalid target ports before constructing fixture URLs', () => {
  for (const port of [0, -1, 80, 1023, 65536, NaN, Infinity, '55485', null]) assert.throws(() => createDisposableApiTestEnvironment({}, port), TypeError);
});

test('disposable API CLI rejects an incompatible runtime before invoking Docker without echoing supplied values', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ocs-api-preflight-'));
  const marker = path.join(directory, 'docker-called');
  try {
    await writeFile(path.join(directory, 'docker'), '#!/bin/sh\n: > "$OCS_TEST_DOCKER_CALLED"\nexit 99\n', { mode: 0o700 });
    for (const runtime of ['production', 'SYNTHETIC-PRIVATE-RUNTIME-CANARY']) {
      const result = spawnSync(process.execPath, ['server/test/run-api-tests-disposable.js'], {
        cwd: new URL('../../', import.meta.url), encoding: 'utf8', timeout: 10000,
        env: { ...process.env, PATH: `${directory}${path.delimiter}${process.env.PATH}`, OCS_RUNTIME: runtime, OCS_TEST_DOCKER_CALLED: marker },
      });
      assert.equal(result.status, 1);
      assert.equal(result.stdout, '');
      assert.equal(result.stderr, 'Disposable API test environment failed during: validate local test runtime.\n');
      await assert.rejects(access(marker), error => error.code === 'ENOENT');
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('API test selection defaults to all available test files', () => {
  assert.deepEqual(selectApiTestFiles(available), available);
  assert.deepEqual(selectApiTestFiles(available, ''), available);
});

test('API test selection accepts one exact available test file', () => {
  assert.deepEqual(selectApiTestFiles(available, 'api.test.js'), ['api.test.js']);
});

test('API test selection rejects paths, malformed values, and unknown files', () => {
  for (const value of ['../api.test.js', '/tmp/api.test.js', ' api.test.js', 'api.js', 'missing.test.js']) {
    assert.throws(() => selectApiTestFiles(available, value));
  }
  assert.throws(() => selectApiTestFiles('api.test.js', 'api.test.js'), /Available API test file names/);
});

test('Explicit ordered multi-file reproduction retains requested order and does not alter default selection',()=>{
  assert.deepEqual(selectApiTestFiles(available,undefined,JSON.stringify([...available].reverse())),[...available].reverse());
  assert.deepEqual(selectApiTestFiles(available,undefined,undefined),available);
});
test('Multi-file selection rejects ambiguous, duplicate, empty, foreign and malformed values',()=>{
  assert.throws(()=>selectApiTestFiles(available,'api.test.js','["audit-changes.test.js"]'));
  for(const value of ['[]','["api.test.js","api.test.js"]','["../api.test.js"]','["missing.test.js"]','[1]','{}','not-json',null,1])assert.throws(()=>selectApiTestFiles(available,undefined,value));
});
test('A multi-file empty basename cannot alias default all-file selection',()=>{
  assert.throws(()=>selectApiTestFiles(available,undefined,'[""]'));
});
