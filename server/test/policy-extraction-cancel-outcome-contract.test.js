import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const appSource = readFileSync(fileURLToPath(new URL('../app.js', import.meta.url)), 'utf8');
const migrationSource = readFileSync(fileURLToPath(new URL('../db/migrations/215_versioned_app_database_login.sql', import.meta.url)), 'utf8');
const apiTestSource = readFileSync(fileURLToPath(new URL('./api.test.js', import.meta.url)), 'utf8');

function routeBody() {
  const route = "app.post('/v1/clients/:clientId/policy-documents/:documentId/extraction-jobs/:jobId/cancel'";
  const start = appSource.indexOf(route);
  assert.notEqual(start, -1, 'policy extraction cancellation handler is registered');
  const nextRoute = appSource.indexOf('\n  app.', start + 1);
  return appSource.slice(start, nextRoute === -1 ? undefined : nextRoute);
}

test('policy extraction cancellation maps a guarded SQL empty result to a conflict without route mutation', () => {
  const sqlFunction = migrationSource.match(/CREATE OR REPLACE FUNCTION app_cancel_policy_extraction_job\([\s\S]*?AS \$\$([\s\S]*?)\$\$;/)?.[1];
  assert.ok(sqlFunction, 'current migration defines the guarded cancellation transition');
  assert.match(sqlFunction, /WHERE job\.agency_id=p_agency_id AND job\.id=p_job_id AND job\.status='queued'/,
    'the SQL transition updates only a still-queued tenant job');
  assert.match(sqlFunction, /RETURNING job\.id,job\.agency_id,job\.client_id,job\.document_id,job\.status/,
    'the SQL function returns a row only when it performed the guarded transition');

  const handler = routeBody();
  assert.match(handler, /if\(current\.status!=='queued'\)throw fail\(409,'Only queued policy extraction jobs can be cancelled\.'\)/,
    'already-transitioned jobs fail before the guarded SQL write');
  assert.match(handler, /if\(!cancelled\)throw fail\(409,'Policy extraction job changed; reload and retry\.'\)/,
    'a competing transition between the API read and SQL update maps to HTTP 409');
  assert.match(handler, /await audit\(db,request,'policy\.extraction_job\.cancelled'/,
    'the cancellation audit is appended only after SQL returns its updated row');
  assert.ok(handler.indexOf("if(!cancelled)throw fail(409,'Policy extraction job changed; reload and retry.')") <
    handler.indexOf("await audit(db,request,'policy.extraction_job.cancelled'"),
  'an empty transition result exits before the route can append a cancellation audit');
  assert.match(apiTestSource, /the API reached its guarded SQL transition[\s\S]*?assert\.equal\(racedCancel\.statusCode,409[\s\S]*?the losing request appends no cancellation audit event/,
    'the API test commits a competing transition at the SQL boundary and checks no extra audit event');
});
