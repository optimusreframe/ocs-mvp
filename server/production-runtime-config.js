import path from 'node:path';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { parseProductionRuntimeLeasePolicy } from './runtime-lease-policy.js';

const amrPattern = /^[A-Za-z0-9._:-]{1,64}$/;
const agencyIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const runtimeIdPattern = agencyIdPattern;
const releaseIdPattern = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const workspaceRoot = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const parsedConfigs = new WeakSet();

function invalid(...environmentVariableNames) {
  const error=new Error('Production runtime configuration is invalid; check the required OCS_* variables without printing their values.');
  const names=[...new Set(environmentVariableNames.flat().filter(name=>typeof name==='string'))];
  if(names.length)error.environmentVariableNames=Object.freeze(names);
  throw error;
}

function required(env, name, maxLength = 2048) {
  const value = env[name];
  if (typeof value !== 'string' || value.length < 1 || value.length > maxLength || value.trim() !== value) invalid(name);
  return value;
}

function parseHttpsEndpoint(value, name) {
  let url;
  try { url = new URL(value); } catch { invalid(name); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) invalid(name);
  return url.href;
}

function parseOrigin(value) {
  const endpoint = parseHttpsEndpoint(value, 'OCS_PUBLIC_ORIGIN');
  const url = new URL(endpoint);
  if (url.origin !== value || url.pathname !== '/' || url.search) invalid('OCS_PUBLIC_ORIGIN');
  return url.origin;
}

function parseSecretReference(env, name) {
  const value = required(env, name, 1024);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,1023}$/.test(value)
    || value.includes('..') || value.endsWith('/')) invalid(name);
  return value;
}

function parseDatabaseUrl(value) {
  let url;
  try { url = new URL(value); } catch { invalid('DATABASE_URL'); }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  let normalizedHostname = hostname;
  if (isIP(hostname) === 0) {
    // PostgreSQL URLs are non-special to WHATWG URL parsing, so aliases such as
    // 2130706433 and Unicode dot separators are not canonicalized there. Parse
    // the extracted host under a special scheme to apply browser/OS IPv4 and
    // IDNA normalization before enforcing the loopback policy. This is local
    // syntax normalization only; it does not perform DNS resolution.
    try {
      normalizedHostname = new URL(`https://${hostname}/`).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    } catch {
      invalid('DATABASE_URL');
    }
  }
  normalizedHostname = normalizedHostname.replace(/\.+$/g, '');
  const isLocalhostName = normalizedHostname === 'localhost' || normalizedHostname.endsWith('.localhost');
  const ipVersion = isIP(normalizedHostname);
  const loginRole = url.username;
  const options = url.searchParams.getAll('options');
  const routingOverrides = ['host', 'hostaddr', 'port', 'user', 'password', 'dbname', 'service', 'servicefile'];
  const directLogin = loginRole === 'ocs_app' && options.length === 0;
  const rotatedLogin = /^ocs_app_v[1-9][0-9]{0,7}$/.test(loginRole)
    && options.length === 1 && options[0] === '-c role=ocs_app';
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || (!directLogin && !rotatedLogin)
    || routingOverrides.some((key) => url.searchParams.has(key))
    || url.password
    || url.hash
    || !hostname
    || isLocalhostName
    || normalizedHostname.startsWith('::')
    || (ipVersion === 4 && (normalizedHostname.split('.')[0] === '127' || normalizedHostname === '0.0.0.0'))
    || url.searchParams.getAll('sslmode').length !== 1
    || url.searchParams.get('sslmode') !== 'verify-full') invalid('DATABASE_URL');
  return { url: url.href, loginRole };
}

/** Parse the server-side production contract without connecting to DB, IdP, or storage. */
export function parseProductionRuntimeConfig(env = process.env) {
  if (!env || typeof env !== 'object' || Array.isArray(env) || env.OCS_RUNTIME !== 'production') invalid('OCS_RUNTIME');

  const rawAgencyId = required(env, 'OCS_AGENCY_ID', 36);
  if (!agencyIdPattern.test(rawAgencyId)) invalid('OCS_AGENCY_ID');
  const agencyId = rawAgencyId.toLowerCase();
  const rawRuntimeId = required(env, 'OCS_RUNTIME_ID', 36);
  if (!runtimeIdPattern.test(rawRuntimeId)) invalid('OCS_RUNTIME_ID');
  const runtimeId = rawRuntimeId.toLowerCase();
  const rawDeploymentGeneration = required(env, 'OCS_DEPLOYMENT_GENERATION', 16);
  if (!/^[1-9][0-9]{0,15}$/.test(rawDeploymentGeneration)) invalid('OCS_DEPLOYMENT_GENERATION');
  const deploymentGeneration = Number(rawDeploymentGeneration);
  if (!Number.isSafeInteger(deploymentGeneration)) invalid('OCS_DEPLOYMENT_GENERATION');
  const releaseId = required(env, 'OCS_RELEASE_ID', 64);
  if (!releaseIdPattern.test(releaseId)) invalid('OCS_RELEASE_ID');
  const apiRuntimeLeasePolicy = parseProductionRuntimeLeasePolicy({ env, workerKind: 'agency-api' });

  const database = parseDatabaseUrl(required(env, 'DATABASE_URL', 4096));
  const publicOrigin = parseOrigin(required(env, 'OCS_PUBLIC_ORIGIN', 512));
  const issuer = required(env, 'OCS_OIDC_ISSUER', 512);
  // OIDC issuer identifiers are compared exactly with the token's `iss` claim.
  // Validate transport and URL safety without normalizing the configured identifier.
  parseHttpsEndpoint(issuer, 'OCS_OIDC_ISSUER');
  if (new URL(issuer).search) invalid('OCS_OIDC_ISSUER');
  const authorizationEndpoint = parseHttpsEndpoint(required(env, 'OCS_OIDC_AUTHORIZATION_ENDPOINT', 1024), 'OCS_OIDC_AUTHORIZATION_ENDPOINT');
  const tokenEndpoint = parseHttpsEndpoint(required(env, 'OCS_OIDC_TOKEN_ENDPOINT', 1024), 'OCS_OIDC_TOKEN_ENDPOINT');
  const jwksUri = parseHttpsEndpoint(required(env, 'OCS_OIDC_JWKS_URI', 1024), 'OCS_OIDC_JWKS_URI');
  const redirectUri = parseHttpsEndpoint(required(env, 'OCS_OIDC_REDIRECT_URI', 1024), 'OCS_OIDC_REDIRECT_URI');
  const redirect = new URL(redirectUri);
  if (redirect.origin !== publicOrigin || redirect.pathname !== '/v1/auth/oidc/callback' || redirect.search) invalid('OCS_PUBLIC_ORIGIN','OCS_OIDC_REDIRECT_URI');

  const requiredAcr = required(env, 'OCS_OIDC_REQUIRED_ACR', 256);
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(requiredAcr)) invalid('OCS_OIDC_REQUIRED_ACR');
  const requiredAmr = required(env, 'OCS_OIDC_REQUIRED_AMR', 256).split(',');
  if (!requiredAmr.length || requiredAmr.length > 10
    || requiredAmr.some((item) => !amrPattern.test(item))
    || new Set(requiredAmr).size !== requiredAmr.length) invalid('OCS_OIDC_REQUIRED_AMR');
  const clientId = required(env, 'OCS_OIDC_CLIENT_ID', 512);

  const secretReferences = Object.freeze({
    databasePassword: parseSecretReference(env, 'OCS_SECRET_REF_DATABASE_PASSWORD'),
    oidcCookieKeyRing: parseSecretReference(env, 'OCS_SECRET_REF_OIDC_COOKIE_KEY_RING'),
    rateLimitHmacKeyRing: parseSecretReference(env, 'OCS_SECRET_REF_RATE_LIMIT_HMAC_KEY_RING'),
    cursorSigningKeyRing: parseSecretReference(env, 'OCS_SECRET_REF_CURSOR_SIGNING_KEY_RING'),
    contactChallengeKeyRing: parseSecretReference(env, 'OCS_SECRET_REF_CONTACT_CHALLENGE_KEY_RING'),
    portalDeliveryEncryptionKeyRing: parseSecretReference(env, 'OCS_SECRET_REF_PORTAL_DELIVERY_ENCRYPTION_KEY_RING'),
  });
  if (new Set(Object.values(secretReferences)).size !== Object.keys(secretReferences).length) {
    const referenceNames={databasePassword:'OCS_SECRET_REF_DATABASE_PASSWORD',oidcCookieKeyRing:'OCS_SECRET_REF_OIDC_COOKIE_KEY_RING',rateLimitHmacKeyRing:'OCS_SECRET_REF_RATE_LIMIT_HMAC_KEY_RING',cursorSigningKeyRing:'OCS_SECRET_REF_CURSOR_SIGNING_KEY_RING',contactChallengeKeyRing:'OCS_SECRET_REF_CONTACT_CHALLENGE_KEY_RING',portalDeliveryEncryptionKeyRing:'OCS_SECRET_REF_PORTAL_DELIVERY_ENCRYPTION_KEY_RING'};
    const seen=new Map(),duplicates=[];
    for(const [name,value] of Object.entries(secretReferences)){if(seen.has(value))duplicates.push(seen.get(value),referenceNames[name]);else seen.set(value,referenceNames[name])}
    invalid(duplicates);
  }

  const documentRoot = required(env, 'OCS_DOCUMENT_ROOT', 4096);
  const resolvedDocumentRoot = path.resolve(documentRoot);
  const relativeStorage = path.relative(workspaceRoot, resolvedDocumentRoot);
  if (!path.isAbsolute(documentRoot) || resolvedDocumentRoot === path.parse(resolvedDocumentRoot).root
    || (relativeStorage === '' || (!relativeStorage.startsWith(`..${path.sep}`) && relativeStorage !== '..' && !path.isAbsolute(relativeStorage)))) invalid('OCS_DOCUMENT_ROOT');
  const rawPort = env.PORT ?? '8080';
  if (typeof rawPort !== 'string' || !/^\d{1,5}$/.test(rawPort)) invalid('PORT');
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) invalid('PORT');
  const host = env.HOST ?? '0.0.0.0';
  // Listen addresses are intentionally literal. DNS names can resolve to
  // loopback or change between preflight and bind, so deployments must choose
  // an explicit wildcard address behind their network ingress.
  if (host !== '0.0.0.0' && host !== '::') invalid('HOST');

  const config = Object.freeze({
    runtime: 'production',
    agencyId,
    runtimeId,
    deploymentGeneration,
    apiRuntimeLeasePolicy,
    releaseId,
    host,
    port,
    databaseUrl: database.url,
    databaseLoginRole: database.loginRole,
    publicOrigin,
    oidc: Object.freeze({ issuer, clientId, authorizationEndpoint, tokenEndpoint, jwksUri, redirectUri, requiredAcr, requiredAmr: Object.freeze([...requiredAmr]) }),
    secretReferences,
    documentRoot: resolvedDocumentRoot,
  });
  parsedConfigs.add(config);
  return config;
}

/** Reject hand-built lookalike config at internal production composition boundaries. */
export function assertParsedProductionRuntimeConfig(config) {
  if (!parsedConfigs.has(config)) invalid();
  return config;
}
