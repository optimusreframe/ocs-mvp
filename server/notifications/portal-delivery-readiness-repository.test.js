import assert from 'node:assert/strict';
import test from 'node:test';
import { createPortalDeliveryReadinessRepository, PortalDeliveryReadinessRepositoryError } from './portal-delivery-readiness-repository.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const databaseResourceId = 'db:synthetic-agency';

test('API readiness repository uses only app role and receives a minimized boolean projection', async () => {
  const calls = [];
  const observedAt = new Date();
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.startsWith('SELECT * FROM public.app_portal_delivery_channel_readiness')) {
        return { rows: [{ channel_ready: true, observed_at: observedAt }] };
      }
      return { rows: [] };
    },
    release() { calls.push({ sql: 'RELEASE' }); },
  };
  const repository = createPortalDeliveryReadinessRepository({ pool: { connect: async () => client } });
  const result = await repository.resolveChannelReadiness({ agencyId, provider: 'gmail', databaseResourceId });
  assert.deepEqual(result, { agencyId, provider: 'gmail', ready: true, observedAt: observedAt.toISOString() });
  assert.deepEqual(calls.slice(0, 3), [
    { sql: 'BEGIN READ ONLY', values: undefined },
    { sql: 'SET LOCAL ROLE ocs_app', values: undefined },
    { sql: "SELECT set_config('ocs.agency_id',$1,true)", values: [agencyId] },
  ]);
  assert.deepEqual(calls[3], {
    sql: 'SELECT * FROM public.app_portal_delivery_channel_readiness($1,$2,$3)',
    values: [agencyId, 'gmail', databaseResourceId],
  });
  assert.equal(calls.some(({ sql }) => /SET LOCAL ROLE ocs_portal_delivery_worker|secret_references|provider_credentials/i.test(sql)), false);
  assert.deepEqual(calls.slice(-2).map(({ sql }) => sql), ['COMMIT', 'RELEASE']);
});

test('API readiness repository refuses malformed requests before opening a connection', async () => {
  let connects = 0;
  const repository = createPortalDeliveryReadinessRepository({ pool: { async connect() { connects += 1; throw new Error('unexpected'); } } });
  for (const input of [
    { agencyId: 'invalid', provider: 'gmail', databaseResourceId },
    { agencyId, provider: 'smtp', databaseResourceId },
    { agencyId, provider: 'gmail', databaseResourceId: 'db:../wrong' },
  ]) await assert.rejects(repository.resolveChannelReadiness(input), TypeError);
  assert.equal(connects, 0);
});

test('API readiness repository sanitizes query failure and rolls back the read-only transaction', async () => {
  const calls = [];
  const client = {
    async query(sql) {
      calls.push(sql);
      if (sql.startsWith('SELECT * FROM public.app_portal_delivery_channel_readiness')) throw new Error('private SQL detail');
      return { rows: [] };
    },
    release(discard = false) { calls.push(discard ? 'DESTROY' : 'RELEASE'); },
  };
  const repository = createPortalDeliveryReadinessRepository({ pool: { connect: async () => client } });
  await assert.rejects(repository.resolveChannelReadiness({ agencyId, provider: 'vonage', databaseResourceId }), (error) => {
    assert.ok(error instanceof PortalDeliveryReadinessRepositoryError);
    assert.equal(error.code, 'PORTAL_DELIVERY_READINESS_UNAVAILABLE');
    assert.doesNotMatch(error.message, /private SQL detail/);
    return true;
  });
  assert.deepEqual(calls.slice(-2), ['ROLLBACK', 'RELEASE']);
});
