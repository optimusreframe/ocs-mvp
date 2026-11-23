const WORKER_LOGIN = 'ocs_claim_export_worker_local';
const WORKER_ACTOR_ID = '00000000-0000-4000-8000-000000000058';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const LOCAL_CLAIM_EXPORT_WORKER_ACTOR_ID = WORKER_ACTOR_ID;

function isLocalWorkerLogin(role) {
  return role === WORKER_LOGIN || /^ocs_export_test_[a-z0-9_]+$/i.test(role || '');
}

export async function revokeDirectLocalClaimExportWorkerLoginPrivileges({ adminClient, role = WORKER_LOGIN } = {}) {
  if (!adminClient || typeof adminClient.query !== 'function' || !isLocalWorkerLogin(role)) {
    throw new TypeError('Local claims export worker privilege cleanup requires an admin client and a local worker login.');
  }
  await adminClient.query(`REVOKE ALL PRIVILEGES ON SCHEMA public FROM ${role}`);
  await adminClient.query(`REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ${role}`);
  await adminClient.query(`REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM ${role}`);
  await adminClient.query(`REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public FROM ${role}`);
}

export async function provisionLocalClaimExportWorkerRole({ adminClient, password, agencyId } = {}) {
  if (!adminClient || typeof adminClient.query !== 'function') throw new TypeError('Local worker provisioning requires an admin database client.');
  if (typeof password !== 'string' || password.length < 32 || /[\u0000\r\n]/.test(password)) throw new TypeError('Local worker password must be a generated secret of at least 32 characters.');
  if (!UUID.test(agencyId ?? '')) throw new TypeError('A local agency UUID is required to provision the worker identity.');

  await adminClient.query('BEGIN');
  try {
    const capability = (await adminClient.query("SELECT rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname='ocs_claim_export_worker'")).rows[0];
    if (!capability || capability.rolcanlogin || capability.rolsuper || capability.rolcreatedb || capability.rolcreaterole || capability.rolbypassrls) {
      throw new Error('The ocs_claim_export_worker capability role is missing or unsafe. Apply reviewed local migrations first.');
    }
    const current = (await adminClient.query('SELECT rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname=$1', [WORKER_LOGIN])).rows[0];
    if (current && (current.rolsuper || current.rolcreatedb || current.rolcreaterole || current.rolbypassrls)) throw new Error('The local export worker login has elevated privileges.');
    if (current) {
      const ownership = (await adminClient.query(`SELECT
        EXISTS(SELECT 1 FROM pg_class object JOIN pg_roles owner ON owner.oid=object.relowner WHERE owner.rolname=$1 AND object.relkind IN ('r','p','v','m','S','f'))
        OR EXISTS(SELECT 1 FROM pg_proc object JOIN pg_roles owner ON owner.oid=object.proowner WHERE owner.rolname=$1)
        OR EXISTS(SELECT 1 FROM pg_namespace object JOIN pg_roles owner ON owner.oid=object.nspowner WHERE owner.rolname=$1) AS owns_objects`, [WORKER_LOGIN])).rows[0];
      if (ownership?.owns_objects) throw new Error('The local export worker login owns database objects.');
    }
    const memberships = (await adminClient.query(`SELECT granted.rolname FROM pg_auth_members membership
      JOIN pg_roles granted ON granted.oid=membership.roleid JOIN pg_roles member ON member.oid=membership.member WHERE member.rolname=$1`, [WORKER_LOGIN])).rows.map((row) => row.rolname);
    if (memberships.some((role) => role !== 'ocs_claim_export_worker')) throw new Error('The local export worker login has unexpected role memberships.');
    const mapping = (await adminClient.query('SELECT worker_actor_id FROM claim_export_worker_identities WHERE agency_id=$1 AND db_role=$2', [agencyId, WORKER_LOGIN])).rows[0];
    if (mapping && mapping.worker_actor_id !== WORKER_ACTOR_ID) throw new Error('This agency already has a different export worker actor.');
    const quotedPassword = (await adminClient.query('SELECT quote_literal($1) AS value', [password])).rows[0].value;
    if (!current) await adminClient.query(`CREATE ROLE ${WORKER_LOGIN} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD ${quotedPassword}`);
    else {
      await adminClient.query(`ALTER ROLE ${WORKER_LOGIN} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD ${quotedPassword}`);
      await revokeDirectLocalClaimExportWorkerLoginPrivileges({ adminClient });
    }
    if (!memberships.includes('ocs_claim_export_worker')) await adminClient.query(`GRANT ocs_claim_export_worker TO ${WORKER_LOGIN}`);
    if (mapping) await adminClient.query("UPDATE claim_export_worker_identities SET status='active' WHERE agency_id=$1 AND db_role=$2", [agencyId, WORKER_LOGIN]);
    else await adminClient.query(`INSERT INTO claim_export_worker_identities(agency_id,db_role,worker_actor_id,status)
      VALUES($1,$2,$3,'active')`, [agencyId, WORKER_LOGIN, WORKER_ACTOR_ID]);
    await adminClient.query('COMMIT');
    return Object.freeze({ role: WORKER_LOGIN, agencyId, workerActorId: WORKER_ACTOR_ID });
  } catch (error) {
    await adminClient.query('ROLLBACK').catch(() => {});
    throw error;
  }
}
