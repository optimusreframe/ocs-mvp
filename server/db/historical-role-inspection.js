const catalog = [
  {
    "role": "ocs_scanner",
    "migration": "018_document_scan_worker.sql",
    "checksum": "cb6e961629a78905ea06d269a0f04ed9afda0157ed9525d37a08766bf29d76e2",
    "login": true,
    "bypassRls": false,
    "runnerRecipe": true
  },
  {
    "role": "ocs_scanner_transition",
    "migration": "082_scanner_sealed_transition.sql",
    "checksum": "5586cc724a5b249595a49b14ffb8724638aa1a6a500cc36e8316e51283d73841",
    "login": false,
    "bypassRls": true,
    "runnerRecipe": true
  },
  {
    "role": "ocs_policy_job_transition",
    "migration": "091_policy_extraction_job_cancel.sql",
    "checksum": "372bf284d83a138570034e0b74feeacdf3bafc0b7a927de55623fcbf8bea58ef",
    "login": false,
    "bypassRls": true,
    "runnerRecipe": true
  },
  {
    "role": "ocs_policy_worker",
    "migration": "093_policy_extraction_worker_lease.sql",
    "checksum": "06a647c098717943156b2c7249812c9b6bc2bf42a9a96c472c42037687bd688e",
    "login": false,
    "bypassRls": false,
    "runnerRecipe": true
  },
  {
    "role": "ocs_claim_export_transition",
    "migration": "156_claim_export_job_api_transitions.sql",
    "checksum": "737c2a0163b5d351de6cae912bfd0a87a30202ae75e9b6a67489b715e9be5bce",
    "login": false,
    "bypassRls": false,
    "runnerRecipe": true
  },
  {
    "role": "ocs_claim_export_worker",
    "migration": "157_claim_export_worker_lease.sql",
    "checksum": "e5084a3b6f7e7315e38b112de3ba21f8b1a6ddb72371ede078a4e480bade0b65",
    "login": false,
    "bypassRls": false,
    "runnerRecipe": true
  },
  {
    "role": "ocs_client_contact_transition",
    "migration": "199_local_contact_verification_challenges.sql",
    "checksum": "a75be05a0b6fafd2924ffdde40fed3071f77965fadfd768a6a58be7cca59a613",
    "login": false,
    "bypassRls": false,
    "runnerRecipe": true
  },
  {
    "role": "ocs_ai_usage_transition",
    "migration": "243_agency_ai_usage_ledger.sql",
    "checksum": "a4127fef02c639f30364e6ae1708ea7d92ad48ff6a6ed66291b5e4145e7b9f0d",
    "login": false,
    "bypassRls": true,
    "runnerRecipe": true
  },
  {
    "role": "ocs_backup_retention_guard",
    "migration": "249_guard_backup_expiry_with_tenant_holds.sql",
    "checksum": "9514d086a1ec3c95f32eeb981a40e1559c4955d1e8cc4881ac0d7257097fe0ac",
    "login": false,
    "bypassRls": false,
    "runnerRecipe": true
  },
  {
    "role": "ocs_backup_retention_check",
    "migration": "249_guard_backup_expiry_with_tenant_holds.sql",
    "checksum": "9514d086a1ec3c95f32eeb981a40e1559c4955d1e8cc4881ac0d7257097fe0ac",
    "login": false,
    "bypassRls": true,
    "runnerRecipe": true
  },
  {
    "role": "ocs_document_blob_retention_worker",
    "migration": "253_document_blob_retention_worker_lease.sql",
    "checksum": "4958a10f7cfa8213219c624a06149477ad51a3a0edb4cce23d8e37f31b9db906",
    "login": false,
    "bypassRls": false,
    "runnerRecipe": true
  },
  {
    "role": "ocs_portal_delivery_worker",
    "migration": "259_portal_delivery_worker_lease.sql",
    "checksum": "5df3dd6a226a340342c7c65446b8731e6583b54a416d71df6579f43502fe4405",
    "login": false,
    "bypassRls": false,
    "runnerRecipe": true
  },
  {
    "role": "ocs_portal_delivery_transition",
    "migration": "259_portal_delivery_worker_lease.sql",
    "checksum": "5df3dd6a226a340342c7c65446b8731e6583b54a416d71df6579f43502fe4405",
    "login": false,
    "bypassRls": false,
    "runnerRecipe": true
  },
  {
    "role": "ocs_automation_scheduled_worker",
    "migration": "279_automation_schedule_worker.sql",
    "checksum": "bc2a61e186edd28d8a8e6caac1723ed5d1cb90911e18b5f7676c477947425911",
    "login": false,
    "bypassRls": false,
    "runnerRecipe": true
  },
  {
    "role": "ocs_automation_scheduled_transition",
    "migration": "279_automation_schedule_worker.sql",
    "checksum": "bc2a61e186edd28d8a8e6caac1723ed5d1cb90911e18b5f7676c477947425911",
    "login": false,
    "bypassRls": false,
    "runnerRecipe": true
  },
  {
    "role": "ocs_runtime_identity_verifier",
    "migration": "322_scanner_dedicated_database_identity_check.sql",
    "checksum": "7d63467a3e6fedadc8332af04e54e7a74321b4e7b6095b4e9a410c2b23a99389",
    "login": false,
    "bypassRls": true,
    "runnerRecipe": true
  },
  {
    "role": "ocs_provider_sync_worker",
    "migration": "338_encrypted_provider_import_checkpoints.sql",
    "checksum": "9fc743b9d90b17c82eb8f81a178ce473aab4758fc3f02502a7fa62bd1e5ed78c",
    "login": false,
    "bypassRls": false,
    "runnerRecipe": true
  },
  {
    "role": "ocs_template_binding_transition",
    "migration": "405_template_source_bindings.sql",
    "checksum": "aa65e23f6d7ac0aceeaf3794bad382650667ad427cd1daa623b866d30757d30c",
    "login": false,
    "bypassRls": true,
    "runnerRecipe": true
  },
  {
    "role": "ocs_template_source_intent_transition",
    "migration": "409_template_source_creation_fences.sql",
    "checksum": "393805ae93dc0a00cb512194012450340f5f91f4e4440a491f6ab3812c8df81e",
    "login": false,
    "bypassRls": true,
    "runnerRecipe": true
  },
  {
    "role": "ocs_agency_logo_intent_transition",
    "migration": "463_agency_logo_private_intake.sql",
    "checksum": "cc603032faaa72afbfdf0a09425825dfb5f1aa3a29b7ba7c79eacddf7562735a",
    "login": false,
    "bypassRls": false,
    "runnerRecipe": true
  },
  {
    "role": "ocs_agency_logo_public_reader",
    "migration": "466_public_agency_logo_projection.sql",
    "checksum": "e7092e9070856abaab96de3219148dfc88a054870ad0c88ecc24901d824aff64",
    "login": false,
    "bypassRls": false,
    "runnerRecipe": true
  }
];
export const HISTORICAL_MIGRATION_ROLE_CATALOG = Object.freeze(catalog.map(item => Object.freeze(item)));

const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const roles = catalog.map(item => item.role);
const migrations = [...new Set(catalog.map(item => item.migration))];
const markers = Object.fromEntries(catalog.filter(item => item.runnerRecipe).map(item => [item.role, `ocs:historical-global-role:v1:${item.role}:${item.checksum}`]));
const unavailable = () => freeze({ status: 'unavailable', readOnly: true, metadataOnly: true, reason: 'catalog_unavailable', roles: [], authorityGranted: false, productionEvidence: false });

/** Inspect only metadata through an explicitly injected administrative pool.
 * Requires a dedicated idle connection; never loads a DSN or chooses a server.
 * Counts are review evidence, not an attestation of effective privileges.
 */
export async function inspectHistoricalMigrationRoles({ pool } = {}) {
  if (!pool || typeof pool.connect !== 'function') throw new TypeError('Historical role inspection requires an explicit pool.');
  let client;
  let transaction = false;
  let discard = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    transaction = true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    const ledger = (await client.query(`SELECT to_regclass('public.schema_migrations') IS NOT NULL AS present,
      EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='schema_migrations' AND column_name='checksum') AS checksums`)).rows[0];
    const applied = ledger?.present ? (await client.query(ledger.checksums
      ? 'SELECT name,checksum FROM public.schema_migrations WHERE name=ANY($1::text[])'
      : 'SELECT name,NULL::text AS checksum FROM public.schema_migrations WHERE name=ANY($1::text[])', [migrations])).rows : [];
    const rows = (await client.query(`SELECT r.rolname AS name,
      r.rolcanlogin AS login,r.rolsuper AS superuser,r.rolinherit AS inherit,
      r.rolcreatedb AS "createDatabase",r.rolcreaterole AS "createRole",r.rolreplication AS replication,
      r.rolbypassrls AS "bypassRls",r.rolconnlimit AS "connectionLimit",
      r.rolpassword IS NOT NULL AS "passwordConfigured",r.rolvaliduntil IS NOT NULL AS "expiryConfigured",
      CASE WHEN pg_catalog.shobj_description(r.oid,'pg_authid') IS NULL THEN 'absent'
        WHEN pg_catalog.shobj_description(r.oid,'pg_authid')=($2::jsonb->>r.rolname) THEN 'matches_runner_recipe'
        ELSE 'present_unverified' END AS "markerState",
      (SELECT count(*)::integer FROM pg_catalog.pg_auth_members m WHERE m.roleid=r.oid) AS incoming,
      (SELECT count(*)::integer FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid) AS outgoing,
      (SELECT count(*)::integer FROM pg_catalog.pg_db_role_setting s WHERE s.setrole=r.oid) AS settings,
      (SELECT count(*)::integer FROM pg_catalog.pg_shseclabel s WHERE s.objoid=r.oid AND s.classoid='pg_catalog.pg_authid'::regclass) AS labels,
      (SELECT count(DISTINCT d.dbid)::integer FROM pg_catalog.pg_shdepend d
        WHERE d.refclassid='pg_catalog.pg_authid'::regclass AND d.refobjid=r.oid AND d.dbid<>0
        AND d.dbid<>(SELECT oid FROM pg_catalog.pg_database WHERE datname=current_database())) AS "otherDatabaseDependencies",
      (SELECT count(*)::integer FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relowner=r.oid) AS "ownedRelations",
      (SELECT count(*)::integer FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='public' AND p.proowner=r.oid) AS "ownedFunctions",
      (SELECT count(*)::integer FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace,
        LATERAL pg_catalog.aclexplode(c.relacl) a WHERE n.nspname='public' AND a.grantee=r.oid) AS "directRelationGrants",
      (SELECT count(*)::integer FROM pg_catalog.pg_attribute col JOIN pg_catalog.pg_class c ON c.oid=col.attrelid
        JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace,LATERAL pg_catalog.aclexplode(col.attacl) a
        WHERE n.nspname='public' AND a.grantee=r.oid) AS "directColumnGrants",
      (SELECT count(*)::integer FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace,
        LATERAL pg_catalog.aclexplode(p.proacl) a WHERE n.nspname='public' AND a.grantee=r.oid) AS "directFunctionGrants"
      FROM pg_catalog.pg_authid r WHERE r.rolname=ANY($1::text[])`, [roles, JSON.stringify(markers)])).rows;
    const byRole = new Map(rows.map(row => [row.name, row]));
    const byMigration = new Map(applied.map(row => [row.name, row.checksum]));
    const result = catalog.map(item => {
      const row = byRole.get(item.role);
      const checksum = byMigration.get(item.migration);
      const migrationState = !byMigration.has(item.migration) ? 'pending'
        : typeof checksum !== 'string' || !/^[a-f0-9]{64}$/.test(checksum) ? 'unverified'
          : checksum === item.checksum ? 'matches_pinned_source' : 'drift';
      const attributes = row ? Object.fromEntries(['login','superuser','inherit','createDatabase','createRole','replication','bypassRls','connectionLimit','passwordConfigured','expiryConfigured'].map(key => [key,row[key]])) : null;
      const attributeReview = attributes ? Object.entries({ login: item.login, superuser: false, inherit: false, createDatabase: false, createRole: false, replication: false, bypassRls: item.bypassRls, connectionLimit: -1, expiryConfigured: false,
        ...(item.login ? {} : { passwordConfigured: false }) }).filter(([key, expected]) => attributes[key] !== expected).map(([key]) => key) : [];
      return { role: item.role, migration: item.migration, migrationState, present: Boolean(row), attributes, attributeReview,
        markerState: row?.markerState ?? 'absent',
        memberships: row ? { incoming: row.incoming, outgoing: row.outgoing } : null,
        settings: row?.settings ?? null, securityLabels: row?.labels ?? null,
        otherDatabaseDependencies: row?.otherDatabaseDependencies ?? null,
        currentPublicSchema: row ? Object.fromEntries(['ownedRelations','ownedFunctions','directRelationGrants','directColumnGrants','directFunctionGrants'].map(key => [key,row[key]])) : null };
    });
    await client.query('COMMIT');
    transaction = false;
    return freeze({ status: 'review_required', readOnly: true, metadataOnly: true, roles: result, authorityGranted: false, productionEvidence: false });
  } catch {
    discard = true;
    if (transaction) await client.query('ROLLBACK').catch(() => {});
    return unavailable();
  } finally {
    try { client?.release(discard); } catch {}
  }
}
