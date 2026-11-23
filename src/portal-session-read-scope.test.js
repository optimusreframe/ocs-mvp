import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  capturePortalSessionReadScope,
  portalClaimReadScopeIsCurrent,
  portalSessionIdentityIsCurrent,
  portalSessionReadScopeIsCurrent,
} from './portal-session-read-scope.js';

const customerScope = overrides => ({
  requestToken: 3,
  sessionGeneration: 8,
  agencyId: 'agency-demo',
  role: 'Customer',
  authenticated: true,
  ...overrides,
});

test('Portal read scope accepts only an authenticated Customer in a valid agency scope', () => {
  assert.deepEqual(capturePortalSessionReadScope(customerScope()), customerScope());
  for (const overrides of [
    { requestToken: 0 },
    { requestToken: Number.MAX_SAFE_INTEGER + 1 },
    { sessionGeneration: -1 },
    { agencyId: '' },
    { agencyId: 'bad\nagency' },
    { role: 'Admin' },
    { authenticated: false },
  ]) {
    assert.equal(capturePortalSessionReadScope(customerScope(overrides)), null);
  }
});

test('Portal read scope becomes stale when request, generation, agency, role, or auth changes', () => {
  const expected = capturePortalSessionReadScope(customerScope());
  assert.equal(portalSessionReadScopeIsCurrent(expected, customerScope()), true);
  for (const overrides of [
    { requestToken: 4 },
    { sessionGeneration: 9 },
    { agencyId: 'another-agency' },
    { role: 'Admin' },
    { authenticated: false },
  ]) {
    assert.equal(portalSessionReadScopeIsCurrent(expected, customerScope(overrides)), false);
  }
});

test('Portal session identity distinguishes session changes from a superseded request', () => {
  const expected = capturePortalSessionReadScope(customerScope());
  assert.equal(portalSessionIdentityIsCurrent(expected, customerScope({ requestToken: 4 })), true);
  assert.equal(portalSessionReadScopeIsCurrent(expected, customerScope({ requestToken: 4 })), false);
  assert.equal(portalSessionIdentityIsCurrent(expected, customerScope({ sessionGeneration: 9 })), false);
});

test('Portal claim read scope also binds the selected claim ID', () => {
  const expected = capturePortalSessionReadScope(customerScope());
  assert.equal(portalClaimReadScopeIsCurrent(expected, customerScope(), 'claim-demo-1', 'claim-demo-1'), true);
  assert.equal(portalClaimReadScopeIsCurrent(expected, customerScope(), 'claim-demo-1', 'claim-demo-2'), false);
  assert.equal(portalClaimReadScopeIsCurrent(expected, customerScope(), '', ''), false);
});

test('initial Portal loader checks session or claim scope after every awaited read', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function loadLocalDemoPortalRequests(');
  const end = source.indexOf('async function loadMoreLocalDemoPortalAppointments(', start);
  assert.ok(start >= 0 && end > start, 'initial Portal loader source is present');
  const loader = source.slice(start, end);
  assert.match(loader, /const context=capturePortalSessionReadScope\(/);
  assert.match(loader, /sessionGeneration:portalAuthEpoch\.snapshot\(\)/);
  assert.match(loader, /agencyId:currentPortalAgencyId\(\)/);
  assert.match(loader, /const isCurrentSession=\(\)=>portalSessionReadScopeIsCurrent\(/);
  assert.match(loader, /const isCurrentClaim=claimId=>portalClaimReadScopeIsCurrent\(/);
  const reads = [...loader.matchAll(/await localPortalApiRequest\(/g)];
  assert.equal(reads.length, 4, 'claims, welcome, appointments and requests are part of one initial read');
  for (const [index, match] of reads.entries()) {
    const after = loader.slice(match.index + match[0].length, reads[index + 1]?.index ?? loader.length);
    assert.match(after, index === 0 ? /if\(!isCurrentSession\(\)\)return/ : /if\(!isCurrentClaim\(claim\.id\)/,
      `read ${index + 1} discards a response when its session or selected claim changed`);
  }
  assert.match(loader, /finally\{if\(token===localPortalRequests\.requestToken\)\{if\(!isCurrentSession\(\)\)\{clearLocalDemoPortalRequestState\(\)/);
});

test('all Portal pagers fence success and failure by current session and selected claim', async () => {
  const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
  const pagers = [
    ['claims', 'async function loadMoreLocalDemoPortalClaims(', 'async function loadMoreLocalDemoPortalRequests(', /portalSessionReadScopeIsCurrent\(scope,currentScope\(\)\)/],
    ['appointments', 'async function loadMoreLocalDemoPortalAppointments(', 'async function loadMoreLocalDemoPortalClaims(', /portalClaimReadScopeIsCurrent\(scope,currentScope\(\),claimId,localPortalRequests\.claimId\)/],
    ['requests', 'async function loadMoreLocalDemoPortalRequests(', 'async function closeLocalPortalSession(', /portalClaimReadScopeIsCurrent\(scope,currentScope\(\),claimId,localPortalRequests\.claimId\)/],
  ];
  for (const [name, startMarker, endMarker, scopeGuard] of pagers) {
    const start = source.indexOf(startMarker);
    const end = source.indexOf(endMarker, start + startMarker.length);
    assert.ok(start >= 0 && end > start, `${name} pager source is present`);
    const pager = source.slice(start, end);
    assert.match(pager, /capturePortalSessionReadScope\(/, `${name} pager captures a Customer session`);
    assert.match(pager, scopeGuard, `${name} pager binds its response to the session and claim context`);
    const pageTokenField = name === 'claims' ? 'claimsPageToken' : name === 'appointments' ? 'appointmentsPageToken' : 'requestsPageToken';
    assert.match(pager, new RegExp(`const pageToken=\\+\\+localPortalRequests\\.${pageTokenField}`), `${name} page has its own operation generation`);
    assert.match(pager, new RegExp(`pageToken===localPortalRequests\\.${pageTokenField}&&portalSessionIdentityIsCurrent`), `${name} finally block cannot clear a newer page operation`);
    assert.match(pager, /await localPortalApiRequest\(/);
    assert.match(pager, /if\(!isCurrent\(\)\)return/, `${name} success path discards a stale page`);
    assert.match(pager, /catch\(error\)\{if\(isCurrent\(\)\)/, `${name} error path ignores stale failures`);
    assert.match(pager, /if\(pageToken===localPortalRequests\.[A-Za-z]+PageToken\)\{if\(!isSameSession\(\)\)\{clearLocalDemoPortalRequestState\(\)/,
      `${name} pager clears data when its session scope is stale`);
  }
});
