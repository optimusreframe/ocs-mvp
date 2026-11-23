import assert from 'node:assert/strict';
import test from 'node:test';
import { LOCAL_POLICY_WORKER_ACTOR_ID, provisionLocalPolicyWorkerRole, revokeDirectLocalPolicyWorkerLoginPrivileges } from './policy-worker-role.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const password = 'synthetic-local-worker-password-32chars';

function fakeAdmin({ login = null, mapping = null, elevatedCapability = false, ownsObjects = false } = {}) {
  const writes = [];
  const client = {
    writes,
    async query(sql, parameters = []) {
      if (sql.includes("WHERE rolname='ocs_policy_worker'")) return { rows: [{
        rolcanlogin: false, rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolbypassrls: elevatedCapability,
      }] };
      if (sql.includes('AS owns_objects')) return { rows: [{ owns_objects: ownsObjects }] };
      if (sql.includes('WHERE rolname=$1')) return { rows: login ? [login] : [] };
      if (sql.includes('FROM pg_auth_members')) return { rows: [] };
      if (sql.includes('quote_literal')) return { rows: [{ value: "'synthetic-quoted-secret'" }] };
      if (sql.includes('FROM policy_extraction_worker_identities')) return { rows: mapping ? [mapping] : [] };
      writes.push({ sql, parameters });
      return { rows: [] };
    },
  };
  return client;
}

test('local worker provisioning creates a least-privilege login and tenant actor mapping without saving its secret', async () => {
  const adminClient = fakeAdmin();
  const result = await provisionLocalPolicyWorkerRole({ adminClient, password, agencyId });
  assert.deepEqual(result, { role: 'ocs_policy_worker_local', agencyId, workerActorId: LOCAL_POLICY_WORKER_ACTOR_ID });
  assert.ok(adminClient.writes.some(({ sql }) => sql.startsWith('CREATE ROLE ocs_policy_worker_local LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT')));
  assert.ok(adminClient.writes.some(({ sql }) => sql === 'GRANT ocs_policy_worker TO ocs_policy_worker_local'));
  assert.ok(adminClient.writes.some(({ sql, parameters }) => sql.includes('INSERT INTO policy_extraction_worker_identities')
    && parameters[0] === agencyId && parameters[1] === 'ocs_policy_worker_local' && parameters[2] === LOCAL_POLICY_WORKER_ACTOR_ID));
  assert.ok(adminClient.writes.every(({ sql }) => !sql.includes(password)), 'the generated password is never printed or returned');
});

test('reused worker login is stripped of direct public-schema grants before it is used again', async () => {
  const adminClient = fakeAdmin({ login: { rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolbypassrls: false } });
  await provisionLocalPolicyWorkerRole({ adminClient, password, agencyId });
  const revokeStatements = adminClient.writes.filter(({ sql }) => sql.startsWith('REVOKE ALL PRIVILEGES'));
  assert.deepEqual(revokeStatements.map(({ sql }) => sql), [
    'REVOKE ALL PRIVILEGES ON SCHEMA public FROM ocs_policy_worker_local',
    'REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ocs_policy_worker_local',
    'REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM ocs_policy_worker_local',
    'REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public FROM ocs_policy_worker_local',
  ]);
});

test('direct privilege cleanup accepts only the fixed local worker login and isolated test roles', async () => {
  const adminClient = fakeAdmin();
  await revokeDirectLocalPolicyWorkerLoginPrivileges({ adminClient, role: 'ocs_policy_test_123_abcd' });
  assert.equal(adminClient.writes.filter(({ sql }) => sql.startsWith('REVOKE ALL PRIVILEGES')).length, 4);
  await assert.rejects(revokeDirectLocalPolicyWorkerLoginPrivileges({ adminClient, role: 'ocs_admin' }), /local worker login/);
});

test('local worker provisioning rejects elevated capability roles, unsafe existing logins, and actor remapping', async () => {
  await assert.rejects(provisionLocalPolicyWorkerRole({ adminClient: fakeAdmin({ elevatedCapability: true }), password, agencyId }), /capability role is missing or has unsafe attributes/);
  await assert.rejects(provisionLocalPolicyWorkerRole({ adminClient: fakeAdmin({ login: { rolsuper: true, rolcreatedb: false, rolcreaterole: false, rolbypassrls: false } }), password, agencyId }), /elevated privileges/);
  const owned = fakeAdmin({ login: { rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolbypassrls: false }, ownsObjects: true });
  await assert.rejects(provisionLocalPolicyWorkerRole({ adminClient: owned, password, agencyId }), /owns database objects/);
  assert.equal(owned.writes.some(({ sql }) => sql.startsWith('ALTER ROLE ocs_policy_worker_local')), false, 'ownership conflicts fail before modifying the login');
  const conflicting = fakeAdmin({ mapping: { worker_actor_id: '22222222-2222-4222-8222-222222222222' } });
  await assert.rejects(provisionLocalPolicyWorkerRole({ adminClient: conflicting, password, agencyId }), /different local policy worker actor/);
  assert.ok(conflicting.writes.some(({ sql }) => sql === 'ROLLBACK'));
  assert.equal(conflicting.writes.some(({ sql }) => sql.startsWith('CREATE ROLE ocs_policy_worker_local')), false, 'mapping conflicts fail before creating or changing a login');
  await assert.rejects(provisionLocalPolicyWorkerRole({ adminClient: fakeAdmin(), password: 'too-short', agencyId }), /at least 32/);
});
