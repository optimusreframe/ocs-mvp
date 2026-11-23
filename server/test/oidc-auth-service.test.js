import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createOidcAuthService } from '../auth/oidc-auth-service.js';
import { OidcTokenError } from '../auth/oidc-id-token.js';
import { parseOidcCookieKeyRing } from '../auth/oidc-cookie-keyring.js';

const appOrigin='https://ocs.example.invalid';
const validConfig={
  appOrigin,
  issuer:'https://identity.example.invalid',
  clientId:'ocs-test-client',
  authorizationEndpoint:'https://identity.example.invalid/authorize',
  tokenEndpoint:'https://identity.example.invalid/token',
  jwksUri:'https://identity.example.invalid/jwks',
  redirectUri:`${appOrigin}/v1/auth/oidc/callback`,
  cookieKey:Buffer.alloc(32,0x4a),
  requiredAcr:'ocs-test-mfa',
  requiredAmr:['mfa'],
};

test('OIDC service accepts only the application callback on its configured origin',()=>{
  assert.doesNotThrow(()=>createOidcAuthService({db:{query:async()=>({rows:[]})},config:validConfig}));
  for(const redirectUri of [
    'https://attacker.example.invalid/v1/auth/oidc/callback',
    `${appOrigin}/unexpected-callback`,
    `${appOrigin}/v1/auth/oidc/callback?next=https://attacker.example.invalid`,
  ]){
    assert.throws(
      ()=>createOidcAuthService({db:{query:async()=>({rows:[]})},config:{...validConfig,redirectUri}}),
      error=>error instanceof OidcTokenError&&error.code==='invalid_configuration',
      `must reject redirect URI ${redirectUri}`,
    );
  }
});

test('OIDC service fails closed unless explicit assurance and authentication method policy is configured',()=>{
  assert.throws(()=>createOidcAuthService({db:{query:async()=>({rows:[]})},config:(({requiredAcr, ...withoutAcr})=>withoutAcr)(validConfig)}),error=>error instanceof OidcTokenError&&error.code==='invalid_configuration');
  assert.throws(()=>createOidcAuthService({db:{query:async()=>({rows:[]})},config:{...validConfig,requiredAmr:[]}}),error=>error instanceof OidcTokenError&&error.code==='invalid_configuration');
});

test('tenant-pinned OIDC service lists only its configured agency and rejects cross-tenant actor resolution', async () => {
  const tenantAgencyId = '11111111-1111-4111-8111-111111111111';
  const foreignAgencyId = '22222222-2222-4222-8222-222222222222';
  const sql = [];
  const database = {
    async query(statement, values) {
      sql.push({ statement, values });
      if (statement.includes('app_auth_session_is_active')) return { rows: [{ active: true }] };
      if (statement.includes('app_resolve_session_actor')) return { rows: [{ id: '81111111-1111-4111-8111-111111111111', agencyId: tenantAgencyId, membershipId: '71111111-1111-4111-8111-111111111111', role: 'agency_admin' }] };
      throw new Error('unexpected synthetic OIDC query');
    },
    async connect() {
      return {
        async query(statement, values) {
          sql.push({ statement, values });
          if (statement.includes('FROM agencies')) return { rows: [{ id: tenantAgencyId, display_name: 'Synthetic Agency' }] };
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  const token = 's'.repeat(43);
  const service = createOidcAuthService({ db: database, config: { ...validConfig, tenantAgencyId: tenantAgencyId.toUpperCase() } });
  assert.deepEqual(await service.listAgencies(token, { limit: 100 }), [{
    agencyId: tenantAgencyId, displayName: 'Synthetic Agency', membershipId: '71111111-1111-4111-8111-111111111111', role: 'agency_admin',
  }]);
  assert.deepEqual(await service.listAgencies(token, { afterAgencyId: tenantAgencyId, limit: 100 }), []);
  const queryCount = sql.length;
  assert.equal(await service.resolveActor(token, foreignAgencyId), null);
  assert.equal(sql.length, queryCount, 'a foreign agency selector is rejected before a database lookup');
  assert.ok(sql.some(({ statement }) => statement === 'SET LOCAL ROLE ocs_app'));
  assert.ok(sql.some(({ statement, values }) => statement.includes("set_config('ocs.agency_id'") && values[0] === tenantAgencyId));
  assert.throws(() => createOidcAuthService({ db: database, config: { ...validConfig, tenantAgencyId: 'not-an-agency-id' } }), error => error instanceof OidcTokenError && error.code === 'invalid_configuration');
});

test('OIDC service can issue a synthetic login transaction with a versioned cookie keyring', async () => {
  const key = randomBytes(32);
  const cookieKeyRing = parseOidcCookieKeyRing(JSON.stringify({ activeKeyId: 'k2026', keys: { k2026: key.toString('base64url') } }));
  const calls = [];
  const service = createOidcAuthService({ db: { query: async (...args) => { calls.push(args); return { rows: [{ created: true }] }; } }, config: { ...validConfig, cookieKey: undefined, cookieKeyRing } });
  const transaction = await service.startStaffLogin();
  const envelope = Buffer.from(transaction.cookieValue, 'base64url');
  assert.equal(envelope.subarray(0, 4).toString('ascii'), 'OCS1');
  assert.equal(envelope.subarray(5, 10).toString('ascii'), 'k2026');
  assert.equal(calls[0][0], 'SELECT app_create_auth_login_transaction($1,$2,$3) AS created');
  assert.throws(() => createOidcAuthService({ db: { query: async () => ({ rows: [] }) }, config: { ...validConfig, cookieKey: undefined, cookieKeyRing: { activeKeyId: 'missing', keys: new Map([['other', key]]) } } }), error => error instanceof OidcTokenError && error.code === 'invalid_configuration');
});
