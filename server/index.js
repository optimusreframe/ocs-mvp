import { buildApp } from './app.js';
import { localDemoMitigationIdentityFromRequest, localDemoPortalIdentityFromRequest } from './actors.js';
import { assertOcsLocalDatabasePair, localAdminDatabaseUrl, localAppDatabaseUrl } from './db/local-config.js';
import { assertDatabaseMigrationsCurrent, localMigrationDirectory } from './db/schema-check.js';
import { loadCursorSigningKeyRing } from './cursor-key-ring.js';

if (process.env.OCS_RUNTIME !== 'local-development') {
  throw new Error('Refusing to start: this prototype only runs with OCS_RUNTIME=local-development.');
}
const cursorSigningKeyRing=loadCursorSigningKeyRing();
const { adminUrl, appUrl: databaseUrl } = assertOcsLocalDatabasePair({
  adminDatabaseUrl: localAdminDatabaseUrl(),
  appDatabaseUrl: localAppDatabaseUrl(),
  allowQa: true,
});
await assertDatabaseMigrationsCurrent({
  adminDatabaseUrl: adminUrl.href,
  appDatabaseUrl: databaseUrl.href,
  migrationDirectory: localMigrationDirectory(),
});
const app = await buildApp({
  documentRoot: process.env.OCS_LOCAL_DOCUMENT_ROOT,
  resolvePortalIdentity: localDemoPortalIdentityFromRequest,
  resolveMitigationIdentity: localDemoMitigationIdentityFromRequest,
  cursorSigningKeyRing,
});
const port = Number(process.env.PORT ?? 4179);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT must be an unprivileged local port.');
await app.listen({ host: '127.0.0.1', port });
process.stdout.write(`OCS local API listening on http://127.0.0.1:${port} (database ${databaseUrl.hostname}; synthetic demo actors and local portal identities only)\n`);
