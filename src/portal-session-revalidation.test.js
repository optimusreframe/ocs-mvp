import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { portalVisibilityFromResponse, portalVisibilityPolicyChanged, shouldRevalidatePortalSession } from './portal-session-revalidation.js';

const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');

test('Portal policy revalidates only for an authenticated visible Customer session on the Portal', () => {
  const eligible = { authenticated: true, role: 'Customer', portalActive: true, documentVisible: true, busy: false, now: 100_000 };
  assert.equal(shouldRevalidatePortalSession(eligible), true);
  assert.equal(shouldRevalidatePortalSession({ ...eligible, authenticated: false }), false);
  assert.equal(shouldRevalidatePortalSession({ ...eligible, role: 'Admin' }), false);
  assert.equal(shouldRevalidatePortalSession({ ...eligible, portalActive: false }), false);
  assert.equal(shouldRevalidatePortalSession({ ...eligible, documentVisible: false }), false);
  assert.equal(shouldRevalidatePortalSession({ ...eligible, busy: true }), false);
});

test('Portal session revalidation is throttled to at most once per 30 seconds', () => {
  const session = { authenticated: true, role: 'Customer', portalActive: true, documentVisible: true, busy: false, now: 100_000 };
  assert.equal(shouldRevalidatePortalSession({ ...session, lastCheckedAt: 70_000 }), true);
  assert.equal(shouldRevalidatePortalSession({ ...session, lastCheckedAt: 70_001 }), false);
  assert.equal(shouldRevalidatePortalSession({ ...session, now: 100_000, lastCheckedAt: 110_000 }), false);
});

test('policy comparison ignores version metadata but detects every visibility change', () => {
  const current = { progress: true, documents: true, requests: true, appointments: true, support: true, version: 3 };
  assert.equal(portalVisibilityPolicyChanged(current, { ...current, version: 4 }), false);
  for (const field of ['progress', 'documents', 'requests', 'appointments', 'support']) {
    assert.equal(portalVisibilityPolicyChanged(current, { ...current, [field]: false }), true, `${field} changes must trigger a fresh projection`);
  }
  assert.equal(portalVisibilityPolicyChanged(null, current), true, 'missing policy triggers a fresh projection');
});

test('portal revalidation accepts the API visibility response and rejects malformed policies', () => {
  const policy = { progress: true, documents: true, requests: true, appointments: false, support: true, version: 2, externalServices: false };
  assert.deepEqual(portalVisibilityFromResponse(policy), policy, 'the visibility endpoint returns the policy as a flat object');
  assert.deepEqual(portalVisibilityFromResponse({ visibility: policy }), policy, 'a nested representation remains compatible');
  assert.equal(portalVisibilityFromResponse({ ...policy, externalServices: true }), null);
  assert.equal(portalVisibilityFromResponse({ ...policy, requests: 'true' }), null);
  assert.equal(portalVisibilityFromResponse({ ...policy, version: '2' }), null);
  assert.equal(portalVisibilityFromResponse(null), null);
});

test('Portal rechecks policy and claim relationships on focus, tab return, and a bounded active-session interval', () => {
  const revalidate = demo.match(/function installPortalPolicyRevalidation\(\)[\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(demo, /window\.addEventListener\('focus',revalidate\)/);
  assert.match(demo, /document\.addEventListener\('visibilitychange',revalidate\)/);
  assert.match(demo, /window\.setInterval\(\(\)=>void revalidate\(\),30_000\)/);
  assert.match(demo, /localPortalApiRequest\('\/v1\/portal\/visibility'\)/);
  assert.doesNotMatch(demo.match(/function installPortalPolicyRevalidation\(\)[\s\S]*?\n\}/)?.[0] ?? '', /portal\/claims/);
  assert.match(revalidate, /applyLocalPortalVisibilityPolicy\(policy\);\s*\/\/ Claim-policyholder links can be revoked without changing the tenant's\s*\/\/ general visibility policy\. Always refresh the authoritative claim list\s*\/\/ so an already-rendered claim projection is removed on the next check\.\s*await loadLocalDemoPortalRequests\(\{refreshClaims:true,preserveMessage:true,requestedClaimId:localPortalRequests\.claimId\}\)/);
  assert.doesNotMatch(revalidate, /if\(changed\|\|!localPortalRequests\.loaded\|\|!localPortalRequests\.claimId\)/);
  assert.match(demo, /clearLocalDemoPortalRequestState\(\);\s*localPortalRequests\.loaded=true;\s*localPortalRequests\.error=/);
  assert.match(demo, /function installPortalPolicyRevalidation\(\)[\s\S]*shouldRevalidatePortalSession\([\s\S]*portalDemoAuthenticated[\s\S]*state\.roleDemo[\s\S]*\.screen\.active/);
  assert.match(revalidate, /capturePortalSessionReadScope\(\{requestToken:localPortalRequests\.requestToken,sessionGeneration:portalAuthEpoch\.snapshot\(\),agencyId:currentPortalAgencyId\(\),role:state\.roleDemo,authenticated:portalDemoAuthenticated\}\)/);
  assert.match(revalidate, /portalPolicyRevalidationBusy\|\|localPortalRequests\.loading/);
  assert.match(revalidate, /const operation=\+\+portalPolicyRevalidationRequest;portalPolicyRevalidationBusy=true/);
  assert.match(revalidate, /operation===portalPolicyRevalidationRequest&&portalSessionReadScopeIsCurrent\(scope,currentScope\(\)\)/);
  assert.match(revalidate, /portalSessionReadScopeIsCurrent\(scope,currentScope\(\)\)/);
  assert.match(revalidate, /await localPortalApiRequest\('\/v1\/portal\/visibility'\);\s*if\(!isCurrent\(\)\)return/);
  assert.match(revalidate, /catch\(error\)\{\s*if\(!isCurrent\(\)\)return/);
  assert.match(revalidate, /finally\{\s*if\(operation===portalPolicyRevalidationRequest\)portalPolicyRevalidationBusy=false/);
  const clear = demo.match(/function clearLocalDemoPortalRequestState\(\)\{[\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(clear, /portalPolicyRevalidationRequest\+\+;portalPolicyRevalidationBusy=false/);
});
