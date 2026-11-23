import pg from 'pg';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertOcsLocalDatabaseUrl, localAdminDatabaseUrl } from './local-config.js';
import { provisionLocalPolicyWorkerRole } from './policy-worker-role.js';
import { runLocalOperationSafely } from '../safe-operational-error.js';

async function configurePolicyWorkerRole() {
  if (process.env.OCS_RUNTIME !== 'local-development') throw new Error('Policy worker role setup is restricted to OCS_RUNTIME=local-development.');
  const password = process.env.OCS_POLICY_WORKER_DATABASE_PASSWORD;
  if (typeof password !== 'string' || password.length < 32) throw new Error('Set OCS_POLICY_WORKER_DATABASE_PASSWORD to a generated local secret of at least 32 characters. It is not saved by this script.');
  const agencyId = process.env.OCS_POLICY_WORKER_AGENCY_ID;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(agencyId ?? '')) throw new Error('Set OCS_POLICY_WORKER_AGENCY_ID to the intended local agency UUID.');

  const adminUrl = assertOcsLocalDatabaseUrl(localAdminDatabaseUrl(), 'ocs_admin');
  const client = new pg.Client({ connectionString: adminUrl.href, application_name: 'ocs-local-policy-worker-role-setup' });
  try {
    await client.connect();
    await provisionLocalPolicyWorkerRole({ adminClient: client, password, agencyId });
    process.stdout.write('Local policy worker role configured for the selected local agency; secret remains in the environment only.\n');
  } finally {
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await runLocalOperationSafely('Policy worker role setup', configurePolicyWorkerRole);
}
