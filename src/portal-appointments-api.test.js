import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const api = await readFile(new URL('../server/app.js', import.meta.url), 'utf8');

test('authenticated Portal requests the claim-scoped appointment page and clears it on claim changes', () => {
  const loader = demo.match(/async function loadLocalDemoPortalRequests\([\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(loader, /\/v1\/portal\/claims\/\$\{encodeURIComponent\(claim\.id\)\}\/appointments\?limit=25/);
  assert.match(loader, /visibility\?\.appointments!==false/);
  assert.match(loader, /localPortalRequests\.appointments=appointments\.body\.items\|\|\[\]/);
  assert.match(demo, /if\(requestedClaimId!==previousClaimId\)\{[^}]*appointments=\[\]/);
  assert.match(demo, /appointmentsSection\.dataset\.portalVisibility='appointments'/);
});

test('Portal appointment history has guarded cursor pagination and loading, empty, and retry states', () => {
  const loader = demo.match(/async function loadMoreLocalDemoPortalAppointments\(\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(loader, /appointmentsCursor/);
  assert.match(loader, /limit=25&cursor=/);
  assert.match(loader, /capturePortalSessionReadScope\(/);
  assert.match(loader, /portalClaimReadScopeIsCurrent\(scope,currentScope\(\),claimId,localPortalRequests\.claimId\)/);
  assert.match(loader, /pageToken=\+\+localPortalRequests\.appointmentsPageToken/);
  assert.match(loader, /pageToken===localPortalRequests\.appointmentsPageToken&&portalSessionIdentityIsCurrent/);
  assert.match(loader, /if\(!isCurrent\(\)\)return/);
  assert.match(loader, /catch\(error\)\{if\(isCurrent\(\)\)/);
  assert.match(loader, /clearLocalDemoPortalRequestState\(\);renderLocalDemoPortalRequests\(\)/);
  assert.match(loader, /redactLocalPortalAfterDeniedRead\('claims',error\)/);
  assert.match(demo, /data-portal-appointments-list/);
  assert.match(demo, /No appointments have been published for this claim\./);
  assert.match(demo, /Reintentar citas/);
  assert.match(demo, /data-portal-appointments-more/);
});

test('appointment API projection is tenant- and identity-scoped, linked only, bounded, and read-only', () => {
  const route = api.match(/app\.get\('\/v1\/portal\/claims\/:claimId\/appointments'[\s\S]*?\n  \}\);/)?.[0] ?? '';
  assert.ok(route);
  assert.match(route, /readPortalVisibility\(db,agencyId\);if\(!visibility\.appointments\)throw fail\(404/);
  assert.match(route, /cp\.policyholder_id=\$3/);
  assert.match(route, /WHERE c\.agency_id=\$1 AND c\.id=\$2/);
  assert.match(route, /pr\.calendar_event_id=e\.id AND pr\.policyholder_id=\$3 AND pr\.category='appointment'/);
  assert.match(route, /ORDER BY e\.starts_at DESC,e\.id DESC LIMIT \$6/);
  assert.match(route, /externalServices:false/);
  assert.doesNotMatch(route, /INSERT INTO|UPDATE\s+calendar_events|UPDATE\s+portal_requests/);
});
