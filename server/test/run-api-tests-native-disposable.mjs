// Run the existing API suite with an explicitly selected local PostgreSQL 17 installation.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFile, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { assertDisposableApiTestRuntime, createDisposableApiTestEnvironment } from './disposable-api-environment.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
assertDisposableApiTestRuntime(process.env);
const bin = process.env.OCS_TEST_PG_BIN;
assert.ok(bin && path.isAbsolute(bin), 'Set OCS_TEST_PG_BIN to the absolute PostgreSQL 17 bin directory.');
const run = (name, args) => execFileSync(path.join(bin, name), args, {encoding:'utf8', stdio:['ignore','pipe','pipe']});
assert.match(run('postgres', ['--version']), /PostgreSQL\) 17\./);
const reservation = createServer();
await new Promise((resolve, reject) => reservation.once('error',reject).listen(0,'127.0.0.1',resolve));
const port = reservation.address().port;
await new Promise(resolve => reservation.close(resolve));
const env = createDisposableApiTestEnvironment(process.env, port);
const scratch = await mkdtemp(path.join(os.tmpdir(), 'ocs-pg17-test-'));
const data = path.join(scratch, 'data');
const passwordFile = path.join(scratch, 'init-password');
let started = false;
try {
  await writeFile(passwordFile, new URL(env.ADMIN_DATABASE_URL).password + '\n', {mode:0o600});
  run('initdb',['-D',data,'-U','ocs_admin','--pwfile',passwordFile,'--auth=scram-sha-256','--no-locale','--encoding=UTF8']);
  await rm(passwordFile);
  await appendFile(path.join(data,'postgresql.conf'), "\nlisten_addresses = '127.0.0.1'\nunix_socket_directories = ''\ntimezone = 'UTC'\nport = " + port + "\n");
  run('pg_ctl',['-D',data,'-l',path.join(scratch,'server.log'),'-w','start']);
  started = true;
  const address = new URL(env.ADMIN_DATABASE_URL);
  address.pathname = '/postgres';
  const admin = new pg.Client({connectionString:address.href, connectionTimeoutMillis:5000});
  await admin.connect();
  try {
    const directory = (await admin.query('SHOW data_directory')).rows[0].data_directory;
    assert.equal(await realpath(directory), await realpath(data));
    await admin.query('CREATE DATABASE ocs_local');
    await admin.query(await readFile(path.join(root,'server/db/init/00-app-role.sql'),'utf8'));
  } finally { await admin.end(); }
  console.log('Running against a temporary native PostgreSQL 17 cluster on loopback.');
  const suite = spawnSync(process.execPath,[path.join(root,'server/test/run-api-tests.js')],{cwd:root,env,stdio:'inherit'});
  if (suite.error) throw suite.error;
  process.exitCode = suite.status ?? 1;
} finally {
  if (started) run('pg_ctl',['-D',data,'-w','stop','-m','fast']);
  await rm(scratch,{recursive:true,force:true});
}
