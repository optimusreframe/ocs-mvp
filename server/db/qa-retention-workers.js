import { fileURLToPath } from 'node:url';
import { assertOcsLocalAdminMigrationDatabaseUrl, localQaDatabaseName } from './local-config.js';

const retentionWorkers = [
  ['./idempotency-retention-worker.js', 'OCS_IDEMPOTENCY_RETENTION_INTERVAL_MS'],
  ['./rate-limit-retention-worker.js', 'OCS_RATE_LIMIT_RETENTION_INTERVAL_MS'],
  ['./policy-extraction-job-retention-worker.js', 'OCS_POLICY_JOB_RETENTION_INTERVAL_MS'],
  ['./oidc-login-transaction-retention-worker.js', 'OCS_OIDC_LOGIN_TRANSACTION_RETENTION_INTERVAL_MS'],
  ['../exports/claim-export-retention-worker.js', 'OCS_CLAIM_EXPORT_RETENTION_INTERVAL_MS'],
];

/** Return local QA retention child processes only after the explicit opt-in. */
export function qaRetentionWorkerSpecs({ env, supervisorUrl = import.meta.url } = {}) {
  if (!env || typeof env !== 'object') throw new TypeError('QA retention worker configuration requires an environment.');
  if (env.OCS_QA_ENABLE_RETENTION !== '1') return Object.freeze([]);
  const qaDatabaseName = localQaDatabaseName(env);
  assertOcsLocalAdminMigrationDatabaseUrl(env.ADMIN_DATABASE_URL, { allowQa: true, qaDatabaseName });
  if (!/^\d+$/.test(env.OCS_POLICY_JOB_RETENTION_MS ?? '') || Number(env.OCS_POLICY_JOB_RETENTION_MS) < 24 * 60 * 60 * 1000) {
    throw new Error('QA retention workers require an explicit OCS_POLICY_JOB_RETENTION_MS of at least 24 hours.');
  }
  if (!/^\d+$/.test(env.OCS_OIDC_LOGIN_TRANSACTION_RETENTION_MS ?? '') || Number(env.OCS_OIDC_LOGIN_TRANSACTION_RETENTION_MS) < 10 * 60 * 1000) {
    throw new Error('QA retention workers require an explicit OCS_OIDC_LOGIN_TRANSACTION_RETENTION_MS of at least ten minutes.');
  }
  const base = new URL('./', supervisorUrl);
  return Object.freeze(retentionWorkers.map(([script, intervalName]) => Object.freeze({
    script: fileURLToPath(new URL(script, base)),
    env: Object.freeze({ ...env, OCS_LOCAL_QA: '1', [intervalName]: env[intervalName] ?? '3600000' }),
  })));
}
