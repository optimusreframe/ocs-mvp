import { performance } from 'node:perf_hooks';

const VERIFIED_LOGINS = new WeakSet();
const VERIFICATION_TIME = new WeakMap();
const MAX_VERIFICATION_AGE_MS = 30_000;
const VERSIONED_APPLICATION_ROLE = /^ocs_app_v[1-9][0-9]{0,7}$/;

function invalid() {
  throw new Error('Production application database login is invalid or not verified.');
}

export function isApplicationDatabaseLoginRole(value) {
  return value === 'ocs_app' || (typeof value === 'string' && VERSIONED_APPLICATION_ROLE.test(value));
}

/** Verify an already-open pool without returning role catalog or credential data. */
export async function verifyProductionApplicationDatabaseLogin({ database, expectedLoginRole } = {}) {
  if (!database || typeof database.query !== 'function' || !isApplicationDatabaseLoginRole(expectedLoginRole)) invalid();
  let row;
  try {
    row = (await database.query(`SELECT session_user AS login_role,current_user AS effective_role,
      current_setting('role',true) AS role_setting,role.rolcanlogin,role.rolsuper,role.rolcreatedb,
      role.rolcreaterole,role.rolbypassrls
      FROM pg_roles AS role WHERE role.rolname=session_user`)).rows[0];
  } catch {
    invalid();
  }

  const directRole = expectedLoginRole === 'ocs_app' && row?.login_role === 'ocs_app';
  const versionedRole = VERSIONED_APPLICATION_ROLE.test(expectedLoginRole)
    && row?.login_role === expectedLoginRole && row?.role_setting === 'ocs_app';
  if ((!directRole && !versionedRole) || row?.effective_role !== 'ocs_app'
    || row?.rolcanlogin !== true || row?.rolsuper !== false || row?.rolcreatedb !== false
    || row?.rolcreaterole !== false || row?.rolbypassrls !== false) invalid();

  const evidence = Object.freeze({ loginRole: expectedLoginRole, effectiveRole: 'ocs_app' });
  VERIFIED_LOGINS.add(evidence);
  VERIFICATION_TIME.set(evidence, performance.now());
  return evidence;
}

export function isVerifiedApplicationDatabaseLogin(evidence, loginRole) {
  return Boolean(evidence && VERIFIED_LOGINS.has(evidence)
    && evidence.loginRole === loginRole && evidence.effectiveRole === 'ocs_app'
    && performance.now() - VERIFICATION_TIME.get(evidence) <= MAX_VERIFICATION_AGE_MS);
}

/** Consume a proof once so deployments must recheck both logins before retry or rollback. */
export function consumeVerifiedApplicationDatabaseLogin(evidence, loginRole) {
  const verified = isVerifiedApplicationDatabaseLogin(evidence, loginRole);
  if (evidence && typeof evidence === 'object') {
    VERIFIED_LOGINS.delete(evidence);
    VERIFICATION_TIME.delete(evidence);
  }
  return verified;
}
