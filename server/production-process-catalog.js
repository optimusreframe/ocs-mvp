/** Code-level inventory only. Production registries stay closed until reviewed providers exist. */
export const PRODUCTION_API_PROCESS_KIND = 'agency-api';

export const PRODUCTION_APPLICATION_WORKER_KINDS = Object.freeze([
  'document-scanner',
  'policy-extraction',
  'claim-export',
  'portal-delivery',
  'automation-schedule',
  'provider-sync',
]);

export const PRODUCTION_BACKUP_WORKER_KIND = 'backup';

export const PRODUCTION_MAINTENANCE_WORKER_KINDS = Object.freeze([
  'idempotency-retention',
  'rate-limit-retention',
  'policy-job-retention',
  'oidc-login-transaction-retention',
  'claim-export-retention',
  'contact-challenge-expiry',
  'backup-restore-session-reconciliation',
]);

export const PRODUCTION_LEASED_PROCESS_KINDS = Object.freeze([
  PRODUCTION_API_PROCESS_KIND,
  ...PRODUCTION_APPLICATION_WORKER_KINDS,
  PRODUCTION_BACKUP_WORKER_KIND,
  ...PRODUCTION_MAINTENANCE_WORKER_KINDS,
]);
