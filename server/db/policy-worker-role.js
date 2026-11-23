const WORKER_LOGIN = 'ocs_policy_worker_local';
const WORKER_ACTOR_ID = '00000000-0000-4000-8000-000000000020';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const LOCAL_POLICY_WORKER_ACTOR_ID = WORKER_ACTOR_ID;

const isLocalWorkerLogin = (role) => role === WORKER_LOGIN || /^ocs_policy_test_[a-z0-9_]+$/i.test(role || '');

/** Remove direct ACLs from a worker login; its only intended access is SET ROLE to the capability role. */
export async function revokeDirectLocalPolicyWorkerLoginPrivileges({ adminClient, role = WORKER_LOGIN } = {}) {
  if (!adminClient || typeof adminClient.query !== 'function' || !isLocalWorkerLogin(role)) {
    throw new TypeError('Direct worker privilege cleanup requires an admin client and a local worker login.');
  }
  await adminClient.query(`REVOKE ALL PRIVILEGES ON SCHEMA public FROM ${role}`);
  await adminClient.query(`REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ${role}`);
  await adminClient.query(`REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM ${role}`);
  await adminClient.query(`REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public FROM ${role}`);
}

export async function provisionLocalPolicyWorkerRole({ adminClient, password, agencyId } = {}) {
  if (!adminClient || typeof adminClient.query !== 'function') throw new TypeError('Local worker provisioning requires an admin database client.');
  if (typeof password !== 'string' || password.length < 32 || /[\u0000\r\n]/.test(password)) {
    throw new TypeError('Local worker password must be a generated secret of at least 32 characters.');
  }
  if (!UUID.test(agencyId ?? '')) throw new TypeError('A tenant UUID is required to provision the local worker identity.');

  await adminClient.query('BEGIN');
  try {
  const capability = (await adminClient.query("SELECT rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname='ocs_policy_worker'")).rows[0];
  if (!capability || capability.rolcanlogin || capability.rolsuper || capability.rolcreatedb || capability.rolcreaterole || capability.rolbypassrls) {
    throw new Error('The ocs_policy_worker capability role is missing or has unsafe attributes. Run reviewed local migrations first.');
  }

  const currentRole = (await adminClient.query('SELECT rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname=$1', [WORKER_LOGIN])).rows[0];
  if (currentRole && (currentRole.rolsuper || currentRole.rolcreatedb || currentRole.rolcreaterole || currentRole.rolbypassrls)) {
    throw new Error('The local policy worker login has elevated privileges; refusing to modify it.');
  }
  if (currentRole) {
    const ownership = (await adminClient.query(`SELECT
      EXISTS (SELECT 1 FROM pg_class object JOIN pg_roles owner ON owner.oid=object.relowner WHERE owner.rolname=$1 AND object.relkind IN ('r','p','v','m','S','f'))
      OR EXISTS (SELECT 1 FROM pg_proc object JOIN pg_roles owner ON owner.oid=object.proowner WHERE owner.rolname=$1)
      OR EXISTS (SELECT 1 FROM pg_namespace object JOIN pg_roles owner ON owner.oid=object.nspowner WHERE owner.rolname=$1)
      AS owns_objects`, [WORKER_LOGIN])).rows[0];
    if (ownership?.owns_objects) throw new Error('The local policy worker login owns database objects; refusing to reuse it.');
  }
  const memberships = (await adminClient.query(`SELECT granted.rolname FROM pg_auth_members membership
    JOIN pg_roles granted ON granted.oid=membership.roleid
    JOIN pg_roles member ON member.oid=membership.member
    WHERE member.rolname=$1`, [WORKER_LOGIN])).rows.map((row) => row.rolname);
  if (memberships.some((role) => role !== 'ocs_policy_worker')) throw new Error('The local policy worker login has unexpected role memberships.');

  const mapping = (await adminClient.query('SELECT worker_actor_id FROM policy_extraction_worker_identities WHERE agency_id=$1 AND db_role=$2', [agencyId, WORKER_LOGIN])).rows[0];
  if (mapping && mapping.worker_actor_id !== WORKER_ACTOR_ID) throw new Error('The agency already has a different local policy worker actor.');

  const quotedPassword = (await adminClient.query('SELECT quote_literal($1) AS value', [password])).rows[0].value;
  if (!currentRole) await adminClient.query(`CREATE ROLE ${WORKER_LOGIN} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD ${quotedPassword}`);
  else {
    await adminClient.query(`ALTER ROLE ${WORKER_LOGIN} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD ${quotedPassword}`);
    // Role flags do not clear direct object ACLs. Remove them before this login
    // can be used again; its only intended database access is SET ROLE to the
    // reviewed NOLOGIN capability role inside the worker transaction.
    await revokeDirectLocalPolicyWorkerLoginPrivileges({ adminClient });
  }
  if (!memberships.includes('ocs_policy_worker')) await adminClient.query(`GRANT ocs_policy_worker TO ${WORKER_LOGIN}`);

  if (mapping) {
    await adminClient.query("UPDATE policy_extraction_worker_identities SET status='active' WHERE agency_id=$1 AND db_role=$2", [agencyId, WORKER_LOGIN]);
  } else {
    await adminClient.query(`INSERT INTO policy_extraction_worker_identities(agency_id,db_role,worker_actor_id,status)
      VALUES($1,$2,$3,'active')`, [agencyId, WORKER_LOGIN, WORKER_ACTOR_ID]);
  }
  await adminClient.query('COMMIT');
  return Object.freeze({ role: WORKER_LOGIN, agencyId, workerActorId: WORKER_ACTOR_ID });
  } catch (error) {
    await adminClient.query('ROLLBACK').catch(() => {});
    throw error;
  }
}
