import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { parseProductionRuntimeConfig } from '../production-runtime-config.js';
import { PRODUCTION_RUNTIME_REQUIRED_ENVIRONMENT_VARIABLES } from '../production-runtime-environment.js';

function validEnvironment() {
  return {
    OCS_RUNTIME: 'production',
    OCS_AGENCY_ID: '11111111-1111-4111-8111-111111111111',
    OCS_RUNTIME_ID: '31111111-1111-4111-8111-111111111111',
    OCS_DEPLOYMENT_GENERATION: '1',
    OCS_AGENCY_API_RUNTIME_LEASE_TTL_MS: '30000',
    OCS_AGENCY_API_RUNTIME_LEASE_HEARTBEAT_MS: '5000',
    OCS_RELEASE_ID: 'ocs-2026.11.04+test',
    DATABASE_URL: 'postgres://ocs_app@db.example.invalid:5432/ocs?sslmode=verify-full',
    OCS_PUBLIC_ORIGIN: 'https://ocs.example.invalid',
    OCS_OIDC_ISSUER: 'https://identity.example.invalid',
    OCS_OIDC_CLIENT_ID: 'synthetic-client-id',
    OCS_OIDC_AUTHORIZATION_ENDPOINT: 'https://identity.example.invalid/authorize',
    OCS_OIDC_TOKEN_ENDPOINT: 'https://identity.example.invalid/token',
    OCS_OIDC_JWKS_URI: 'https://identity.example.invalid/keys',
    OCS_OIDC_REDIRECT_URI: 'https://ocs.example.invalid/v1/auth/oidc/callback',
    OCS_OIDC_REQUIRED_ACR: 'synthetic-mfa',
    OCS_OIDC_REQUIRED_AMR: 'pwd,mfa',
    OCS_SECRET_REF_DATABASE_PASSWORD: 'vault/ocs/database/app-password/versions/current',
    OCS_SECRET_REF_OIDC_COOKIE_KEY_RING: 'vault/ocs/oidc/cookie-key-ring/versions/current',
    OCS_SECRET_REF_RATE_LIMIT_HMAC_KEY_RING: 'vault/ocs/rate-limit/hmac-key-ring/versions/current',
    OCS_SECRET_REF_CURSOR_SIGNING_KEY_RING: 'vault/ocs/cursor/signing-ring/versions/current',
    OCS_SECRET_REF_CONTACT_CHALLENGE_KEY_RING: 'vault/ocs/contact-challenge/hmac-ring/versions/current',
    OCS_SECRET_REF_PORTAL_DELIVERY_ENCRYPTION_KEY_RING: 'vault/ocs/portal-delivery/encryption-ring/versions/current',
    OCS_DOCUMENT_ROOT: '/var/lib/ocs/private-documents',
    PORT: '8080',
    HOST: '0.0.0.0',
  };
}

test('production runtime config parses secret references and explicit OIDC assurance without loading credentials or connecting', () => {
  const config = parseProductionRuntimeConfig(validEnvironment());
  assert.equal(config.runtime, 'production');
  assert.equal(config.agencyId, '11111111-1111-4111-8111-111111111111');
  assert.equal(config.deploymentGeneration, 1);
  assert.equal(config.host, '0.0.0.0');
  assert.equal(config.port, 8080);
  assert.equal(config.databaseLoginRole, 'ocs_app');
  assert.equal(new URL(config.databaseUrl).searchParams.get('sslmode'), 'verify-full');
  assert.equal(config.oidc.requiredAcr, 'synthetic-mfa');
  assert.deepEqual(config.oidc.requiredAmr, ['pwd', 'mfa']);
  assert.equal(new URL(config.databaseUrl).password, '');
  assert.deepEqual(Object.keys(config.secretReferences).sort(), [
    'contactChallengeKeyRing', 'cursorSigningKeyRing', 'databasePassword', 'oidcCookieKeyRing', 'portalDeliveryEncryptionKeyRing', 'rateLimitHmacKeyRing',
  ]);
  assert.equal(config.secretReferences.oidcCookieKeyRing, 'vault/ocs/oidc/cookie-key-ring/versions/current');
  assert.equal(config.secretReferences.portalDeliveryEncryptionKeyRing, 'vault/ocs/portal-delivery/encryption-ring/versions/current');
  assert.equal(config.documentRoot, '/var/lib/ocs/private-documents');
});

test('production agency binding accepts UUID case variants but stores the canonical lower-case tenant ID', () => {
  const config = parseProductionRuntimeConfig({ ...validEnvironment(), OCS_AGENCY_ID: '11111111-1111-4111-8111-AAAAAAAAAAAA' });
  assert.equal(config.agencyId, '11111111-1111-4111-8111-aaaaaaaaaaaa');
});

test('production configuration preflight inventory covers every required parser variable name', () => {
  const observed=new Set();
  const tracked=new Proxy(validEnvironment(),{get(target,name,receiver){if(typeof name==='string'&&(name.startsWith('OCS_')||name==='DATABASE_URL'))observed.add(name);return Reflect.get(target,name,receiver)}});
  parseProductionRuntimeConfig(tracked);
  assert.deepEqual([...observed].sort(),[...PRODUCTION_RUNTIME_REQUIRED_ENVIRONMENT_VARIABLES].sort());
});

test('production runtime configuration requires a canonical positive deployment generation pin', () => {
  for (const value of ['', '0', '01', '-1', '1.5', '9007199254740992', 'not-a-generation']) {
    assert.throws(() => parseProductionRuntimeConfig({ ...validEnvironment(), OCS_DEPLOYMENT_GENERATION: value }), (error) => {
      assert.match(error.message, /Production runtime configuration is invalid/);
      assert.deepEqual(error.environmentVariableNames, ['OCS_DEPLOYMENT_GENERATION']);
      return true;
    });
  }
});

test('production runtime preserves the exact OIDC issuer identifier used by the token iss claim', () => {
  for (const issuer of ['https://accounts.google.com', 'https://identity.example.invalid/tenant/ocs']) {
    const config = parseProductionRuntimeConfig({ ...validEnvironment(), OCS_OIDC_ISSUER: issuer });
    assert.equal(config.oidc.issuer, issuer);
  }
});

test('production database login rotation accepts only versioned app logins forced into the least-privilege effective role', () => {
  const env = validEnvironment();
  env.DATABASE_URL = 'postgres://ocs_app_v2@db.example.invalid:5432/ocs?sslmode=verify-full&options=-c%20role%3Docs_app';
  const config = parseProductionRuntimeConfig(env);
  assert.equal(config.databaseLoginRole, 'ocs_app_v2');
  assert.equal(new URL(config.databaseUrl).searchParams.get('options'), '-c role=ocs_app');

  for (const username of ['ocs_admin', 'ocs_app_v0', 'ocs_app_v2x', 'ocs_app_v999999999']) {
    const invalid = { ...validEnvironment(), DATABASE_URL: `postgres://${username}@db.example.invalid/ocs?sslmode=verify-full&options=-c%20role%3Docs_app` };
    assert.throws(() => parseProductionRuntimeConfig(invalid), /Production runtime configuration is invalid/);
  }
  for (const options of ['-c role=ocs_admin', '-c role=ocs_app&-c statement_timeout=0', '']) {
    const invalid = { ...validEnvironment(), DATABASE_URL: `postgres://ocs_app_v2@db.example.invalid/ocs?sslmode=verify-full&options=${encodeURIComponent(options)}` };
    assert.throws(() => parseProductionRuntimeConfig(invalid), /Production runtime configuration is invalid/);
  }
});

test('production runtime config fails closed on identity, transport, secret, storage, and listener gaps without echoing values', () => {
  const cases = [
    ['runtime', { OCS_RUNTIME: 'local-development' }],
    ['missing agency binding', { OCS_AGENCY_ID: '' }],
    ['malformed agency binding', { OCS_AGENCY_ID: '../../other-tenant' }],
    ['database password embedded in URL', { DATABASE_URL: 'postgres://ocs_app:secret@db.example.invalid/ocs?sslmode=verify-full' }],
    ['database loopback', { DATABASE_URL: 'postgres://ocs_app@127.0.0.1/ocs?sslmode=verify-full' }],
    ['database abbreviated IPv4 loopback', { DATABASE_URL: 'postgres://ocs_app@127.1/ocs?sslmode=verify-full' }],
    ['database decimal IPv4 loopback', { DATABASE_URL: 'postgres://ocs_app@2130706433/ocs?sslmode=verify-full' }],
    ['database hexadecimal IPv4 loopback', { DATABASE_URL: 'postgres://ocs_app@0x7f000001/ocs?sslmode=verify-full' }],
    ['database octal IPv4 loopback', { DATABASE_URL: 'postgres://ocs_app@0177.0.0.1/ocs?sslmode=verify-full' }],
    ['database zero-padded IPv4 loopback', { DATABASE_URL: 'postgres://ocs_app@127.000.000.001/ocs?sslmode=verify-full' }],
    ['database localhost trailing dot', { DATABASE_URL: 'postgres://ocs_app@localhost./ocs?sslmode=verify-full' }],
    ['database localhost repeated root dots', { DATABASE_URL: 'postgres://ocs_app@localhost../ocs?sslmode=verify-full' }],
    ['database localhost subdomain', { DATABASE_URL: 'postgres://ocs_app@db.localhost./ocs?sslmode=verify-full' }],
    ['database localhost Unicode dot separator', { DATABASE_URL: 'postgres://ocs_app@db.localhost。/ocs?sslmode=verify-full' }],
    ['database IPv4-mapped IPv6 loopback', { DATABASE_URL: 'postgres://ocs_app@[::ffff:127.0.0.1]/ocs?sslmode=verify-full' }],
    ['database IPv4-compatible IPv6 loopback', { DATABASE_URL: 'postgres://ocs_app@[::127.0.0.1]/ocs?sslmode=verify-full' }],
    ['database IPv6 unspecified address', { DATABASE_URL: 'postgres://ocs_app@[::]/ocs?sslmode=verify-full' }],
    ['database TLS', { DATABASE_URL: 'postgres://ocs_app:secret@db.example.invalid/ocs?sslmode=disable' }],
    ['duplicate database TLS mode', { DATABASE_URL: 'postgres://ocs_app:secret@db.example.invalid/ocs?sslmode=verify-full&sslmode=disable' }],
    ['database role', { DATABASE_URL: 'postgres://postgres:secret@db.example.invalid/ocs?sslmode=verify-full' }],
    ['database host override', { DATABASE_URL: 'postgres://ocs_app@db.example.invalid/ocs?sslmode=verify-full&host=elsewhere.example' }],
    ['database role override', { DATABASE_URL: 'postgres://ocs_app@db.example.invalid/ocs?sslmode=verify-full&user=ocs_admin' }],
    ['OIDC redirect', { OCS_OIDC_REDIRECT_URI: 'https://other.example.invalid/v1/auth/oidc/callback' }],
    ['OIDC issuer query', { OCS_OIDC_ISSUER: 'https://identity.example.invalid?tenant=synthetic' }],
    ['OIDC assurance', { OCS_OIDC_REQUIRED_AMR: 'mfa,mfa' }],
    ['OIDC ACR whitespace', { OCS_OIDC_REQUIRED_ACR: 'synthetic mfa' }],
    ['OIDC ACR over verifier limit', { OCS_OIDC_REQUIRED_ACR: 'a'.repeat(129) }],
    ['OIDC AMR over verifier count', { OCS_OIDC_REQUIRED_AMR: 'a,b,c,d,e,f,g,h,i,j,k' }],
    ['missing password secret reference', { OCS_SECRET_REF_DATABASE_PASSWORD: '' }],
    ['malformed secret reference', { OCS_SECRET_REF_OIDC_COOKIE_KEY_RING: 'secret/../wrong' }],
    ['duplicate secret reference', { OCS_SECRET_REF_CONTACT_CHALLENGE_KEY_RING: 'vault/ocs/oidc/cookie-key-ring/versions/current' }],
    ['storage path', { OCS_DOCUMENT_ROOT: 'relative/private' }],
    ['storage workspace path', { OCS_DOCUMENT_ROOT: fileURLToPath(new URL('../private',import.meta.url)) }],
    ['listener', { PORT: '80' }],
    ['listener DNS name', { HOST: 'ocs.example.invalid' }],
    ['listener loopback', { HOST: '127.0.0.1' }],
    ['listener injection', { HOST: '0.0.0.0/healthz' }],
  ];
  for (const [name, override] of cases) {
    const env = { ...validEnvironment(), ...override };
    assert.throws(() => parseProductionRuntimeConfig(env), error => {
      assert.match(error.message, /Production runtime configuration is invalid/);
      assert.ok(Array.isArray(error.environmentVariableNames),`${name} should identify safe variable names`);
      assert.ok(error.environmentVariableNames.length>0,`${name} should identify at least one variable`);
      assert.ok(error.environmentVariableNames.every(variable=>PRODUCTION_RUNTIME_REQUIRED_ENVIRONMENT_VARIABLES.includes(variable)||['PORT','HOST'].includes(variable)),`${name} returned an unapproved variable name`);
      assert.doesNotMatch(error.message, /synthetic-password|do-not-echo-this-secret|vault\/ocs/);
      return true;
    }, name);
  }
});

test('configuration preflight reports failure without exposing supplied credentials or opening services', () => {
  const result = spawnSync(process.execPath, [new URL('../production-config-preflight.js', import.meta.url).pathname], {
    encoding: 'utf8',
    env: { ...process.env, OCS_RUNTIME: 'production', DATABASE_URL: 'postgres://ocs_app:never-print-this@db.example.invalid/ocs' },
    timeout: 5000,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Production configuration preflight failed/);
  assert.match(result.stderr, /Missing variable names: .*OCS_PUBLIC_ORIGIN.*OCS_OIDC_ISSUER/);
  assert.match(result.stderr, /OCS_SECRET_REF_PORTAL_DELIVERY_ENCRYPTION_KEY_RING/);
  assert.doesNotMatch(result.stderr,/Invalid variable names: OCS_RUNTIME/);
  assert.doesNotMatch(result.stderr, /never-print-this|db\.example\.invalid/);
  assert.doesNotMatch(result.stdout, /passed|connected|listening/);

  const malformed = spawnSync(process.execPath, [new URL('../production-config-preflight.js', import.meta.url).pathname], {
    encoding: 'utf8', env: { ...validEnvironment(), PORT: '80' }, timeout: 5000,
  });
  assert.equal(malformed.status, 1);
  assert.match(malformed.stderr, /Invalid variable names: PORT/);
  assert.doesNotMatch(malformed.stderr, /synthetic-client-id|vault\/ocs|db\.example\.invalid/);
});

test('configuration preflight identifies malformed secret references by name only',()=>{
  const marker='../synthetic-sensitive-reference-value';
  const malformed=spawnSync(process.execPath,[new URL('../production-config-preflight.js',import.meta.url).pathname],{
    encoding:'utf8',env:{...validEnvironment(),OCS_SECRET_REF_DATABASE_PASSWORD:marker},timeout:5000,
  });
  assert.equal(malformed.status,1);
  assert.match(malformed.stderr,/Invalid variable names: OCS_SECRET_REF_DATABASE_PASSWORD/);
  assert.doesNotMatch(malformed.stdout+malformed.stderr,/synthetic-sensitive-reference-value|vault\/ocs|db\.example\.invalid/);
});

test('synthetic complete config passes syntax preflight but cannot open the empty production composition', () => {
  const env={...process.env,...validEnvironment()};
  const configCheck=spawnSync(process.execPath,[new URL('../production-config-preflight.js',import.meta.url).pathname],{
    encoding:'utf8',env,timeout:5000,
  });
  assert.equal(configCheck.status,0,configCheck.stderr);
  assert.match(configCheck.stdout,/syntax and local invariants passed/);
  assert.match(configCheck.stdout,/No database, identity provider, or storage service was contacted/);

  const compositionCheck=spawnSync(process.execPath,[new URL('../production-runtime-composition-preflight.js',import.meta.url).pathname],{
    encoding:'utf8',env:{...env,OCS_RUNTIME_COMPOSITION_ID:'synthetic-runtime'},timeout:5000,
  });
  assert.equal(compositionCheck.status,1,'configuration alone must never start an unregistered production runtime');
  assert.match(compositionCheck.stderr,/runtime composition preflight failed/);
  assert.match(compositionCheck.stderr,/no reviewed static composition is registered/);
  assert.doesNotMatch(compositionCheck.stdout+compositionCheck.stderr,/synthetic-client-id|db\.example\.invalid|vault\/ocs/);
});
