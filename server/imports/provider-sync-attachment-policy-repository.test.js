import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createProviderSyncAttachmentPolicyReader,
  PROVIDER_SYNC_ATTACHMENT_POLICY_ACTOR_ID,
  ProviderSyncAttachmentPolicyRepositoryError,
} from './provider-sync-attachment-policy-repository.js';

const AGENCY_A = '84a2b1d5-68bb-4a63-a2b7-61ffbe987001';
const AGENCY_B = '84a2b1d5-68bb-4a63-a2b7-61ffbe987002';
const RESOURCE = 'db:synthetic-agency-a';
const row = {
  agencyId: AGENCY_A, enabled: true, allowedMediaTypes: ['application/pdf'], allowedExtensions: ['.pdf'],
  categoryExtensions: { policy_documents: ['.pdf'], estimates: ['.pdf'], photos: [], invoices: [], correspondence: ['.pdf'], other: [] },
  maxAttachmentBytes: 2048, version: 9,
};

function makePool({ identity = true, policy = row, failAt = null } = {}) {
  const statements = [];
  let released = false;
  let queries = 0;
  return {
    statements,
    get released() { return released; },
    async connect() {
      return {
        async query(sql, values) {
          statements.push({ sql, values });
          queries += 1;
          if (queries === failAt) throw new Error('private database connection detail');
          if (sql.includes('app_provider_sync_worker_runtime_database_matches')) return { rows: [{ matches: identity }] };
          if (sql.includes('FROM public.agency_email_attachment_policies')) return { rows: policy ? [policy] : [] };
          return { rows: [] };
        },
        release() { released = true; },
      };
    },
  };
}

test('provider attachment policy reader uses the dedicated role, database marker and one agency RLS scope', async () => {
  const pool = makePool();
  const read = createProviderSyncAttachmentPolicyReader({ pool, agencyId: AGENCY_A, databaseResourceId: RESOURCE });
  assert.deepEqual(await read({ agencyId: AGENCY_A }), { agencyId: AGENCY_A, version: 9, attachmentPolicy: {
    enabled: true, allowedMediaTypes: ['application/pdf'], allowedExtensions: ['.pdf'], categoryExtensions: row.categoryExtensions, maxAttachmentBytes: 2048,
  } });
  assert.deepEqual(pool.statements.slice(0, 4).map(item => item.sql), [
    'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',
    'SET LOCAL ROLE ocs_provider_sync_worker',
    "SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)",
    'SELECT public.app_provider_sync_worker_runtime_database_matches($1,$2) AS matches',
  ]);
  assert.match(pool.statements[4].sql, /FROM public\.agency_email_attachment_policies/);
  assert.equal(pool.statements[5].sql, 'COMMIT');
  assert.deepEqual(pool.statements[2].values, [AGENCY_A, PROVIDER_SYNC_ATTACHMENT_POLICY_ACTOR_ID]);
  assert.deepEqual(pool.statements[3].values, [AGENCY_A, RESOURCE]);
  assert.equal(pool.released, true);
});

test('provider attachment policy reader returns no stored row without enabling the provider policy', async () => {
  const pool = makePool({ policy: null });
  const read = createProviderSyncAttachmentPolicyReader({ pool, agencyId: AGENCY_A, databaseResourceId: RESOURCE });
  assert.equal(await read({ agencyId: AGENCY_A }), null);
  assert.equal(pool.released, true);
});

test('provider attachment policy reader rejects agency switches before connecting and invalid runtime identity safely', async () => {
  const pool = makePool({ identity: false });
  const read = createProviderSyncAttachmentPolicyReader({ pool, agencyId: AGENCY_A, databaseResourceId: RESOURCE });
  await assert.rejects(read({ agencyId: AGENCY_B }), ProviderSyncAttachmentPolicyRepositoryError);
  assert.equal(pool.statements.length, 0, 'a caller cannot switch the reader to a different agency');
  await assert.rejects(read({ agencyId: AGENCY_A }), ProviderSyncAttachmentPolicyRepositoryError);
  assert.deepEqual(pool.statements.at(-1).sql, 'ROLLBACK');
  assert.equal(pool.released, true);
});

test('provider attachment policy repository masks database failures and always releases its connection', async () => {
  const pool = makePool({ failAt: 4 });
  const read = createProviderSyncAttachmentPolicyReader({ pool, agencyId: AGENCY_A, databaseResourceId: RESOURCE });
  await assert.rejects(read({ agencyId: AGENCY_A }), error => {
    assert.ok(error instanceof ProviderSyncAttachmentPolicyRepositoryError);
    assert.doesNotMatch(error.message, /private database connection detail/);
    return true;
  });
  assert.equal(pool.statements.at(-1).sql, 'ROLLBACK');
  assert.equal(pool.released, true);
});

test('provider attachment policy reader rejects invalid pool, agency and database resource binding', () => {
  assert.throws(() => createProviderSyncAttachmentPolicyReader(), ProviderSyncAttachmentPolicyRepositoryError);
  assert.throws(() => createProviderSyncAttachmentPolicyReader({ pool: { connect() {} }, agencyId: 'bad', databaseResourceId: RESOURCE }), ProviderSyncAttachmentPolicyRepositoryError);
  assert.throws(() => createProviderSyncAttachmentPolicyReader({ pool: { connect() {} }, agencyId: AGENCY_A, databaseResourceId: 'db:bad..resource' }), ProviderSyncAttachmentPolicyRepositoryError);
});
