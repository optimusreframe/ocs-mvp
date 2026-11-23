import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const appSource = readFileSync(fileURLToPath(new URL('../app.js', import.meta.url)), 'utf8');
const migrationSource = readFileSync(fileURLToPath(new URL('../db/migrations/199_local_contact_verification_challenges.sql', import.meta.url)), 'utf8');
const apiTestSource = readFileSync(fileURLToPath(new URL('./api.test.js', import.meta.url)), 'utf8');

test('local contact verification SQL outcomes stay inside the simulated response contract', () => {
  const sqlFunction = migrationSource.match(/CREATE FUNCTION app_complete_local_contact_challenge\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/)?.[1];
  assert.ok(sqlFunction, 'migration defines the local challenge completion transition');

  for (const outcome of ['expired', 'invalidated', 'simulated']) {
    assert.match(sqlFunction, new RegExp(`RETURN QUERY SELECT '${outcome}'::text`), `${outcome} remains an explicit SQL outcome`);
  }
  assert.match(sqlFunction, /SELECT 'unavailable'::text,NULL::text,NULL::timestamptz/,
    'missing challenges are represented without exposing challenge or contact data');
  assert.match(sqlFunction, /CASE WHEN challenge_row\.attempts\+1>=5 THEN 'locked' ELSE 'pending' END::text/,
    'incorrect codes remain attempt bounded and return only pending or locked');

  const storedStatuses = migrationSource.match(/status text NOT NULL CHECK \(status IN \(([^)]+)\)\)/)?.[1]
    .match(/'([a-z_]+)'/g).map((value) => value.slice(1, -1)) ?? [];
  assert.deepEqual(storedStatuses.sort(), ['expired', 'invalidated', 'locked', 'pending', 'simulated'].sort(),
    'database status constraint matches the finite challenge lifecycle');

  const responseStatuses = appSource.match(/localContactChallengeVerifyResponseSchema=object\(\{challengeId:uuid,outcome:\{type:'string',enum:\[([^\]]+)\]/)?.[1]
    .match(/'([a-z_]+)'/g).map((value) => value.slice(1, -1)) ?? [];
  assert.deepEqual(responseStatuses.sort(), ['expired', 'invalidated', 'locked', 'pending', 'simulated', 'unavailable'].sort(),
    'HTTP response schema accepts exactly the SQL statuses plus the missing-row outcome');
  assert.match(appSource, /const transition=result\(\(await db\.query\('SELECT outcome,channel,completed_at FROM app_complete_local_contact_challenge/,
    'verification handler consumes the SQL transition outcome');
  assert.match(appSource, /outcome:transition\.outcome,channel:transition\.channel\?\?null,verified:false,externalServices:false/,
    'local verification never claims real-world verification or an external side effect');
  assert.match(appSource, /if\(!\['expired','invalidated','locked','pending','simulated','unavailable'\]\.includes\(transition\.outcome\)\)throw fail\(500,'Local contact verification returned an unknown outcome\.'\)/,
    'an SQL outcome outside the reviewed finite contract fails explicitly instead of leaking into response serialization');
  assert.match(apiTestSource, /test\('local contact verification API returns a one-time demo code[\s\S]*?outcome:'simulated',channel:'email',verified:false,externalServices:false/,
    'API integration test confirms the simulated-only success result');
});
