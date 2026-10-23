export const localAdminDatabaseUrl = () => process.env.ADMIN_DATABASE_URL
  ?? 'postgres://ocs_admin:local-only-ocs-admin@127.0.0.1:55432/ocs_local';

export const localAppDatabaseUrl = () => process.env.DATABASE_URL
  ?? 'postgres://ocs_app:local-only-ocs-app@127.0.0.1:55432/ocs_local';

export function assertLoopbackDatabaseUrl(value) {
  const url = new URL(value);
  if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname)) {
    throw new Error('OCS local development accepts database connections only to loopback hosts.');
  }
  return url;
}
