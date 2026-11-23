import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const migrationsPath = fileURLToPath(new URL('../db/migrations/', import.meta.url));
const appPath = fileURLToPath(new URL('../app.js', import.meta.url));
const apiTestPath = fileURLToPath(new URL('./api.test.js', import.meta.url));
const migrationFiles = readdirSync(migrationsPath).filter((name) => /^\d+_.+\.sql$/.test(name)).sort();
const appSource = readFileSync(appPath, 'utf8');
const apiTestSource = readFileSync(apiTestPath, 'utf8');

function latestFunctionBody(functionName) {
  const pattern = new RegExp(`CREATE(?: OR REPLACE)? FUNCTION\\s+${functionName}\\s*\\([\\s\\S]*?AS \\$\\$([\\s\\S]*?)\\$\\$;`, 'gi');
  let body = null;
  for (const file of migrationFiles) {
    const sql = readFileSync(new URL(file, `file://${migrationsPath}/`), 'utf8');
    for (const match of sql.matchAll(pattern)) body = match[1];
  }
  assert.ok(body, `the final migration must define ${functionName}`);
  return body;
}

function routeBody(method, route) {
  const start = appSource.indexOf(`app.${method}('${route}'`);
  assert.notEqual(start, -1, `${method.toUpperCase()} ${route} must have a registered handler`);
  const nextRoute = appSource.indexOf('\n  app.', start + 1);
  return appSource.slice(start, nextRoute === -1 ? undefined : nextRoute);
}

function sqlOutcomes(body) {
  return new Set([...body.matchAll(/RETURN QUERY SELECT '([a-z_]+)'::text/g)].map((match) => match[1]));
}

function httpOutcomes(body, successOutcomes) {
  const outcomes = new Set([...body.matchAll(/\w+\?\.outcome==='([a-z_]+)'/g)].map((match) => match[1]));
  for (const match of body.matchAll(/!\[([^\]]+)\]\.includes\(row\?\.outcome\)/g)) {
    for (const outcome of match[1].matchAll(/'([a-z_]+)'/g)) outcomes.add(outcome[1]);
  }
  for (const outcome of successOutcomes) outcomes.add(outcome);
  for (const map of body.matchAll(/(?:const|let)\s+errors=\{([\s\S]*?)\};/g)) {
    for (const outcome of map[1].matchAll(/(?:^|,)\s*([a-z_]+)\s*:/g)) outcomes.add(outcome[1]);
  }
  return outcomes;
}

test('platform-admin SQL outcomes are all handled by their HTTP route adapters', () => {
  const routes = [
    { functionName: 'app_create_platform_operator', method: 'post', route: '/v1/platform/operators', success: ['created'] },
    { functionName: 'app_update_platform_operator', method: 'patch', route: '/v1/platform/operators/:principalId', success: ['updated'] },
    { functionName: 'app_request_contact_key_registration', method: 'post', route: '/v1/platform/contact-challenge-key-requests', success: ['created', 'replayed'] },
    { functionName: 'app_review_contact_key_registration', method: 'post', route: '/v1/platform/contact-challenge-key-requests/:requestId/decision', success: ['reviewed'] },
    { functionName: 'app_cancel_contact_key_registration', method: 'post', route: '/v1/platform/contact-challenge-key-requests/:requestId/cancel', success: ['cancelled'] },
    { functionName: 'app_update_support_access_policy', method: 'patch', route: '/v1/agency/support-access-policy', success: ['updated'] },
    { functionName: 'app_restore_support_access_policy', method: 'post', route: '/v1/agency/support-access-policy/history/:version/restore', success: ['restored'] },
    { functionName: 'app_restore_adjuster_license', method: 'post', route: '/v1/agency/members/:membershipId/licenses/:licenseId/history/:version/restore', success: ['restored'] },
    { functionName: 'app_request_support_access', method: 'post', route: '/v1/platform/support-grants', success: ['created', 'replayed'] },
    { functionName: 'app_review_support_access', method: 'patch', route: '/v1/agency/support-grants/:grantId/review', success: ['reviewed'] },
    { functionName: 'app_activate_support_access', method: 'patch', route: '/v1/platform/support-grants/:grantId/activate', success: ['activated'] },
    { functionName: 'app_revoke_support_access', method: 'patch', route: '/v1/platform/support-grants/:grantId/revoke', success: ['revoked'] },
    { functionName: 'app_admin_revoke_support_access', method: 'patch', route: '/v1/agency/support-grants/:grantId/revoke', success: ['revoked'] },
  ];

  for (const contract of routes) {
    const sourceOutcomes = sqlOutcomes(latestFunctionBody(contract.functionName));
    const handledOutcomes = httpOutcomes(routeBody(contract.method, contract.route), contract.success);
    assert.deepEqual([...sourceOutcomes].sort(), [...handledOutcomes].sort(),
      `${contract.functionName} SQL outcomes must not fall through to an unreviewed 500`);
  }

  assert.match(apiTestSource, /test\('OIDC staff authorization-code flow verifies synthetic tokens/,
    'the integrated support-access lifecycle stays covered by the isolated OIDC/admin scenario');
});
