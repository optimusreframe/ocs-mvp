const localRuntime = 'local-development';

export function assertDisposableApiTestRuntime(environment) {
  if (!environment || typeof environment !== 'object' || Array.isArray(environment)
    || (environment.OCS_RUNTIME !== undefined && environment.OCS_RUNTIME !== localRuntime)) {
    throw new TypeError('Disposable API tests require the local development runtime.');
  }
  return localRuntime;
}

/** Compose only the isolated, loopback PostgreSQL fixture used by this runner. */
export function createDisposableApiTestEnvironment(environment, port) {
  const runtime = assertDisposableApiTestRuntime(environment);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new TypeError('Disposable API tests require an allocated loopback port.');
  }
  return Object.freeze({
    ...environment,
    OCS_RUNTIME: runtime,
    OCS_LOCAL_DB_PORT: String(port),
    ADMIN_DATABASE_URL: `postgres://ocs_admin:local-only-ocs-admin@127.0.0.1:${port}/ocs_local`,
    DATABASE_URL: `postgres://ocs_app:local-only-ocs-app@127.0.0.1:${port}/ocs_local`,
  });
}
