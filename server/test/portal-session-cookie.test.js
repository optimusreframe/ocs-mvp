import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { clearPortalSessionCookie, clearPortalStepUpChallengeCookie, createOpaquePortalSession, hashPortalSessionToken, portalSessionCookie, portalSessionTokenFromHeader, portalStepUpChallengeCookie, portalStepUpTokenFromHeader, POLICYHOLDER_PORTAL_SESSION_TTL_SECONDS, POLICYHOLDER_PORTAL_STEP_UP_TTL_SECONDS } from '../auth/portal-session-cookie.js';

test('portal session tokens are opaque, random, and stored as a one-way digest',()=>{
  const session=createOpaquePortalSession();
  assert.match(session.token,/^[A-Za-z0-9_-]{43}$/);
  assert.equal(session.tokenHash.length,32);
  assert.deepEqual(session.tokenHash,createHash('sha256').update(session.token,'ascii').digest());
  assert.deepEqual(hashPortalSessionToken(session.token),session.tokenHash);
  assert.notEqual(createOpaquePortalSession().token,session.token);
});

test('portal cookies reject duplicate, malformed, oversized, and noncanonical values',()=>{
  const token=createOpaquePortalSession().token;
  assert.equal(portalSessionTokenFromHeader(`__Host-ocs_portal_session=${token}`),token);
  assert.equal(portalSessionTokenFromHeader(`other=x; __Host-ocs_portal_session=${token}; theme=dark`),token);
  assert.equal(portalSessionTokenFromHeader(`__Host-ocs_portal_session=${token}; __Host-ocs_portal_session=${token}`),null);
  assert.equal(portalSessionTokenFromHeader('__Host-ocs_portal_session=short'),null);
  assert.equal(portalSessionTokenFromHeader(`__Host-ocs_portal_session=${token}=`),null);
  assert.equal(portalSessionTokenFromHeader(`__Host-ocs_portal_session=${token}`.repeat(300)),null);
  assert.equal(portalSessionTokenFromHeader(null),null);
});

test('portal cookies are host-only, HttpOnly, Secure, strict same-site, and bounded to eight hours',()=>{
  const token=createOpaquePortalSession().token;
  const cookie=portalSessionCookie(token);
  assert.match(cookie,/^__Host-ocs_portal_session=/);
  for(const attribute of ['Path=/','HttpOnly','Secure','SameSite=Strict',`Max-Age=${POLICYHOLDER_PORTAL_SESSION_TTL_SECONDS}`])assert.ok(cookie.includes(attribute));
  assert.equal(cookie.includes('Domain='),false);
  assert.match(clearPortalSessionCookie(),/Max-Age=0/);
  assert.throws(()=>portalSessionCookie(token,POLICYHOLDER_PORTAL_SESSION_TTL_SECONDS+1));
  assert.throws(()=>portalSessionCookie('not-a-token'));
});

test('portal step-up challenges use a separate short-lived HttpOnly cookie',()=>{
  const token=createOpaquePortalSession().token;
  const cookie=portalStepUpChallengeCookie(token);
  assert.match(cookie,/^__Host-ocs_portal_challenge=/);
  for(const attribute of ['Path=/','HttpOnly','Secure','SameSite=Strict',`Max-Age=${POLICYHOLDER_PORTAL_STEP_UP_TTL_SECONDS}`])assert.ok(cookie.includes(attribute));
  assert.equal(cookie.includes('Domain='),false);
  assert.equal(portalStepUpTokenFromHeader(`other=x; ${cookie.split(';')[0]}; theme=dark`),token);
  assert.equal(portalStepUpTokenFromHeader(`${cookie.split(';')[0]}; __Host-ocs_portal_challenge=${token}`),null);
  assert.equal(portalStepUpTokenFromHeader('__Host-ocs_portal_challenge=short'),null);
  assert.match(clearPortalStepUpChallengeCookie(),/__Host-ocs_portal_challenge=;.*Max-Age=0;.*HttpOnly;.*Secure;.*SameSite=Strict/);
  assert.throws(()=>portalStepUpChallengeCookie(token,POLICYHOLDER_PORTAL_STEP_UP_TTL_SECONDS+1));
});
