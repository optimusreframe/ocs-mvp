import pg from 'pg';
import { buildApp } from '../app.js';

process.env.OCS_RUNTIME = 'local-development';

const { Pool } = pg;
const config = JSON.parse(process.env.OCS_TENANT_API_SMOKE_CONFIG ?? '{}');
const pool = new Pool({ connectionString: config.databaseUrl, max: 3, application_name: `ocs-tenant-api-smoke-${config.label}` });
const actor = Object.freeze({
  id: config.actorId,
  agencyId: config.agencyId,
  membershipId: config.membershipId,
  role: config.role,
});

let app;
try {
  app = await buildApp({
    pool,
    resolveActor: () => actor,
    documentRoot: config.documentRoot,
    globalRateLimitMax: 1000,
  });
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  if (process.send) process.send({ type: 'ready', address, pid: process.pid });
} catch (error) {
  if (process.send) process.send({ type: 'error', message: error.message });
  await pool.end().catch(() => {});
  process.exitCode = 1;
}

process.on('message', async (message) => {
  if (message?.type !== 'stop') return;
  try {
    await app?.close();
    await pool.end();
    if (process.send) process.send({ type: 'closed' });
    process.disconnect?.();
  } catch (error) {
    if (process.send) process.send({ type: 'error', message: error.message });
    process.exitCode = 1;
  }
});
