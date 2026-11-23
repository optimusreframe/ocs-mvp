const localDatabasePort = () => {
  const rawPort = process.env.OCS_LOCAL_DB_PORT ?? '55432';
  if (!/^\d{1,5}$/.test(rawPort)) {
    throw new Error('OCS_LOCAL_DB_PORT must be a valid loopback port.');
  }
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('OCS_LOCAL_DB_PORT must be a valid loopback port.');
  }
  return String(port);
};

export const localAdminDatabaseUrl = () => process.env.ADMIN_DATABASE_URL
  ?? `postgres://ocs_admin:local-only-ocs-admin@127.0.0.1:${localDatabasePort()}/ocs_local`;

export const localAppDatabaseUrl = () => process.env.DATABASE_URL
  ?? `postgres://ocs_app:local-only-ocs-app@127.0.0.1:${localDatabasePort()}/ocs_local`;

export function localQaDatabaseName(env = process.env) {
  if (!env || typeof env !== 'object') throw new TypeError('Local QA database selection requires an environment.');
  const name = env.OCS_LOCAL_QA_DATABASE ?? 'ocs_qa';
  if (name !== 'ocs_qa' && !/^ocs_qa_[a-z0-9]{1,16}$/.test(name)) {
    throw new Error('OCS_LOCAL_QA_DATABASE must be ocs_qa or an isolated ocs_qa_<suffix> name.');
  }
  return name;
}

export const localQaDatabaseUrl = (value, expectedUsername, { env = process.env } = {}) => {
  const url = assertLoopbackDatabaseUrl(value);
  const databaseName = localQaDatabaseName(env);
  if (url.hostname !== '127.0.0.1'
    || (url.port || '5432') !== localDatabasePort()
    || url.pathname !== '/ocs_local'
    || url.username !== expectedUsername) {
    throw new Error(`OCS local QA accepts only the project ocs_local target on 127.0.0.1:${localDatabasePort()} as ${expectedUsername}.`);
  }
  url.pathname = `/${databaseName}`;
  return url.href;
};

export const localQaAdminDatabaseUrl = ({ env = process.env } = {}) => localQaDatabaseUrl(localAdminDatabaseUrl(), 'ocs_admin', { env });
export const localQaAppDatabaseUrl = ({ env = process.env } = {}) => localQaDatabaseUrl(localAppDatabaseUrl(), 'ocs_app', { env });

export const localScannerDatabaseUrl = () => {
  if (process.env.SCANNER_DATABASE_URL) return process.env.SCANNER_DATABASE_URL;
  if (!process.env.OCS_SCANNER_DATABASE_PASSWORD) throw new Error('Configure a local-only OCS_SCANNER_DATABASE_PASSWORD.');
  const url = new URL(localAppDatabaseUrl());
  url.username = 'ocs_scanner';
  url.password = process.env.OCS_SCANNER_DATABASE_PASSWORD;
  return url.href;
};

export const localPolicyWorkerDatabaseUrl = ({ env = process.env } = {}) => {
  if (env.OCS_POLICY_WORKER_DATABASE_URL) return env.OCS_POLICY_WORKER_DATABASE_URL;
  const password = env.OCS_POLICY_WORKER_DATABASE_PASSWORD;
  if (!password) throw new Error('Configure a local-only OCS_POLICY_WORKER_DATABASE_PASSWORD.');
  const url = new URL(env.DATABASE_URL ?? localAppDatabaseUrl());
  url.username = 'ocs_policy_worker_local';
  url.password = password;
  return url.href;
};

export const localClaimExportWorkerDatabaseUrl = ({ env = process.env } = {}) => {
  if (env.OCS_CLAIM_EXPORT_WORKER_DATABASE_URL) return env.OCS_CLAIM_EXPORT_WORKER_DATABASE_URL;
  const password = env.OCS_CLAIM_EXPORT_WORKER_DATABASE_PASSWORD;
  if (!password) throw new Error('Configure a local-only OCS_CLAIM_EXPORT_WORKER_DATABASE_PASSWORD.');
  const url = new URL(env.DATABASE_URL ?? localAppDatabaseUrl());
  url.username = 'ocs_claim_export_worker_local';
  url.password = password;
  return url.href;
};

export const localAutomationScheduleWorkerDatabaseUrl = ({ env = process.env } = {}) => {
  if (env.OCS_AUTOMATION_SCHEDULE_WORKER_DATABASE_URL) return env.OCS_AUTOMATION_SCHEDULE_WORKER_DATABASE_URL;
  const password = env.OCS_AUTOMATION_SCHEDULE_WORKER_DATABASE_PASSWORD;
  if (!password) throw new Error('Configure a local-only OCS_AUTOMATION_SCHEDULE_WORKER_DATABASE_PASSWORD.');
  const url = new URL(env.DATABASE_URL ?? localAppDatabaseUrl());
  url.username = 'ocs_automation_scheduled_worker_local';
  url.password = password;
  url.searchParams.set('options','-c role=ocs_automation_scheduled_worker');
  return url.href;
};

const OCS_LOCAL_HOST = '127.0.0.1';

export function assertOcsLocalDatabaseUrl(value, expectedUsername, { allowQa = false, qaDatabaseName = localQaDatabaseName() } = {}) {
  const url = assertLoopbackDatabaseUrl(value);
  const allowedPaths = allowQa ? ['/ocs_local', `/${qaDatabaseName}`] : ['/ocs_local'];
  if (url.hostname !== OCS_LOCAL_HOST
    || url.port !== localDatabasePort()
    || !allowedPaths.includes(url.pathname)
    || url.username !== expectedUsername) {
    throw new Error(`OCS accepts only its loopback ${allowQa ? `ocs_local or ${qaDatabaseName}` : 'ocs_local'} database on 127.0.0.1:${localDatabasePort()} as ${expectedUsername}.`);
  }
  return url;
}

export function assertOcsLocalAdminMigrationDatabaseUrl(value, { allowQa = false, qaDatabaseName = localQaDatabaseName() } = {}) {
  const url = assertOcsLocalDatabaseUrl(value, 'ocs_admin', { allowQa, qaDatabaseName });
  const expectedPath = allowQa ? `/${qaDatabaseName}` : '/ocs_local';
  if (url.pathname !== expectedPath) {
    throw new Error(`OCS migration target must be the explicit local ${allowQa ? qaDatabaseName : 'ocs_local'} database.`);
  }
  return url;
}

export function assertOcsLocalDatabasePair({ adminDatabaseUrl, appDatabaseUrl, allowQa = false, qaDatabaseName = localQaDatabaseName() } = {}) {
  const adminUrl = assertOcsLocalDatabaseUrl(adminDatabaseUrl, 'ocs_admin', { allowQa, qaDatabaseName });
  const appUrl = assertOcsLocalDatabaseUrl(appDatabaseUrl, 'ocs_app', { allowQa, qaDatabaseName });
  if (adminUrl.hostname !== appUrl.hostname || adminUrl.port !== appUrl.port || adminUrl.pathname !== appUrl.pathname) {
    throw new Error('OCS admin and app database URLs must target the same project-local database.');
  }
  return { adminUrl, appUrl };
}

export function assertOcsTestDatabaseUrl(value, expectedRole) {
  const url = assertLoopbackDatabaseUrl(value);
  const isProjectRole = ['ocs_admin', 'ocs_app'].includes(expectedRole) && url.username === expectedRole;
  const isRotatingAppTestRole = /^ocs_app_v[0-9]{1,8}$/.test(expectedRole)
    && url.username === expectedRole
    && url.searchParams.getAll('options').length === 1
    && url.searchParams.get('options') === '-c role=ocs_app';
  const isScannerTestRole = expectedRole === 'ocs_scanner'
    && /^ocs_scan_test_[0-9]+_[a-f0-9]{8}$/.test(url.username)
    && url.searchParams.getAll('options').length === 1
    && url.searchParams.get('options') === '-c role=ocs_scanner';
  const isPolicyWorkerTestRole = expectedRole === 'ocs_policy_worker'
    && /^ocs_policy_test_[0-9]+_[a-f0-9]{8}$/.test(url.username);
  const isAutomationScheduleWorkerTestRole = expectedRole === 'ocs_automation_scheduled_worker'
    && /^ocs_automation_test_[a-z0-9_]+$/i.test(url.username);
  if (url.hostname !== OCS_LOCAL_HOST
    || url.port !== localDatabasePort()
    || !/^\/ocs_test_[0-9]+_[a-f0-9]{10}$/.test(url.pathname)
    || (!isProjectRole && !isRotatingAppTestRole && !isScannerTestRole && !isPolicyWorkerTestRole && !isAutomationScheduleWorkerTestRole)) {
    throw new Error(`OCS database tests accept only an isolated ocs_test_* database on 127.0.0.1:${localDatabasePort()} with the expected ${expectedRole} role.`);
  }
  return url;
}

export function assertLoopbackDatabaseUrl(value) {
  const url = new URL(value);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('OCS local development accepts PostgreSQL URLs only.');
  }
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new Error('OCS local development accepts database connections only to loopback hosts.');
  }
  // pg-connection-string gives `host`, `port`, and `user` query parameters
  // precedence over the URL authority. Reject those and libpq-style routing
  // aliases so a URL that looks local cannot select another host, port, or role.
  if (['host', 'hostaddr', 'port', 'user', 'service', 'servicefile'].some((key) => url.searchParams.has(key))) {
    throw new Error('OCS local development does not allow database routing overrides.');
  }
  return url;
}
