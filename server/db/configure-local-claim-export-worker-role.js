import pg from 'pg';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertOcsLocalAdminMigrationDatabaseUrl, localAdminDatabaseUrl } from './local-config.js';
import { provisionLocalClaimExportWorkerRole } from './claim-export-worker-role.js';
import { runLocalOperationSafely } from '../safe-operational-error.js';

async function configureClaimExportWorkerRole() {
  if (process.env.OCS_RUNTIME !== 'local-development') throw new Error('Claim export worker setup is local-development only.');
  const password = process.env.OCS_CLAIM_EXPORT_WORKER_DATABASE_PASSWORD;
  const agencyId = process.env.OCS_CLAIM_EXPORT_WORKER_AGENCY_ID;
  if (typeof password !== 'string' || password.length < 32) throw new Error('Set OCS_CLAIM_EXPORT_WORKER_DATABASE_PASSWORD to a generated local secret of at least 32 characters.');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(agencyId ?? '')) throw new Error('Set OCS_CLAIM_EXPORT_WORKER_AGENCY_ID to the intended local agency UUID.');
  const url = assertOcsLocalAdminMigrationDatabaseUrl(localAdminDatabaseUrl());
  const client = new pg.Client({ connectionString: url.href, application_name: 'ocs-local-claim-export-worker-role-setup' });
  try {
    await client.connect();
    await provisionLocalClaimExportWorkerRole({ adminClient: client, password, agencyId });
    process.stdout.write('Local claims export worker role configured; secret remains in the environment only.\n');
  } finally {
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await runLocalOperationSafely('Claim export role setup', configureClaimExportWorkerRole);
}
