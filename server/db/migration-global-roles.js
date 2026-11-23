import { migrationChecksum } from './migration-checksum.js';

// Compatibility recipes for immutable historical sources, not a general SQL rewriter.
const recipes = new Map([
  ["463_agency_logo_private_intake.sql", ["ocs_agency_logo_intent_transition", "cc603032faaa72afbfdf0a09425825dfb5f1aa3a29b7ba7c79eacddf7562735a", "sealed-owner-no-bypass"]],
  ["466_public_agency_logo_projection.sql", ["ocs_agency_logo_public_reader", "e7092e9070856abaab96de3219148dfc88a054870ad0c88ecc24901d824aff64", "sealed-owner-no-bypass"]],
  ['018_document_scan_worker.sql', ['ocs_scanner', 'cb6e961629a78905ea06d269a0f04ed9afda0157ed9525d37a08766bf29d76e2', 'scanner-login']],
  ["082_scanner_sealed_transition.sql", ["ocs_scanner_transition", "5586cc724a5b249595a49b14ffb8724638aa1a6a500cc36e8316e51283d73841", "sealed-owner"]],
  ["091_policy_extraction_job_cancel.sql", ["ocs_policy_job_transition", "372bf284d83a138570034e0b74feeacdf3bafc0b7a927de55623fcbf8bea58ef", "sealed-owner"]],
  ["156_claim_export_job_api_transitions.sql", ["ocs_claim_export_transition", "737c2a0163b5d351de6cae912bfd0a87a30202ae75e9b6a67489b715e9be5bce", "sealed-owner-no-bypass"]],
  ["199_local_contact_verification_challenges.sql", ["ocs_client_contact_transition", "a75be05a0b6fafd2924ffdde40fed3071f77965fadfd768a6a58be7cca59a613", "sealed-owner-no-bypass"]],
  ["243_agency_ai_usage_ledger.sql", ["ocs_ai_usage_transition", "a4127fef02c639f30364e6ae1708ea7d92ad48ff6a6ed66291b5e4145e7b9f0d", "sealed-owner"]],
  ["322_scanner_dedicated_database_identity_check.sql", ["ocs_runtime_identity_verifier", "7d63467a3e6fedadc8332af04e54e7a74321b4e7b6095b4e9a410c2b23a99389", "sealed-owner"]],
  ["093_policy_extraction_worker_lease.sql", ["ocs_policy_worker", "06a647c098717943156b2c7249812c9b6bc2bf42a9a96c472c42037687bd688e", "worker-capability"]],
  ["157_claim_export_worker_lease.sql", ["ocs_claim_export_worker", "e5084a3b6f7e7315e38b112de3ba21f8b1a6ddb72371ede078a4e480bade0b65", "worker-capability"]],
  ["253_document_blob_retention_worker_lease.sql", ["ocs_document_blob_retention_worker", "4958a10f7cfa8213219c624a06149477ad51a3a0edb4cce23d8e37f31b9db906", "worker-capability"]],
  ["338_encrypted_provider_import_checkpoints.sql", ["ocs_provider_sync_worker", "9fc743b9d90b17c82eb8f81a178ce473aab4758fc3f02502a7fa62bd1e5ed78c", "worker-capability"]],
  ['405_template_source_bindings.sql', ['ocs_template_binding_transition', 'aa65e23f6d7ac0aceeaf3794bad382650667ad427cd1daa623b866d30757d30c']],
  ['409_template_source_creation_fences.sql', ['ocs_template_source_intent_transition', '393805ae93dc0a00cb512194012450340f5f91f4e4440a491f6ab3812c8df81e']],
]);
const historicalRoleBlocks = new Map([
  ["463_agency_logo_private_intake.sql", ["CREATE ROLE ocs_agency_logo_intent_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;"]],
  ["466_public_agency_logo_projection.sql", ["CREATE ROLE ocs_agency_logo_public_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;"]],
  [
    "082_scanner_sealed_transition.sql",
    [
      "DO $$\nBEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_scanner_transition') THEN\n    CREATE ROLE ocs_scanner_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;\n  END IF;\nEND\n$$;\n\nALTER ROLE ocs_scanner_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;",
      "COMMENT ON ROLE ocs_scanner_transition IS 'No-login owner of the exact scanner completion function; has table privileges only for scanner transition and audit.';"
    ]
  ],
  [
    "091_policy_extraction_job_cancel.sql",
    [
      "DO $$\nBEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_policy_job_transition') THEN\n    CREATE ROLE ocs_policy_job_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;\n  END IF;\nEND\n$$;\n\nALTER ROLE ocs_policy_job_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;",
      "COMMENT ON ROLE ocs_policy_job_transition IS\n  'No-login owner for the single queued-job cancellation transition; has only bounded select/update columns.';"
    ]
  ],
  [
    "156_claim_export_job_api_transitions.sql",
    [
      "DO $$\nBEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_claim_export_transition') THEN\n    CREATE ROLE ocs_claim_export_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;\n  END IF;\nEND\n$$;\nALTER ROLE ocs_claim_export_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;"
    ]
  ],
  [
    "199_local_contact_verification_challenges.sql",
    [
      "DO $$\nBEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_client_contact_transition') THEN\n    CREATE ROLE ocs_client_contact_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;\n  END IF;\nEND\n$$;\nALTER ROLE ocs_client_contact_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;"
    ]
  ],
  [
    "243_agency_ai_usage_ledger.sql",
    [
      "DO $$\nBEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_ai_usage_transition') THEN\n    CREATE ROLE ocs_ai_usage_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;\n  END IF;\nEND\n$$;\n\nALTER ROLE ocs_ai_usage_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;",
      "COMMENT ON ROLE ocs_ai_usage_transition IS 'No-login SECURITY DEFINER owner for tenant-checked AI usage ledger transitions.';"
    ]
  ],
  [
    "322_scanner_dedicated_database_identity_check.sql",
    [
      "DO $$\nBEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_runtime_identity_verifier') THEN\n    CREATE ROLE ocs_runtime_identity_verifier NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;\n  END IF;\nEND\n$$;\n\nALTER ROLE ocs_runtime_identity_verifier NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;",
      "COMMENT ON ROLE ocs_runtime_identity_verifier IS 'No-login BYPASSRLS owner of one read-only function that returns only whether a scanner belongs to the signed agency database.';"
    ]
  ]
]);
for (const [name, blocks] of [
  [
    "093_policy_extraction_worker_lease.sql",
    [
      "DO $$\nBEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_policy_worker') THEN\n    CREATE ROLE ocs_policy_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;\n  END IF;\nEND\n$$;\n\nALTER ROLE ocs_policy_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;",
      "COMMENT ON ROLE ocs_policy_worker IS\n  'No-login capability role; external worker login aliases must be explicitly provisioned and receive only the lease function.';"
    ]
  ],
  [
    "157_claim_export_worker_lease.sql",
    [
      "DO $$\nBEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_claim_export_worker') THEN\n    CREATE ROLE ocs_claim_export_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;\n  END IF;\nEND\n$$;\nALTER ROLE ocs_claim_export_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;",
      "COMMENT ON ROLE ocs_claim_export_worker IS 'No-login capability role for tenant-scoped claims export leasing; external local login aliases must be explicitly provisioned.';"
    ]
  ],
  [
    "253_document_blob_retention_worker_lease.sql",
    [
      "DO $$\nBEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_document_blob_retention_worker') THEN\n    CREATE ROLE ocs_document_blob_retention_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;\n  END IF;\nEND\n$$;\nALTER ROLE ocs_document_blob_retention_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;"
    ]
  ],
  [
    "338_encrypted_provider_import_checkpoints.sql",
    [
      "DO $$\nDECLARE existing_role record;\nBEGIN\n  SELECT rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolinherit,rolreplication,rolbypassrls\n  INTO existing_role FROM pg_roles WHERE rolname='ocs_provider_sync_worker';\n  IF NOT FOUND THEN\n    CREATE ROLE ocs_provider_sync_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;\n  ELSIF existing_role.rolcanlogin OR existing_role.rolsuper OR existing_role.rolcreatedb\n    OR existing_role.rolcreaterole OR existing_role.rolinherit OR existing_role.rolreplication\n    OR existing_role.rolbypassrls THEN\n    RAISE EXCEPTION 'Provider sync worker capability role already exists with unsafe attributes.';\n  END IF;\nEND $$;"
    ]
  ]
]) historicalRoleBlocks.set(name, blocks);
const groupedRecipes = new Map([
  [
    "249_guard_backup_expiry_with_tenant_holds.sql",
    {
      "checksum": "9514d086a1ec3c95f32eeb981a40e1559c4955d1e8cc4881ac0d7257097fe0ac",
      "roles": [
        [
          "ocs_backup_retention_guard",
          "sealed-owner-no-bypass"
        ],
        [
          "ocs_backup_retention_check",
          "sealed-owner"
        ]
      ],
      "cuts": [
        "DO $$\nBEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_backup_retention_guard') THEN\n    CREATE ROLE ocs_backup_retention_guard NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;\n  END IF;\n  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_backup_retention_check') THEN\n    CREATE ROLE ocs_backup_retention_check NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;\n  END IF;\nEND\n$$;\n\nALTER ROLE ocs_backup_retention_guard NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;\nALTER ROLE ocs_backup_retention_check NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION BYPASSRLS;"
      ]
    }
  ],
  [
    "259_portal_delivery_worker_lease.sql",
    {
      "checksum": "5df3dd6a226a340342c7c65446b8731e6583b54a416d71df6579f43502fe4405",
      "roles": [
        [
          "ocs_portal_delivery_worker",
          "worker-capability"
        ],
        [
          "ocs_portal_delivery_transition",
          "sealed-owner-no-bypass"
        ]
      ],
      "cuts": [
        "DO $$\nBEGIN\n  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_portal_delivery_worker') THEN\n    CREATE ROLE ocs_portal_delivery_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;\n  END IF;\n  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_portal_delivery_transition') THEN\n    CREATE ROLE ocs_portal_delivery_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;\n  END IF;\nEND\n$$;\nALTER ROLE ocs_portal_delivery_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;\nALTER ROLE ocs_portal_delivery_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;"
      ]
    }
  ],
  [
    "279_automation_schedule_worker.sql",
    {
      "checksum": "bc2a61e186edd28d8a8e6caac1723ed5d1cb90911e18b5f7676c477947425911",
      "roles": [
        [
          "ocs_automation_scheduled_worker",
          "worker-capability"
        ],
        [
          "ocs_automation_scheduled_transition",
          "sealed-owner-no-bypass"
        ]
      ],
      "cuts": [
        "DO $$\nBEGIN\n  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='ocs_automation_scheduled_worker') THEN\n    CREATE ROLE ocs_automation_scheduled_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;\n  END IF;\n  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='ocs_automation_scheduled_transition') THEN\n    CREATE ROLE ocs_automation_scheduled_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;\n  END IF;\nEND $$;\nALTER ROLE ocs_automation_scheduled_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;\nALTER ROLE ocs_automation_scheduled_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;",
        "COMMENT ON ROLE ocs_automation_scheduled_worker IS 'Tenant-bound local worker capability; it can only lease and finish delayed proposal intents through reviewed functions.';",
        "COMMENT ON ROLE ocs_automation_scheduled_transition IS 'NOLOGIN database transition owner for lease-fenced scheduled automation proposal creation.';"
      ]
    }
  ]
]);
const issuedRecipes = new WeakSet();
const scannerRoleSql = `DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_scanner') THEN
    CREATE ROLE ocs_scanner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS
      PASSWORD NULL;
  END IF;
END
$$;

ALTER ROLE ocs_scanner NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS
  PASSWORD NULL;`;
const scannerRoleComment = "COMMENT ON ROLE ocs_scanner IS 'Local development only; restricted document scan worker. Replace with managed workload identity before production.';";

function unavailable(code) {
  return Object.assign(new Error('Historical global migration role could not be verified safely; review the cluster role before retrying. No existing role was adopted or changed.'), { code });
}

function describeRole(role, checksum, profile = 'sealed-owner') {
  const scanner = profile === 'scanner-login';
  const allowWorkerMembers = scanner || profile === 'worker-capability';
  const bypassRls = profile === 'sealed-owner';
  const declaration = scanner
    ? 'CREATE ROLE ocs_scanner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD NULL;'
    : `CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION ${bypassRls ? 'BYPASSRLS' : 'NOBYPASSRLS'};`;
  return Object.freeze({ role, declaration, profile, bypassRls, allowWorkerMembers, marker: `ocs:historical-global-role:v1:${role}:${checksum}` });
}

export function historicalGlobalRoleRecipe(name, source, body) {
  const group = groupedRecipes.get(name);
  if (group) {
    if (migrationChecksum(source) !== group.checksum || group.cuts.some(cut => body.split(cut).length !== 2)) {
      throw unavailable('OCS_MIGRATION_ROLE_SOURCE_DRIFT');
    }
    // Child descriptors cannot be prepared independently: only the complete
    // issued group is accepted by the public preparation entry point.
    const result = Object.freeze({ profile: 'role-group', roles: Object.freeze(group.roles.map(([role, profile]) => describeRole(role, group.checksum, profile))), remainingSql: group.cuts.reduce((sql, cut) => sql.replace(cut, ''), body) });
    issuedRecipes.add(result);
    return result;
  }
  const recipe = recipes.get(name);
  if (!recipe) return null;
  const [role, checksum, profile = 'sealed-owner'] = recipe;
  const description = describeRole(role, checksum, profile);
  const cuts = profile === 'scanner-login' ? [scannerRoleSql, scannerRoleComment] : historicalRoleBlocks.get(name);
  const { declaration } = description;
  if (migrationChecksum(source) !== checksum || (cuts
    ? cuts.some(cut => body.split(cut).length !== 2)
    : !body.startsWith(`\n${declaration}\n`))) {
    throw unavailable('OCS_MIGRATION_ROLE_SOURCE_DRIFT');
  }
  const remainingSql = cuts ? cuts.reduce((sql, cut) => sql.replace(cut, ''), body) : body.slice(declaration.length + 1);
  const result = Object.freeze({ ...description, remainingSql });
  issuedRecipes.add(result);
  return result;
}

/** Runs inside the migration transaction on an administrative, pinned connection. */
export async function prepareHistoricalGlobalRole(client, recipe) {
  if (!issuedRecipes.has(recipe)) throw unavailable('OCS_MIGRATION_ROLE_SOURCE_DRIFT');
  await lockHistoricalRoleCatalogs(client);
  const candidates = recipe.profile === 'role-group' ? recipe.roles : [recipe];
  const missing = [];
  for (const candidate of candidates) {
    if (!await verifyHistoricalGlobalRole(client, candidate)) missing.push(candidate);
  }
  // All existing group identities must pass before even the first missing
  // role is created. The caller owns the single DDL/ledger transaction.
  for (const candidate of missing) {
    await client.query(candidate.declaration);
    await client.query(`COMMENT ON ROLE ${candidate.role} IS '${candidate.marker}'`);
  }
}

async function lockHistoricalRoleCatalogs(client) {
  // These shared catalogs use database OID 0 locks. Database-scoped advisory
  // locks cannot serialize CREATE ROLE/ALTER ROLE across separate databases.
  await client.query("SET LOCAL lock_timeout = '5s'");
  await client.query('LOCK TABLE pg_catalog.pg_authid, pg_catalog.pg_auth_members, pg_catalog.pg_db_role_setting IN SHARE ROW EXCLUSIVE MODE');
}

/** Verification only, before ledger writes. Requires a transaction-free,
 * dedicated administrative connection, like the directory migration runner.
 * The snapshot and specified catalog locks end with this transaction. */
export async function verifyAppliedHistoricalGlobalRoles(client, appliedRecipes) {
  if (!Array.isArray(appliedRecipes) || appliedRecipes.some(recipe => !issuedRecipes.has(recipe))) {
    throw unavailable('OCS_MIGRATION_ROLE_SOURCE_DRIFT');
  }
  if (!appliedRecipes.length) return;
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  try {
    await lockHistoricalRoleCatalogs(client);
    for (const recipe of appliedRecipes) {
      for (const candidate of recipe.profile === 'role-group' ? recipe.roles : [recipe]) {
        if (!await verifyHistoricalGlobalRole(client, candidate)) throw unavailable('OCS_MIGRATION_ROLE_INCOMPATIBLE');
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

async function verifyHistoricalGlobalRole(client, recipe) {
  const row = (await client.query(`SELECT
    r.rolcanlogin=$3 AND NOT r.rolsuper AND NOT r.rolinherit AND NOT r.rolcreatedb
      AND NOT r.rolcreaterole AND NOT r.rolreplication AND r.rolbypassrls=$4
      AND r.rolconnlimit = -1 AND ($3 OR r.rolpassword IS NULL) AND r.rolvaliduntil IS NULL
      AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid)
      AND CASE WHEN $5 THEN
        NOT EXISTS(SELECT 1 FROM pg_catalog.pg_shdepend d WHERE d.refclassid='pg_catalog.pg_authid'::regclass AND d.refobjid=r.oid AND d.deptype='o')
        AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_authid worker ON worker.oid=m.member
          WHERE m.roleid=r.oid AND (m.admin_option OR m.inherit_option OR NOT m.set_option
            OR worker.rolname='ocs_app' OR worker.rolname~'^ocs_app_v[1-9][0-9]{0,7}$'
            OR NOT worker.rolcanlogin OR worker.rolsuper OR worker.rolinherit
            OR worker.rolcreatedb OR worker.rolcreaterole OR worker.rolreplication OR worker.rolbypassrls
            OR worker.rolconnlimit<>-1 OR worker.rolvaliduntil IS NOT NULL
            OR EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members other WHERE other.roleid=worker.oid OR (other.member=worker.oid AND other.roleid<>r.oid))
            OR EXISTS(SELECT 1 FROM pg_catalog.pg_db_role_setting s WHERE s.setrole=worker.oid)
            OR EXISTS(SELECT 1 FROM pg_catalog.pg_shseclabel s WHERE s.objoid=worker.oid AND s.classoid='pg_catalog.pg_authid'::regclass)
            OR EXISTS(SELECT 1 FROM pg_catalog.pg_shdepend d WHERE d.refclassid='pg_catalog.pg_authid'::regclass AND d.refobjid=worker.oid AND d.deptype='o')))
        ELSE NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.roleid=r.oid) END
      AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_db_role_setting s WHERE s.setrole=r.oid)
      AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_shseclabel s WHERE s.objoid=r.oid AND s.classoid='pg_catalog.pg_authid'::regclass)
      AS compatible,
    pg_catalog.shobj_description(r.oid,'pg_authid') = $2 AS attested
    FROM pg_catalog.pg_authid r WHERE r.rolname=$1`, [recipe.role, recipe.marker, recipe.profile === 'scanner-login', recipe.bypassRls, recipe.allowWorkerMembers])).rows[0];
  if (row) {
    if (row.compatible !== true) throw unavailable('OCS_MIGRATION_ROLE_INCOMPATIBLE');
    if (row.attested !== true) throw unavailable('OCS_MIGRATION_ROLE_UNATTESTED');
    return true;
  }
  return false;
}
