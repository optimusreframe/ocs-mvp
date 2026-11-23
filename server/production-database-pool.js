import pg from 'pg';
import { assertProductionDatabaseSchemaCurrent } from './db/production-schema-readiness.js';
import { assertProductionAgencyBinding } from './db/production-agency-binding.js';
import { createPostgresRateLimitStore, createPostgresRateLimitStoreAfterLegacyRetirement } from './rate-limit/postgres-store.js';
import { isApplicationDatabaseLoginRole, verifyProductionApplicationDatabaseLogin } from './production-database-login.js';
import { safeOperationalErrorCode } from './safe-operational-error.js';
import { assertVerifiedTenantDeploymentMatches } from './tenant-deployment-manifest.js';
import { settlesWithin } from './runtime-lease-supervisor.js';

const { Pool } = pg;
const verifiedProductionPools = new WeakSet();
export const PRODUCTION_DATABASE_STATEMENT_TIMEOUT_MS = 10_000;
export const PRODUCTION_DATABASE_CLEANUP_TIMEOUT_MS = 5_000;

function defaultCleanupTimeout() {
  process.stderr.write('OCS production database pool cleanup exceeded its deadline. Process will terminate; runtime lease will expire if still held.\n');
  process.exit(1);
}

export function isVerifiedProductionDatabasePool(value) {
  return Boolean(value && typeof value === 'object' && verifiedProductionPools.has(value));
}

function invalid() {
  throw new Error('Production database pool could not be safely configured or verified.');
}

function defaultPoolErrorReporter({ code }) {
  process.stderr.write(`OCS production database pool background error (${code}).\n`);
}

function registerPoolErrorHandler(pool, reporter) {
  if (typeof pool?.on !== 'function' || typeof reporter !== 'function') invalid();
  pool.on('error', (error) => {
    const safeCode = safeOperationalErrorCode(error);
    const code = safeCode === 'UNSPECIFIED' ? 'unknown' : safeCode;
    try { reporter(Object.freeze({ code })); } catch {}
  });
}

function connectionStringFor(config, secretBundle) {
  if (!config || config.runtime !== 'production' || !isApplicationDatabaseLoginRole(config.databaseLoginRole)
    || !secretBundle || secretBundle.databaseLoginRole !== config.databaseLoginRole
    || !Buffer.isBuffer(secretBundle.databasePassword) || secretBundle.databasePassword.length < 1
    || secretBundle.databasePassword.length > 1024) invalid();
  let url;
  try { url = new URL(config.databaseUrl); } catch { invalid(); }
  const roleOptions = url.searchParams.getAll('options');
  const routingOverrides = ['host', 'hostaddr', 'port', 'user', 'password', 'dbname', 'service', 'servicefile'];
  const direct = config.databaseLoginRole === 'ocs_app' && roleOptions.length === 0;
  const rotated = config.databaseLoginRole !== 'ocs_app' && roleOptions.length === 1
    && roleOptions[0] === '-c role=ocs_app';
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.username !== config.databaseLoginRole
    || url.password || url.searchParams.getAll('sslmode').length !== 1
    || routingOverrides.some((key) => url.searchParams.has(key)) || url.hash
    || url.searchParams.get('sslmode') !== 'verify-full' || (!direct && !rotated)) invalid();
  const password = secretBundle.databasePassword.toString('utf8');
  if (!Buffer.from(password, 'utf8').equals(secretBundle.databasePassword) || password.includes('\u0000')) invalid();
  url.password = password;
  return url.href;
}

/** Create one preflighted app pool. Production bootstrap owns when this runs. */
export async function createProductionDatabasePool({
  config, tenantDeployment, secretBundle, PoolClass = Pool, migrationDirectory,
  onPoolError = defaultPoolErrorReporter,
  statementTimeoutMs = PRODUCTION_DATABASE_STATEMENT_TIMEOUT_MS,
  cleanupTimeoutMs = PRODUCTION_DATABASE_CLEANUP_TIMEOUT_MS,
  onCleanupTimeout = defaultCleanupTimeout,
  timers = globalThis,
} = {}) {
  if (typeof PoolClass !== 'function' || !Number.isSafeInteger(statementTimeoutMs) || statementTimeoutMs < 1 || statementTimeoutMs > 300_000
    || !Number.isSafeInteger(cleanupTimeoutMs) || cleanupTimeoutMs < 1 || cleanupTimeoutMs > 300_000
    || typeof onCleanupTimeout !== 'function') invalid();
  const connectionString = connectionStringFor(config, secretBundle);
  let verifiedDeployment;
  try {
    verifiedDeployment = assertVerifiedTenantDeploymentMatches({
      verified: tenantDeployment, agencyId: config.agencyId, publicOrigin: config.publicOrigin,
      runtimeId: config.runtimeId, deploymentGeneration: config.deploymentGeneration, releaseId: config.releaseId,
    });
  } catch { invalid(); }
  let pool;
  try {
    pool = new PoolClass({
      connectionString,
      max: 20,
      connectionTimeoutMillis: 10_000,
      statement_timeout: statementTimeoutMs,
      application_name: 'ocs-production-app',
    });
    registerPoolErrorHandler(pool, onPoolError);
    const databaseLoginEvidence = await verifyProductionApplicationDatabaseLogin({ database: pool, expectedLoginRole: config.databaseLoginRole });
    const schema = await assertProductionDatabaseSchemaCurrent({ database: pool, ...(migrationDirectory ? { migrationDirectory } : {}) });
    const agencyBinding = await assertProductionAgencyBinding({
      database: pool, agencyId: config.agencyId,
      databaseResourceId: verifiedDeployment.manifest.resourceBindings.database,
    });
    const keyRing = secretBundle.rateLimitHmacKeyRing;
    if (!keyRing || !(keyRing.keys instanceof Map)) invalid();
    const rateLimitStoreClass = keyRing.keys.has('legacy')
      ? createPostgresRateLimitStore({ database: pool, keySecretRing: keyRing })
      : await createPostgresRateLimitStoreAfterLegacyRetirement({ database: pool, keySecretRing: keyRing });
    const verified = Object.freeze({
      database: pool,
      databaseLoginEvidence,
      schema,
      agencyBinding,
      rateLimitStoreClass,
      rateLimitKeyMode: keyRing.keys.has('legacy') ? 'overlap' : 'legacy-retired',
    });
    verifiedProductionPools.add(verified);
    return verified;
  } catch {
    const cleanup = await settlesWithin(Promise.resolve().then(() => pool?.end()), cleanupTimeoutMs, timers);
    if (!cleanup.settled) {
      try { onCleanupTimeout(); } catch {}
    }
    invalid();
  }
}
