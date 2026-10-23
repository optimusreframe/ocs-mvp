import { buildApp } from './app.js';
import { assertLoopbackDatabaseUrl, localAppDatabaseUrl } from './db/local-config.js';

if (process.env.OCS_RUNTIME !== 'local-development') {
  throw new Error('Refusing to start: this prototype only runs with OCS_RUNTIME=local-development.');
}
const databaseUrl = assertLoopbackDatabaseUrl(localAppDatabaseUrl());
const app = buildApp();
const port = Number(process.env.PORT ?? 4179);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT must be an unprivileged local port.');
await app.listen({ host: '127.0.0.1', port });
process.stdout.write(`OCS local API listening on http://127.0.0.1:${port} (database ${databaseUrl.hostname}; synthetic demo actors only)\n`);
