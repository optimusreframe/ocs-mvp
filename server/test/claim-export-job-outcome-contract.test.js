import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const appSource = readFileSync(fileURLToPath(new URL('../app.js', import.meta.url)), 'utf8');
const apiTestSource = readFileSync(fileURLToPath(new URL('./api.test.js', import.meta.url)), 'utf8');
const migrationSource = readFileSync(fileURLToPath(new URL('../db/migrations/156_claim_export_job_api_transitions.sql', import.meta.url)), 'utf8');

function routeBody(method, route) {
  const start = appSource.indexOf(`app.${method}('${route}'`);
  assert.notEqual(start, -1, `${method.toUpperCase()} ${route} is registered`);
  const nextRoute = appSource.indexOf('\n  app.', start + 1);
  return appSource.slice(start, nextRoute === -1 ? undefined : nextRoute);
}

test('claim export cancellation SQL concurrency outcome maps to the reviewed HTTP conflict', () => {
  const sqlFunction = migrationSource.match(/CREATE FUNCTION app_cancel_claim_export_job\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/)?.[1];
  assert.ok(sqlFunction, 'migration defines the claim export cancellation function');
  assert.match(sqlFunction, /IF NOT FOUND THEN RETURN; END IF;\s*IF current_job\.status<>'queued' THEN RETURN; END IF;/,
    'missing and nonqueued requester jobs return no row for the API adapter to handle');
  assert.match(sqlFunction, /IF NOT FOUND THEN RAISE EXCEPTION 'claim export job changed' USING ERRCODE='40001'; END IF;/,
    'a row changed between the guarded read and transition returns the serialization SQLSTATE');

  const handler = routeBody('post', '/v1/exports/claims/jobs/:jobId/cancel');
  assert.match(handler, /catch\(error\)\{if\(error\?\.code==='40001'\)throw fail\(409,'Claim export job changed; refresh and retry\.'\);throw error;\}/,
    'the route translates only the reviewed serialization outcome to HTTP 409');
  assert.match(handler, /if\(!updated\)throw fail\(409,'Claim export job changed; refresh and retry\.'\);/,
    'the SQL empty-row outcome also maps to HTTP 409');
  assert.match(apiTestSource, /test\('claim export cancellation maps SQL serialization conflicts to 409 without mutation'/,
    'the API test exercises the SQLSTATE adapter branch and verifies no cancellation mutation');
});
