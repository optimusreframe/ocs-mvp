import pg from 'pg';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertOcsLocalDatabaseUrl, localAdminDatabaseUrl } from './local-config.js';
import { runLocalOperationSafely } from '../safe-operational-error.js';

async function configureScannerRole() {
  const password = process.env.OCS_SCANNER_DATABASE_PASSWORD;
  const agencyId = process.env.OCS_SCANNER_AGENCY_ID;
  if (typeof password !== 'string' || password.length < 32) {
    throw new Error('Set OCS_SCANNER_DATABASE_PASSWORD to a generated secret of at least 32 characters. It is not saved by this script.');
  }
  if (process.env.OCS_RUNTIME !== 'local-development') {
    throw new Error('Scanner role setup only runs in OCS_RUNTIME=local-development.');
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(agencyId ?? '')) {
    throw new Error('Set OCS_SCANNER_AGENCY_ID to one synthetic agency before configuring the local scanner.');
  }
  const adminUrl = assertOcsLocalDatabaseUrl(localAdminDatabaseUrl(), 'ocs_admin');
  const client = new pg.Client({ connectionString: adminUrl.href, application_name: 'ocs-local-scanner-role-setup' });
  try {
    await client.connect();
    const role = (await client.query("SELECT rolsuper, rolcreatedb, rolcreaterole, rolbypassrls FROM pg_roles WHERE rolname='ocs_scanner'")).rows[0];
    if (!role) throw new Error('Run npm run db:migrate before configuring the scanner role.');
    if (role.rolsuper || role.rolcreatedb || role.rolcreaterole || role.rolbypassrls) throw new Error('ocs_scanner has unexpected elevated privileges; refusing to configure it.');
    const agency = (await client.query("SELECT id FROM agencies WHERE id=$1 AND status='active' AND display_name ILIKE '%demo%'", [agencyId])).rows[0];
    if (!agency) throw new Error('The local scanner can be configured only for an active synthetic demo agency.');
    const escaped = (await client.query('SELECT quote_literal($1) AS value', [password])).rows[0].value;
    await client.query(`ALTER ROLE ocs_scanner LOGIN PASSWORD ${escaped}`);
    await client.query(`INSERT INTO document_scan_worker_identities(agency_id,db_role,worker_actor_id,status)
      VALUES($1,'ocs_scanner','00000000-0000-4000-8000-000000000018','active')
      ON CONFLICT(agency_id,db_role) DO UPDATE SET worker_actor_id=EXCLUDED.worker_actor_id,status='active'`, [agencyId]);
    process.stdout.write('Local scanner role configured. The secret remains in your environment only.\n');
  } finally {
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await runLocalOperationSafely('Scanner role setup', configureScannerRole);
}
