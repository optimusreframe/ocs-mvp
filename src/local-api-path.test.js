import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assertLocalApiPath } from './local-api-path.js';

const origin = 'http://localhost:5173';
const fullDemoSource = readFileSync(fileURLToPath(new URL('./full-demo.js', import.meta.url)), 'utf8');

test('allows same-origin OCS API paths and query strings', () => {
  assert.equal(assertLocalApiPath('/v1/claims?limit=25', origin), '/v1/claims?limit=25');
  assert.equal(assertLocalApiPath('/v1/portal/claims/123', origin), '/v1/portal/claims/123');
});

test('rejects external, protocol-relative, and non-API URLs', () => {
  for (const path of ['https://example.com/v1/claims', '//example.com/v1/claims', '/healthz', '/v2/claims']) {
    assert.throws(() => assertLocalApiPath(path, origin), TypeError, path);
  }
});

test('rejects normalized paths that escape the API prefix', () => {
  assert.throws(() => assertLocalApiPath('/v1/../../admin', origin), /boundary/);
});

test('rejects control characters and invalid origins', () => {
  assert.throws(() => assertLocalApiPath('/v1/claims\n', origin), /absolute \/v1\//);
  assert.throws(() => assertLocalApiPath('/v1/claims', 'file:///tmp/ocs'), /boundary/);
});

test('every frontend fetch is guarded by the same-origin OCS API boundary', () => {
  const calls = [...fullDemoSource.matchAll(/fetch\(([^;]+);/gs)].map(([, call]) => call);
  assert.ok(calls.length > 0, 'frontend contains API calls');
  assert.equal(calls.length, 8, 'all direct frontend fetch call sites are inventoried');
  const automationRecoveryCalls=calls.filter(call=>call.includes('/v1/agency/automation-rules?limit=1'));
  assert.equal(automationRecoveryCalls.length,1,'one explicit automation authority recovery read');
  assert.match(automationRecoveryCalls[0],/method:'GET',credentials:'same-origin',cache:'no-store',redirect:'error'/);
  const localReadinessCalls = calls.filter((call) => call.includes('/__ocs/local-readiness'));
  assert.equal(localReadinessCalls.length, 2, 'only the dev-only readiness control can bypass the OCS API path guard');
  for (const call of localReadinessCalls) {
    assert.match(call, /credentials:'same-origin',cache:'no-store'/);
    assert.equal(fullDemoSource.includes(`refreshSnapshot:import.meta.env.DEV?async()=>{const response=await fetch(${call}`), true);
  }
  for (const call of calls.filter((item) => !item.includes('/__ocs/local-readiness'))) {
    assert.match(call, /assertLocalApiPath\(/, call.slice(0, 120));
  }
});
