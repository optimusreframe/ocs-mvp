import { createHash } from 'node:crypto';
import { createOidcIdTokenVerifier, OidcTokenError } from './oidc-id-token.js';
import { exchangeOidcAuthorizationCode } from './oidc-code-exchange.js';
import { beginOidcLoginTransaction, consumeOidcLoginTransaction } from './oidc-login-transaction.js';
import { createOpaqueSessionToken, sessionCookie, STAFF_SESSION_TTL_SECONDS } from './session-cookie.js';

const fail = (code) => { throw new OidcTokenError(code); };
const keyIdPattern = /^[A-Za-z0-9._-]{1,32}$/;
const agencyIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validCookieKeyConfig(config) {
  if (config.cookieKeyRing !== undefined) {
    const ring = config.cookieKeyRing;
    return config.cookieKey === undefined && ring && keyIdPattern.test(ring.activeKeyId ?? '')
      && ring.keys instanceof Map && ring.keys.size >= 1 && ring.keys.size <= 8
      && ring.keys.has(ring.activeKeyId)
      && [...ring.keys].every(([id, key]) => keyIdPattern.test(id) && Buffer.isBuffer(key) && key.length === 32);
  }
  return Buffer.isBuffer(config.cookieKey) && config.cookieKey.length === 32;
}

function validateAppOrigin(value) {
  let url;
  try { url = new URL(value); } catch { fail('invalid_configuration'); }
  if (url.protocol !== 'https:' || url.origin !== value || url.username || url.password || url.pathname !== '/' || url.search || url.hash) fail('invalid_configuration');
  return url.origin;
}

function requireConfiguredHttps(value) {
  let url;
  try { url = new URL(value); } catch { fail('invalid_configuration'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) fail('invalid_configuration');
}

/** OIDC authorization-code service. Configuration stays injectable and local providers are never inferred. */
export function createOidcAuthService({ db, config, now = Date.now } = {}) {
  if (!db || typeof db.query !== 'function' || !config || typeof config !== 'object' || Array.isArray(config) || typeof now !== 'function') fail('invalid_configuration');
  const appOrigin = validateAppOrigin(config.appOrigin);
  for (const endpoint of [config.issuer, config.authorizationEndpoint, config.tokenEndpoint, config.jwksUri, config.redirectUri]) requireConfiguredHttps(endpoint);
  const redirectUri = new URL(config.redirectUri);
  if (redirectUri.origin !== appOrigin || redirectUri.pathname !== '/v1/auth/oidc/callback' || redirectUri.search || redirectUri.hash) fail('invalid_configuration');
  if (typeof config.clientId !== 'string' || !config.clientId || config.clientId.length > 512 || !validCookieKeyConfig(config)) fail('invalid_configuration');
  if (config.tenantAgencyId !== undefined && (typeof config.tenantAgencyId !== 'string' || !agencyIdPattern.test(config.tenantAgencyId))) fail('invalid_configuration');
  const tenantAgencyId = config.tenantAgencyId === undefined ? null : config.tenantAgencyId.toLowerCase();
  const verifier = createOidcIdTokenVerifier({
    issuer: config.issuer,
    audience: config.clientId,
    trustedAudiences: config.trustedAudiences ?? [],
    jwksUri: config.jwksUri,
    requiredAcr: config.requiredAcr,
    requiredAmr: config.requiredAmr,
    fetchImpl: config.fetchImpl,
    now,
    clockToleranceSeconds: config.clockToleranceSeconds ?? 60,
    requestTimeoutMs: config.requestTimeoutMs ?? 5000,
    jwksCacheTtlMs: config.jwksCacheTtlMs ?? 300000,
  });

  async function startStaffLogin() {
    return beginOidcLoginTransaction({
      db,
      issuer: config.issuer,
      clientId: config.clientId,
      authorizationEndpoint: config.authorizationEndpoint,
      redirectUri: config.redirectUri,
      purpose: 'staff',
      requiredAcr: config.requiredAcr,
      cookieKey: config.cookieKey,
      cookieKeyRing: config.cookieKeyRing,
      now,
    });
  }

  async function cancelStaffLogin({ cookieValue, state } = {}) {
    return consumeOidcLoginTransaction({ db, cookieValue, state, issuer: config.issuer, clientId: config.clientId, redirectUri: config.redirectUri, purpose: 'staff', cookieKey: config.cookieKey, cookieKeyRing: config.cookieKeyRing, now });
  }

  async function completeStaffLogin({ cookieValue, state, code } = {}) {
    const transaction = await cancelStaffLogin({ cookieValue, state });
    const idToken = await exchangeOidcAuthorizationCode({
      tokenEndpoint: config.tokenEndpoint,
      clientId: config.clientId,
      redirectUri: transaction.redirectUri,
      code,
      codeVerifier: transaction.codeVerifier,
      fetchImpl: config.fetchImpl,
      requestTimeoutMs: config.tokenRequestTimeoutMs ?? 8000,
    });
    const identity = await verifier({ idToken, nonce: transaction.nonce });
    const session = createOpaqueSessionToken();
    const created = await db.query(`WITH expiry AS (SELECT transaction_timestamp() + ($5::integer * interval '1 second') AS expires_at)
      SELECT app_create_auth_session($1,$2,$3,$4,expiry.expires_at,$6::timestamptz,$7,$8::text[]) AS created,
        to_char(expiry.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS expires_at
      FROM expiry`, [session.tokenHash, identity.issuer, identity.subject, 'staff', STAFF_SESSION_TTL_SECONDS, identity.authenticatedAt, identity.acr, identity.amr]);
    if (created.rows[0]?.created !== true) fail('session_not_created');
    return Object.freeze({ setCookie: sessionCookie(session.token), expiresAt: created.rows[0].expires_at });
  }

  async function resolveSession(token) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const hash = createHash('sha256').update(token, 'ascii').digest();
    const resolved = await db.query('SELECT app_auth_session_is_active($1) AS active', [hash]);
    return resolved.rows[0]?.active === true ? Object.freeze({ hash }) : null;
  }

  /** Resolve a separately provisioned global operator, never from an agency role. */
  async function resolvePlatformOperator(token) {
    const session = await resolveSession(token);
    if (!session) return null;
    const resolved = await db.query('SELECT principal_id AS "principalId",capabilities,version,authenticated_at AS "authenticatedAt",authenticated_acr AS "authenticatedAcr",authenticated_amr AS "authenticatedAmr" FROM app_resolve_platform_operator($1)', [session.hash]);
    const row = resolved.rows[0];
    if (!row || !Array.isArray(row.capabilities)) return null;
    if (typeof row.authenticatedAcr !== 'string' || !Array.isArray(row.authenticatedAmr)) return Object.freeze({ principalId: row.principalId, capabilities: Object.freeze([...row.capabilities]), version: row.version, authenticatedAt: new Date(row.authenticatedAt).toISOString(), authenticationAssuranceRecorded: false });
    return Object.freeze({ principalId: row.principalId, capabilities: Object.freeze([...row.capabilities]), version: row.version, authenticatedAt: new Date(row.authenticatedAt).toISOString(), authenticatedAcr: row.authenticatedAcr, authenticatedAmr: Object.freeze([...row.authenticatedAmr]), authenticationAssuranceRecorded: true });
  }

  async function listAgencies(token, { afterAgencyId = null, limit = 50 } = {}) {
    const session = await resolveSession(token);
    if (!session) return null;
    if (tenantAgencyId) {
      if (afterAgencyId && afterAgencyId.toLowerCase() >= tenantAgencyId) return Object.freeze([]);
      const actor = await resolveActor(token, tenantAgencyId);
      if (!actor) return null;
      if (actor.membershipMissing) return Object.freeze([]);
      let client;
      let transactionOpen = false;
      try {
        client = await db.connect();
        if (!client || typeof client.query !== 'function' || typeof client.release !== 'function') fail('invalid_configuration');
        await client.query('BEGIN READ ONLY');
        transactionOpen = true;
        await client.query('SET LOCAL ROLE ocs_app');
        await client.query("SELECT set_config('ocs.agency_id',$1,true)", [tenantAgencyId]);
        const agency = await client.query("SELECT id,display_name FROM agencies WHERE id=$1 AND status='active'", [tenantAgencyId]);
        await client.query('COMMIT');
        transactionOpen = false;
        if (!Array.isArray(agency.rows) || agency.rows.length > 1
          || agency.rows.some(({ id }) => id !== tenantAgencyId)) fail('invalid_configuration');
        if (!agency.rows.length) return Object.freeze([]);
        const row = agency.rows[0];
        return Object.freeze([Object.freeze({ agencyId: row.id, displayName: row.display_name, membershipId: actor.membershipId, role: actor.role })]);
      } catch {
        if (transactionOpen && client) { try { await client.query('ROLLBACK'); } catch {} }
        fail('database_unavailable');
      } finally {
        try { client?.release(); } catch {}
      }
    }
    const listed = await db.query('SELECT agency_id AS "agencyId",display_name AS "displayName",membership_id AS "membershipId",member_role AS role FROM app_list_session_agencies_page($1,$2::uuid,$3::integer)', [session.hash, afterAgencyId, limit]);
    return Object.freeze(listed.rows.map((row) => Object.freeze(row)));
  }

  async function resolveActor(token, agencyId) {
    if (tenantAgencyId && (typeof agencyId !== 'string' || agencyId.toLowerCase() !== tenantAgencyId)) return null;
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const hash=createHash('sha256').update(token,'ascii').digest();
    const resolved = await db.query('SELECT principal_id AS id,agency_id AS "agencyId",membership_id AS "membershipId",member_role AS role FROM app_resolve_session_actor($1,$2)', [hash, agencyId]);
    if(resolved.rows[0])return Object.freeze(resolved.rows[0]);
    const active=await db.query('SELECT app_auth_session_is_active($1) AS active',[hash]);
    return active.rows[0]?.active===true?Object.freeze({membershipMissing:true}):null;
  }

  async function revokeSession(token) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
    const hash = createHash('sha256').update(token, 'ascii').digest();
    const revoked = await db.query("SELECT app_revoke_auth_session($1,'staff') AS revoked", [hash]);
    return revoked.rows[0]?.revoked === true;
  }

  return Object.freeze({ appOrigin, startStaffLogin, cancelStaffLogin, completeStaffLogin, resolveSession, resolvePlatformOperator, resolveActor, listAgencies, revokeSession });
}
