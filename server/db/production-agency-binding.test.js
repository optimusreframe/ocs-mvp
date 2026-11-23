import assert from 'node:assert/strict';
import test from 'node:test';
import { assertProductionAgencyBinding } from './production-agency-binding.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const databaseResourceId = 'db:synthetic-agency';

function databaseFor({ rows = [{ id: agencyId, status: 'active', database_resource_id: databaseResourceId }], failAt } = {}) {
  const statements = [];
  let released = false;
  let index = 0;
  return {
    statements,
    get released() { return released; },
    async connect() {
      return {
        async query(sql, values) {
          statements.push({ sql, values });
          index += 1;
          if (index === failAt) throw new Error('synthetic sensitive database failure');
          if (sql.includes('FROM agencies a JOIN ocs_runtime_identity')) return { rows };
          return { rows: [] };
        },
        release() { released = true; },
      };
    },
  };
}

test('production tenant binding uses a read-only least-privilege transaction with agency RLS context', async () => {
  const database = databaseFor();
  assert.deepEqual(await assertProductionAgencyBinding({ database, agencyId, databaseResourceId }), { agencyId, databaseResourceId, status: 'active' });
  assert.deepEqual(database.statements.slice(0, 3).map(({ sql }) => sql), [
    'BEGIN READ ONLY',
    'SET LOCAL ROLE ocs_app',
    "SELECT set_config('ocs.agency_id',$1,true)",
  ]);
  assert.deepEqual(database.statements[2].values, [agencyId]);
  assert.match(database.statements[3].sql, /FROM agencies a JOIN ocs_runtime_identity/);
  assert.deepEqual(database.statements[3].values, [agencyId, databaseResourceId]);
  assert.equal(database.statements[4].sql, 'COMMIT');
  assert.equal(database.released, true);
});

test('production tenant binding rejects absent, inactive, wrong-agency, or wrong-database markers', async () => {
  for (const rows of [[],
    [{ id: agencyId, status: 'suspended', database_resource_id: databaseResourceId }],
    [{ id: '22222222-2222-4222-8222-222222222222', status: 'active', database_resource_id: databaseResourceId }],
    [{ id: agencyId, status: 'active', database_resource_id: 'db:other-agency' }]]) {
    const database = databaseFor({ rows });
    await assert.rejects(assertProductionAgencyBinding({ database, agencyId, databaseResourceId }), /agency binding could not be verified/);
    assert.equal(database.released, true);
  }
  await assert.rejects(assertProductionAgencyBinding({ database: databaseFor(), agencyId: 'not-a-uuid', databaseResourceId }), /agency binding could not be verified/);
  await assert.rejects(assertProductionAgencyBinding({ database: databaseFor(), agencyId, databaseResourceId: 'invalid..binding' }), /agency binding could not be verified/);
});

test('production tenant binding rolls back failed reads without reflecting database details', async () => {
  const database = databaseFor({ failAt: 4 });
  await assert.rejects(assertProductionAgencyBinding({ database, agencyId, databaseResourceId }), error => {
    assert.match(error.message, /agency binding could not be verified/);
    assert.doesNotMatch(error.message, /sensitive database failure/);
    return true;
  });
  assert.equal(database.statements.at(-1).sql, 'ROLLBACK');
  assert.equal(database.released, true);
});

test('scanner database identity uses its restricted role and the boolean-only verifier', async () => {
  const statements = [];
  const database = {
    async connect() {
      return {
        async query(sql, values) {
          statements.push({ sql, values });
          if (sql.includes('app_scanner_runtime_identity_matches')) return { rows: [{ matches: true }] };
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  assert.deepEqual(await assertProductionAgencyBinding({ database, agencyId, databaseResourceId, databaseRole: 'ocs_scanner' }), {
    agencyId, databaseResourceId, status: 'active',
  });
  assert.deepEqual(statements.slice(0, 3).map(({ sql }) => sql), [
    'BEGIN READ ONLY',
    'SET LOCAL ROLE ocs_scanner',
    "SELECT set_config('ocs.agency_id',$1,true)",
  ]);
  assert.deepEqual(statements[3], {
    sql: 'SELECT app_scanner_runtime_identity_matches($1,$2) AS matches',
    values: [agencyId, databaseResourceId],
  });
  await assert.rejects(assertProductionAgencyBinding({ database, agencyId, databaseResourceId, databaseRole: 'ocs_admin' }), /agency binding could not be verified/);
});

test('policy extraction database identity uses its tenant-worker role and the boolean-only verifier', async () => {
  const statements = [];
  const database = {
    async connect() {
      return {
        async query(sql, values) {
          statements.push({ sql, values });
          if (sql.includes('app_policy_worker_runtime_database_matches')) return { rows: [{ matches: true }] };
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  assert.deepEqual(await assertProductionAgencyBinding({ database, agencyId, databaseResourceId, databaseRole: 'ocs_policy_worker' }), {
    agencyId, databaseResourceId, status: 'active',
  });
  assert.deepEqual(statements.slice(0, 3).map(({ sql }) => sql), [
    'BEGIN READ ONLY',
    'SET LOCAL ROLE ocs_policy_worker',
    "SELECT set_config('ocs.agency_id',$1,true)",
  ]);
  assert.deepEqual(statements[3], {
    sql: 'SELECT app_policy_worker_runtime_database_matches($1,$2) AS matches',
    values: [agencyId, databaseResourceId],
  });
});

test('portal delivery database identity is checked only through its dedicated worker role and signed resource marker', async () => {
  const statements = [];
  const database = {
    async connect() {
      return {
        async query(sql, values) {
          statements.push({ sql, values });
          if (sql.includes('app_portal_delivery_worker_runtime_database_matches')) return { rows: [{ matches: true }] };
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  assert.deepEqual(await assertProductionAgencyBinding({ database, agencyId, databaseResourceId, databaseRole: 'ocs_portal_delivery_worker' }), {
    agencyId, databaseResourceId, status: 'active',
  });
  assert.deepEqual(statements.slice(0, 3).map(({ sql }) => sql), [
    'BEGIN READ ONLY',
    'SET LOCAL ROLE ocs_portal_delivery_worker',
    "SELECT set_config('ocs.agency_id',$1,true)",
  ]);
  assert.deepEqual(statements[3], {
    sql: 'SELECT app_portal_delivery_worker_runtime_database_matches($1,$2) AS matches',
    values: [agencyId, databaseResourceId],
  });
  assert.equal(statements.some(({ sql }) => /INSERT|UPDATE|DELETE|portal_provider_credentials/i.test(sql)), false);
});

test('provider sync database identity uses only its restricted worker role and boolean marker verifier', async () => {
  const statements = [];
  const database = {
    async connect() {
      return {
        async query(sql, values) {
          statements.push({ sql, values });
          if (sql.includes('app_provider_sync_worker_runtime_database_matches')) return { rows: [{ matches: true }] };
          return { rows: [] };
        },
        release() {},
      };
    },
  };
  assert.deepEqual(await assertProductionAgencyBinding({ database, agencyId, databaseResourceId, databaseRole: 'ocs_provider_sync_worker' }), {
    agencyId, databaseResourceId, status: 'active',
  });
  assert.deepEqual(statements.slice(0, 3).map(({ sql }) => sql), [
    'BEGIN READ ONLY',
    'SET LOCAL ROLE ocs_provider_sync_worker',
    "SELECT set_config('ocs.agency_id',$1,true)",
  ]);
  assert.deepEqual(statements[3], {
    sql: 'SELECT app_provider_sync_worker_runtime_database_matches($1,$2) AS matches',
    values: [agencyId, databaseResourceId],
  });
  await assert.rejects(assertProductionAgencyBinding({ database, agencyId, databaseResourceId, databaseRole: 'ocs_admin' }), /agency binding could not be verified/);
});
