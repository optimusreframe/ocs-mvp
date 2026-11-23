import assert from 'node:assert/strict';
import test from 'node:test';
import { isVerifiedApplicationDatabaseLogin, verifyProductionApplicationDatabaseLogin } from '../production-database-login.js';

function poolReturning(row) {
  return { async query(sql) {
    assert.match(sql, /session_user AS login_role/);
    return { rows: [row] };
  } };
}

const roleRow = (loginRole, effectiveRole = 'ocs_app', roleSetting = 'none') => ({
  login_role: loginRole,
  effective_role: effectiveRole,
  role_setting: roleSetting,
  rolcanlogin: true,
  rolsuper: false,
  rolcreatedb: false,
  rolcreaterole: false,
  rolbypassrls: false,
});

test('database login verification returns an opaque proof only for least-privileged effective ocs_app', async () => {
  const direct = await verifyProductionApplicationDatabaseLogin({ database: poolReturning(roleRow('ocs_app')), expectedLoginRole: 'ocs_app' });
  const rotated = await verifyProductionApplicationDatabaseLogin({ database: poolReturning(roleRow('ocs_app_v2', 'ocs_app', 'ocs_app')), expectedLoginRole: 'ocs_app_v2' });
  assert.deepEqual(direct, { loginRole: 'ocs_app', effectiveRole: 'ocs_app' });
  assert.deepEqual(rotated, { loginRole: 'ocs_app_v2', effectiveRole: 'ocs_app' });
  assert.equal(isVerifiedApplicationDatabaseLogin(direct, 'ocs_app'), true);
  assert.equal(isVerifiedApplicationDatabaseLogin(rotated, 'ocs_app_v2'), true);
  assert.equal(isVerifiedApplicationDatabaseLogin({ ...rotated }, 'ocs_app_v2'), false);
});

test('database login verification rejects role drift, elevated logins, and unavailable databases', async () => {
  const rejectedRows = [
    roleRow('ocs_app_v2'),
    roleRow('ocs_app_v2', 'ocs_app', 'ocs_admin'),
    { ...roleRow('ocs_app_v2', 'ocs_app', 'ocs_app'), rolsuper: true },
    { ...roleRow('ocs_app_v2', 'ocs_app', 'ocs_app'), rolcreatedb: true },
    { ...roleRow('ocs_app_v2', 'ocs_app', 'ocs_app'), rolcreaterole: true },
    { ...roleRow('ocs_app_v2', 'ocs_app', 'ocs_app'), rolbypassrls: true },
    { ...roleRow('ocs_app_v2', 'ocs_app', 'ocs_app'), rolcanlogin: false },
  ];
  for (const row of rejectedRows) {
    await assert.rejects(verifyProductionApplicationDatabaseLogin({ database: poolReturning(row), expectedLoginRole: 'ocs_app_v2' }), /not verified/);
  }
  await assert.rejects(verifyProductionApplicationDatabaseLogin({ database: { query: async () => { throw new Error('secret host and password'); } }, expectedLoginRole: 'ocs_app_v2' }), /not verified/);
  await assert.rejects(verifyProductionApplicationDatabaseLogin({ database: poolReturning(roleRow('ocs_admin')), expectedLoginRole: 'ocs_admin' }), /not verified/);
});
