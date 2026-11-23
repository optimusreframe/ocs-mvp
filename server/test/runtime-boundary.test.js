import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const appUrl = new URL('../app.js', import.meta.url).href;
const indexUrl = new URL('../index.js', import.meta.url).href;
const remoteDatabaseUrl = 'postgres://ocs_app:unused@203.0.113.10/ocs';

function runModule(source, env) {
  return spawnSync(process.execPath, ['--input-type=module', '--eval', source], {
    encoding: 'utf8',
    timeout: 5000,
    env: { ...process.env, ...env },
  });
}

test('API refuses non-local runtime even when given an injected actor resolver', () => {
  const result = runModule(
    `import { buildApp } from ${JSON.stringify(appUrl)}; await buildApp({ resolveActor: () => ({ id: 'synthetic', agencyId: 'synthetic', role: 'agency_admin' }) });`,
    { OCS_RUNTIME: 'production', DATABASE_URL: remoteDatabaseUrl },
  );

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /restricted to OCS_RUNTIME=local-development/);
  assert.doesNotMatch(result.stderr, /ECONNREFUSED|ENETUNREACH|ETIMEDOUT/);
});

test('local runtime refuses a non-loopback database URL before connecting', () => {
  const result = runModule(
    `import { buildApp } from ${JSON.stringify(appUrl)}; await buildApp();`,
    { OCS_RUNTIME: 'local-development', DATABASE_URL: remoteDatabaseUrl },
  );

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /only to loopback hosts/);
  assert.doesNotMatch(result.stderr, /ECONNREFUSED|ENETUNREACH|ETIMEDOUT/);
});

test('server entry point refuses production startup before binding a port', () => {
  const result = runModule(
    `import ${JSON.stringify(indexUrl)};`,
    { OCS_RUNTIME: 'production', DATABASE_URL: remoteDatabaseUrl, PORT: '4189' },
  );

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /only runs with OCS_RUNTIME=local-development/);
  assert.doesNotMatch(result.stderr, /listening on http|ECONNREFUSED|ENETUNREACH|ETIMEDOUT/);
});

test('server validates cursor key ring configuration before attempting database access',()=>{
  const result=runModule(`import ${JSON.stringify(indexUrl)};`,{OCS_RUNTIME:'local-development',OCS_CURSOR_SIGNING_KEY_RING:'{',DATABASE_URL:remoteDatabaseUrl,ADMIN_DATABASE_URL:remoteDatabaseUrl});
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/OCS_CURSOR_SIGNING_KEY_RING must contain an active key ID/);
  assert.doesNotMatch(result.stderr,/203\.0\.113\.10|ENETUNREACH|ECONNREFUSED/);
});

test('server entry passes the configured private document root to the API', () => {
  const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.match(source, /documentRoot:\s*process\.env\.OCS_LOCAL_DOCUMENT_ROOT/);
  assert.match(source, /cursorSigningKeyRing,\s*\}\);/);
});
