import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createPortalProviderCredentialReferenceRepository,
  PortalProviderCredentialReferenceRepositoryError,
} from './portal-provider-credential-reference-repository.js';

const agencyId = '11111111-1111-4111-8111-111111111111';

function harness({ row, databaseError, failRollback = false } = {}) {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (failRollback && sql === 'ROLLBACK') throw new Error('synthetic rollback failure');
      if (sql.startsWith('SELECT * FROM public.app_resolve_portal_provider_credential')) {
        if (databaseError) throw databaseError;
        return { rows: row ? [row] : [] };
      }
      return { rows: [] };
    },
    release(destroy = false) { calls.push({ sql: destroy ? 'DESTROY' : 'RELEASE' }); },
  };
  return { calls, pool: { connect: async () => client } };
}

test('worker repository resolves active Gmail metadata through the worker-only tenant function', async () => {
  const { pool, calls } = harness({ row: {
    agency_id: agencyId, provider: 'gmail', status: 'active', credential_version: 'gmail-v1', credential_row_version: 9,
    public_config: { clientId: 'synthetic-client.apps.example.invalid', fromAddress: 'demo@example.invalid' },
    secret_references: {
      clientSecret: { reference: `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-client-secret`, versionId: 'secret-v1' },
      refreshToken: { reference: `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-refresh-token`, versionId: 'refresh-v1' },
    },
  } });
  const repository = createPortalProviderCredentialReferenceRepository({ pool });
  const metadata = await repository.resolveActivePortalProviderCredential({ agencyId, provider: 'gmail' });
  assert.deepEqual(metadata, {
    agencyId, provider: 'gmail', status: 'active', credentialVersion: 'gmail-v1',
    clientId: 'synthetic-client.apps.example.invalid', fromAddress: 'demo@example.invalid',
    secretReferences: {
      clientSecret: { reference: `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-client-secret`, versionId: 'secret-v1' },
      refreshToken: { reference: `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-refresh-token`, versionId: 'refresh-v1' },
    },
  });
  assert.deepEqual(calls[1], { sql: 'SET LOCAL ROLE ocs_portal_delivery_worker', values: undefined });
  assert.deepEqual(calls[2].values, [agencyId, '00000000-0000-4000-8000-000000000021']);
  assert.deepEqual(calls[3].values, [agencyId, 'gmail', 'active']);
  assert.equal(calls.at(-2).sql, 'COMMIT');
  assert.equal(JSON.stringify(calls).includes('synthetic-client-secret'), false);
});

test('awaiting-verification lookup carries its current row-version fence and only pinned references', async () => {
  const { pool, calls } = harness({ row: {
    agency_id: agencyId, provider: 'vonage', status: 'awaiting_verification', credential_version: 'vonage-v3', credential_row_version: 4,
    public_config: { applicationId: '33333333-3333-4333-8333-333333333333', senderId: 'OCS-DEMO' },
    secret_references: { privateKey: { reference: `ocs/tenants/${agencyId}/portal-delivery/vonage/vonage-application-private-key`, versionId: 'key-v5' } },
  } });
  const repository = createPortalProviderCredentialReferenceRepository({ pool });
  const metadata = await repository.resolveAwaitingVerificationPortalProviderCredential({ agencyId, provider: 'vonage' });
  assert.equal(metadata.credentialRowVersion, 4);
  assert.equal(metadata.applicationId, '33333333-3333-4333-8333-333333333333');
  assert.equal(metadata.secretReferences.privateKey.versionId, 'key-v5');
  assert.deepEqual(calls[3].values, [agencyId, 'vonage', 'awaiting_verification']);
});

test('active and awaiting lookups do not return the other lifecycle state or a missing row', async () => {
  const { pool } = harness({ row: null });
  const repository = createPortalProviderCredentialReferenceRepository({ pool });
  await assert.rejects(repository.resolveActivePortalProviderCredential({ agencyId, provider: 'gmail' }), PortalProviderCredentialReferenceRepositoryError);
  await assert.rejects(repository.resolveAwaitingVerificationPortalProviderCredential({ agencyId, provider: 'gmail' }), PortalProviderCredentialReferenceRepositoryError);
});

test('invalid metadata and SQL failures are sanitized and release the worker connection', async () => {
  const { pool, calls } = harness({ row: {
    agency_id: '22222222-2222-4222-8222-222222222222', provider: 'gmail', status: 'active', credential_version: 'gmail-v1', credential_row_version: 3,
    public_config: { clientId: 'wrong-tenant.apps.example.invalid', fromAddress: 'demo@example.invalid' }, secret_references: {},
  } });
  const repository = createPortalProviderCredentialReferenceRepository({ pool });
  await assert.rejects(repository.resolveActivePortalProviderCredential({ agencyId, provider: 'gmail' }), PortalProviderCredentialReferenceRepositoryError);
  assert.equal(calls.at(-1).sql, 'RELEASE');

  const failed = createPortalProviderCredentialReferenceRepository({ pool: harness({ databaseError: Object.assign(new Error('private database detail'), { code: '42501' }) }).pool });
  await assert.rejects(failed.resolveActivePortalProviderCredential({ agencyId, provider: 'gmail' }), (error) => {
    assert.ok(error instanceof PortalProviderCredentialReferenceRepositoryError);
    assert.equal(error.code, 'PORTAL_PROVIDER_CREDENTIAL_LOOKUP_NOT_AUTHORIZED');
    assert.equal(error.message.includes('private database detail'), false);
    return true;
  });
});

test('malformed lookup parameters fail before opening a connection', async () => {
  let connects = 0;
  const repository = createPortalProviderCredentialReferenceRepository({ pool: { connect: async () => { connects += 1; throw new Error('unexpected'); } } });
  await assert.rejects(repository.resolveActivePortalProviderCredential({ agencyId: 'not-a-tenant', provider: 'gmail' }), TypeError);
  await assert.rejects(repository.resolveAwaitingVerificationPortalProviderCredential({ agencyId, provider: 'smtp' }), TypeError);
  assert.equal(connects, 0);
});

test('provider credential reference lookup destroys its pooled client after rollback failure',async()=>{
  const {pool,calls}=harness({databaseError:Object.assign(new Error('private database detail'),{code:'42501'}),failRollback:true});
  const repository=createPortalProviderCredentialReferenceRepository({pool});
  await assert.rejects(repository.resolveActivePortalProviderCredential({agencyId,provider:'gmail'}),PortalProviderCredentialReferenceRepositoryError);
  assert.deepEqual(calls.slice(-2).map(call=>call.sql),['ROLLBACK','DESTROY']);
});
