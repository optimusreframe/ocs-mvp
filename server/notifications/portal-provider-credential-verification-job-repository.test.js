import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createPortalProviderCredentialVerificationJobRepository,
  PortalProviderCredentialVerificationJobRepositoryError,
} from './portal-provider-credential-verification-job-repository.js';

const agencyId = '11111111-1111-4111-8111-111111111111';
const jobId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const leaseToken = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const verificationId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const expiresAt = new Date('2026-11-02T17:01:00.000Z');

function mockPool({ leaseRow, completionRow, errorAt = '', failRollback = false } = {}) {
  const calls = [];
  const client = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (failRollback && sql === 'ROLLBACK') throw new Error('synthetic rollback failure');
      if (sql === errorAt) throw Object.assign(new Error('private database detail'), { code: '40001' });
      if (sql.includes('app_lease_portal_provider_credential_verification_job')) return { rows: leaseRow ? [leaseRow] : [] };
      if (sql.includes('app_complete_portal_provider_credential_verification_job')) return { rows: completionRow ? [completionRow] : [] };
      return { rows: [] };
    },
    release(destroy = false) { calls.push({ sql: destroy ? 'DESTROY' : 'RELEASE' }); },
  };
  return { calls, pool: { connect: async () => client } };
}

test('queue repository claims one version-fenced job under the worker identity', async () => {
  const { pool, calls } = mockPool({ leaseRow: {
    job_id: jobId, provider: 'gmail', credential_version: 'synthetic-gmail-v1', credential_row_version: 1,
    attempt_count: 1, lease_actor_id: '00000000-0000-4000-8000-000000000021', lease_token: leaseToken, lease_expires_at: expiresAt,
    verification_id: verificationId,
  } });
  const repository = createPortalProviderCredentialVerificationJobRepository({ pool });
  const lease = await repository.lease({ agencyId, leaseSeconds: 60, maxAttempts: 4 });
  assert.deepEqual(lease, {
    agencyId, jobId, provider: 'gmail', credentialVersion: 'synthetic-gmail-v1', credentialRowVersion: 1,
    attemptCount: 1, leaseActorId: '00000000-0000-4000-8000-000000000021', leaseToken,
    leaseExpiresAt: expiresAt.toISOString(), verificationId,
  });
  assert.equal(calls[1].sql, 'SET LOCAL ROLE ocs_portal_delivery_worker');
  assert.deepEqual(calls[2].values, [agencyId, '00000000-0000-4000-8000-000000000021']);
  assert.deepEqual(calls[3].values, [agencyId, 60, 4]);
  assert.equal(calls.at(-2).sql, 'COMMIT');
});

test('empty queue is an explicit idle result and completion binds a live lease to ledger evidence', async () => {
  const { pool, calls } = mockPool({ completionRow: {
    job_id: jobId, status: 'completed', provider: 'vonage', result: 'verified', credential_row_version: 7,
  } });
  const repository = createPortalProviderCredentialVerificationJobRepository({ pool });
  assert.equal(await repository.lease({ agencyId }), null);
  const completed = await repository.complete({ agencyId, jobId, leaseToken, verificationId });
  assert.deepEqual(completed, { jobId, status: 'completed', provider: 'vonage', result: 'verified', credentialRowVersion: 7 });
  assert.deepEqual(calls.find((call) => call.sql.includes('app_complete_portal_provider')).values,[agencyId,jobId,leaseToken,verificationId]);
});

test('lease conflicts are sanitized and worker transaction rolls back and releases', async () => {
  const query = 'SELECT * FROM public.app_lease_portal_provider_credential_verification_job($1,$2,$3)';
  const { pool, calls } = mockPool({ errorAt: query });
  const repository = createPortalProviderCredentialVerificationJobRepository({ pool });
  await assert.rejects(repository.lease({ agencyId }), (error) => {
    assert.ok(error instanceof PortalProviderCredentialVerificationJobRepositoryError);
    assert.equal(error.code, 'PORTAL_PROVIDER_VERIFICATION_JOB_CONFLICT');
    assert.equal(error.message.includes('private database detail'), false);
    return true;
  });
  assert.ok(calls.some((call) => call.sql === 'ROLLBACK'));
  assert.ok(calls.some((call) => call.sql === 'RELEASE'));
});

test('verification job repository destroys its pooled client when rollback cannot be confirmed',async()=>{
  const query='SELECT * FROM public.app_lease_portal_provider_credential_verification_job($1,$2,$3)';
  const {pool,calls}=mockPool({errorAt:query,failRollback:true});const repository=createPortalProviderCredentialVerificationJobRepository({pool});
  await assert.rejects(repository.lease({agencyId}),error=>error instanceof PortalProviderCredentialVerificationJobRepositoryError);
  assert.deepEqual(calls.slice(-2).map(call=>call.sql),['ROLLBACK','DESTROY']);
});

test('malformed job inputs fail before connecting', async () => {
  let connects = 0;
  const repository = createPortalProviderCredentialVerificationJobRepository({ pool: { connect: async () => { connects += 1; throw new Error('unexpected'); } } });
  await assert.rejects(repository.lease({ agencyId, leaseSeconds: 301 }), TypeError);
  await assert.rejects(repository.complete({ agencyId, jobId, leaseToken, verificationId: 'bad' }), TypeError);
  assert.equal(connects, 0);
});
