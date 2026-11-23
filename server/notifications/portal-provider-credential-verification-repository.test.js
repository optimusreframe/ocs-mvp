import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { createPortalProviderCredentialVerificationRepository, PortalProviderCredentialVerificationRepositoryError } from './portal-provider-credential-verification-repository.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const verificationId = randomUUID();
const jobId = randomUUID();
const leaseToken = randomUUID();
const evidence = Object.freeze({
  agencyId,
  provider: 'gmail',
  credentialVersion: 'synthetic-credential-v7',
  credentialRowVersion: 5,
  status: 'verified',
  secretVersionCount: 2,
  activationPermitted: false,
  checkedAt: '2026-11-02T17:00:00.000Z',
});

function mockPool({ row, failAt = '', failRollback = false } = {}) {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (failRollback && sql === 'ROLLBACK') throw new Error('synthetic rollback failure');
      if (failAt && sql === failAt) throw Object.assign(new Error('private database detail'), { code: '40001' });
      if (sql.startsWith('SELECT * FROM public.app_record_portal_provider_credential_verification_for_job')) return { rows: row ? [row] : [] };
      return { rows: [] };
    },
    release(destroy = false) { calls.push({ sql: destroy ? 'DESTROY' : 'RELEASE' }); },
  };
  return { calls, pool: { connect: async () => client } };
}

test('worker repository persists only sanitized, version-fenced preflight evidence', async () => {
  const { pool, calls } = mockPool({ row: {
    verification_id: verificationId,
    provider: 'gmail',
    credential_version: evidence.credentialVersion,
    result: 'verified',
    resulting_status: 'active',
    resulting_credential_row_version: 6,
    recorded_at: new Date('2026-11-02T17:00:01.000Z'),
  } });
  const repository = createPortalProviderCredentialVerificationRepository({ pool });
  const result = await repository.recordForJob({ agencyId, jobId, leaseToken, verificationId, verification: evidence });
  assert.deepEqual(result, {
    verificationId,
    provider: 'gmail',
    credentialVersion: evidence.credentialVersion,
    result: 'verified',
    credentialStatus: 'active',
    credentialRowVersion: 6,
    recordedAt: '2026-11-02T17:00:01.000Z',
  });
  assert.equal(calls[1].sql, 'SET LOCAL ROLE ocs_portal_delivery_worker');
  assert.deepEqual(calls[2].values, [agencyId, '00000000-0000-4000-8000-000000000021']);
  assert.match(calls[3].sql, /app_record_portal_provider_credential_verification_for_job/);
  assert.deepEqual(calls[3].values, [agencyId, jobId, leaseToken, verificationId, 'gmail', evidence.credentialVersion, 5, 'verified', 2,
    'portal-provider-credential-v1', new Date(evidence.checkedAt)]);
  assert.equal(calls.some((call) => JSON.stringify(call).includes('secretReferences')), false);
  assert.equal(calls.at(-1).sql, 'RELEASE');
});

test('failed evidence records a non-activating outcome without allowing row-version or secret-count ambiguity', async () => {
  const failed = { ...evidence, status: 'failed', secretVersionCount: 1 };
  const id = randomUUID();
  const { pool, calls } = mockPool({ row: {
    verification_id: id, provider: 'gmail', credential_version: failed.credentialVersion, result: 'failed',
    resulting_status: 'awaiting_verification', resulting_credential_row_version: 6, recorded_at: new Date(),
  } });
  const repository = createPortalProviderCredentialVerificationRepository({ pool });
  const result = await repository.recordForJob({ agencyId, jobId, leaseToken, verificationId: id, verification: failed });
  assert.equal(result.credentialStatus, 'awaiting_verification');
  assert.equal(result.result, 'failed');
  assert.equal(calls[3].values[8], 1);
});

test('invalid evidence is rejected before opening a worker-role database transaction', async () => {
  let connects = 0;
  const repository = createPortalProviderCredentialVerificationRepository({ pool: { connect: async () => { connects += 1; throw new Error('unexpected'); } } });
  for (const verification of [
    { ...evidence, agencyId: '22222222-2222-4222-8222-222222222222' },
    { ...evidence, activationPermitted: true },
    { ...evidence, status: 'verified', secretVersionCount: 1 },
    { ...evidence, credentialRowVersion: 0 },
    { ...evidence, credentialVersion: 'secret value' },
  ]) await assert.rejects(repository.recordForJob({ agencyId, jobId, leaseToken, verificationId: randomUUID(), verification }), TypeError);
  assert.equal(connects, 0);
});

test('repository errors roll back and reveal only a stable conflict code', async () => {
  const { pool, calls } = mockPool({ failAt: 'SELECT * FROM public.app_record_portal_provider_credential_verification_for_job($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)' });
  const repository = createPortalProviderCredentialVerificationRepository({ pool });
  await assert.rejects(repository.recordForJob({ agencyId, jobId, leaseToken, verificationId, verification: evidence }), (error) => {
    assert.ok(error instanceof PortalProviderCredentialVerificationRepositoryError);
    assert.equal(error.code, 'PORTAL_PROVIDER_VERIFICATION_CONFLICT');
    assert.equal(error.message.includes('private database detail'), false);
    return true;
  });
  assert.ok(calls.some((call) => call.sql === 'ROLLBACK'));
  assert.ok(calls.some((call) => call.sql === 'RELEASE'));
});

test('verification repository destroys the pooled client when rollback cannot be confirmed',async()=>{
  const query='SELECT * FROM public.app_record_portal_provider_credential_verification_for_job($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)';
  const {pool,calls}=mockPool({failAt:query,failRollback:true});const repository=createPortalProviderCredentialVerificationRepository({pool});
  await assert.rejects(repository.recordForJob({agencyId,jobId,leaseToken,verificationId,verification:evidence}),error=>error instanceof PortalProviderCredentialVerificationRepositoryError);
  assert.deepEqual(calls.slice(-2).map(call=>call.sql),['ROLLBACK','DESTROY']);
});

test('invalid database projection cannot be returned as verified evidence', async () => {
  const { pool } = mockPool({ row: {
    verification_id: verificationId, provider: 'vonage', credential_version: 'other', result: 'verified',
    resulting_status: 'active', resulting_credential_row_version: 6, recorded_at: new Date(),
  } });
  const repository = createPortalProviderCredentialVerificationRepository({ pool });
  await assert.rejects(repository.recordForJob({ agencyId, jobId, leaseToken, verificationId, verification: evidence }), PortalProviderCredentialVerificationRepositoryError);
});
