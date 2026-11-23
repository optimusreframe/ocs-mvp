import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LOCAL_CLAIM_EXPORT_WORKER_ACTOR_ID,
  provisionLocalClaimExportWorkerRole,
  revokeDirectLocalClaimExportWorkerLoginPrivileges,
} from './claim-export-worker-role.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const password = 'synthetic-local-export-worker-password';

function fakeAdmin({ login = null, mapping = null, elevatedCapability = false, ownsObjects = false, memberships = [] } = {}) {
  const writes = [];
  const client = {
    writes,
    async query(sql, parameters = []) {
      if (sql.includes("WHERE rolname='ocs_claim_export_worker'")) return { rows: [{
        rolcanlogin: false, rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolbypassrls: elevatedCapability,
      }] };
      if (sql.includes('AS owns_objects')) return { rows: [{ owns_objects: ownsObjects }] };
      if (sql.includes('WHERE rolname=$1')) return { rows: login ? [login] : [] };
      if (sql.includes('FROM pg_auth_members')) return { rows: memberships.map((rolname) => ({ rolname })) };
      if (sql.includes('quote_literal')) return { rows: [{ value: "'synthetic-quoted-secret'" }] };
      if (sql.includes('FROM claim_export_worker_identities')) return { rows: mapping ? [mapping] : [] };
      writes.push({ sql, parameters });
      return { rows: [] };
    },
  };
  return client;
}

test('claim export worker provisioning creates a bounded local login and tenant actor mapping', async () => {
  const adminClient = fakeAdmin();
  const result = await provisionLocalClaimExportWorkerRole({ adminClient, password, agencyId });

  assert.deepEqual(result, { role: 'ocs_claim_export_worker_local', agencyId, workerActorId: LOCAL_CLAIM_EXPORT_WORKER_ACTOR_ID });
  assert.ok(adminClient.writes.some(({ sql }) => sql.startsWith('CREATE ROLE ocs_claim_export_worker_local LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT')));
  assert.ok(adminClient.writes.some(({ sql }) => sql === 'GRANT ocs_claim_export_worker TO ocs_claim_export_worker_local'));
  assert.ok(adminClient.writes.some(({ sql, parameters }) => sql.includes('INSERT INTO claim_export_worker_identities')
    && parameters[0] === agencyId && parameters[1] === 'ocs_claim_export_worker_local' && parameters[2] === LOCAL_CLAIM_EXPORT_WORKER_ACTOR_ID));
  assert.ok(adminClient.writes.every(({ sql }) => !sql.includes(password)), 'the generated password is never included in SQL text');
});

test('reused export worker logins lose direct public-schema privileges before reuse', async () => {
  const adminClient = fakeAdmin({ login: { rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolbypassrls: false } });
  await provisionLocalClaimExportWorkerRole({ adminClient, password, agencyId });

  assert.deepEqual(adminClient.writes.filter(({ sql }) => sql.startsWith('REVOKE ALL PRIVILEGES')).map(({ sql }) => sql), [
    'REVOKE ALL PRIVILEGES ON SCHEMA public FROM ocs_claim_export_worker_local',
    'REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ocs_claim_export_worker_local',
    'REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM ocs_claim_export_worker_local',
    'REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public FROM ocs_claim_export_worker_local',
  ]);
});

test('export worker provisioning rejects elevated, owning, unexpectedly inherited, and remapped roles', async () => {
  await assert.rejects(provisionLocalClaimExportWorkerRole({ adminClient: fakeAdmin({ elevatedCapability: true }), password, agencyId }), /capability role is missing or unsafe/);
  await assert.rejects(provisionLocalClaimExportWorkerRole({ adminClient: fakeAdmin({ login: { rolsuper: true, rolcreatedb: false, rolcreaterole: false, rolbypassrls: false } }), password, agencyId }), /elevated privileges/);

  const ownsObjects = fakeAdmin({ login: { rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolbypassrls: false }, ownsObjects: true });
  await assert.rejects(provisionLocalClaimExportWorkerRole({ adminClient: ownsObjects, password, agencyId }), /owns database objects/);
  assert.equal(ownsObjects.writes.some(({ sql }) => sql.startsWith('ALTER ROLE')), false);

  const extraMembership = fakeAdmin({ login: { rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolbypassrls: false }, memberships: ['ocs_claim_export_worker', 'ocs_admin'] });
  await assert.rejects(provisionLocalClaimExportWorkerRole({ adminClient: extraMembership, password, agencyId }), /unexpected role memberships/);

  const conflictingMapping = fakeAdmin({ mapping: { worker_actor_id: '22222222-2222-4222-8222-222222222222' } });
  await assert.rejects(provisionLocalClaimExportWorkerRole({ adminClient: conflictingMapping, password, agencyId }), /different export worker actor/);
  assert.equal(conflictingMapping.writes.some(({ sql }) => sql.startsWith('CREATE ROLE')), false);
});

test('direct privilege cleanup accepts only the fixed export worker login and test names', async () => {
  const adminClient = fakeAdmin();
  await revokeDirectLocalClaimExportWorkerLoginPrivileges({ adminClient, role: 'ocs_export_test_123_abcd' });
  assert.equal(adminClient.writes.filter(({ sql }) => sql.startsWith('REVOKE ALL PRIVILEGES')).length, 4);
  await assert.rejects(revokeDirectLocalClaimExportWorkerLoginPrivileges({ adminClient, role: 'ocs_admin' }), /local worker login/);
  await assert.rejects(revokeDirectLocalClaimExportWorkerLoginPrivileges({ adminClient, role: 'ocs_export_test_x; DROP ROLE ocs_admin' }), /local worker login/);
});

test('export worker provisioning validates secret and tenant identifiers before opening a transaction', async () => {
  const adminClient = fakeAdmin();
  await assert.rejects(provisionLocalClaimExportWorkerRole({ adminClient, password: 'short', agencyId }), /at least 32/);
  await assert.rejects(provisionLocalClaimExportWorkerRole({ adminClient, password, agencyId: 'not-a-uuid' }), /local agency UUID/);
  assert.deepEqual(adminClient.writes, []);
});
