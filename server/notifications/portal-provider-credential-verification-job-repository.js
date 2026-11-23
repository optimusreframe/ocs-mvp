const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROVIDERS = new Set(['gmail', 'vonage']);
const WORKER_ACTOR_ID = '00000000-0000-4000-8000-000000000021';

export class PortalProviderCredentialVerificationJobRepositoryError extends Error {
  constructor(code = 'PORTAL_PROVIDER_VERIFICATION_JOB_UNAVAILABLE') {
    super('Portal provider verification job could not be processed.');
    this.name = 'PortalProviderCredentialVerificationJobRepositoryError';
    this.code = code;
  }
}

function safeCode(error) {
  if (error?.code === '42501') return 'PORTAL_PROVIDER_VERIFICATION_JOB_NOT_AUTHORIZED';
  if (error?.code === '40001' || error?.code === '40P01') return 'PORTAL_PROVIDER_VERIFICATION_JOB_CONFLICT';
  if (error?.code === 'P0002') return 'PORTAL_PROVIDER_VERIFICATION_JOB_NOT_FOUND';
  return 'PORTAL_PROVIDER_VERIFICATION_JOB_UNAVAILABLE';
}

function invalid() {
  throw new TypeError('Portal provider verification job input is invalid.');
}

function mapLease(row, agencyId) {
  if (!row || !UUID.test(row.job_id ?? '') || !PROVIDERS.has(row.provider)
    || !/^[A-Za-z0-9._:-]{1,128}$/.test(row.credential_version ?? '')
    || !Number.isSafeInteger(row.credential_row_version) || row.credential_row_version < 1
    || !Number.isSafeInteger(row.attempt_count) || row.attempt_count < 1 || row.attempt_count > 5
    || row.lease_actor_id !== WORKER_ACTOR_ID || !UUID.test(row.lease_token ?? '') || !UUID.test(row.verification_id ?? '')
    || !(row.lease_expires_at instanceof Date)) throw new PortalProviderCredentialVerificationJobRepositoryError();
  return Object.freeze({
    agencyId,
    jobId: row.job_id,
    provider: row.provider,
    credentialVersion: row.credential_version,
    credentialRowVersion: row.credential_row_version,
    attemptCount: row.attempt_count,
    leaseActorId: row.lease_actor_id,
    leaseToken: row.lease_token,
    leaseExpiresAt: row.lease_expires_at.toISOString(),
    verificationId: row.verification_id,
  });
}

export function createPortalProviderCredentialVerificationJobRepository({ pool } = {}) {
  if (!pool || typeof pool.connect !== 'function') throw new TypeError('Portal provider verification job repository requires a database pool.');

  async function transact(agencyId, operation) {
    const client = await pool.connect();
    let transactionMayBeOpen = false;
    let discardClient = false;
    try {
      transactionMayBeOpen = true;
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE ocs_portal_delivery_worker');
      await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [agencyId, WORKER_ACTOR_ID]);
      const value = await operation(client);
      await client.query('COMMIT');
      transactionMayBeOpen = false;
      return value;
    } catch (error) {
      if (transactionMayBeOpen) {
        try { await client.query('ROLLBACK'); }
        catch { discardClient = true; }
      }
      if (error instanceof TypeError) throw error;
      if (error instanceof PortalProviderCredentialVerificationJobRepositoryError) throw error;
      throw new PortalProviderCredentialVerificationJobRepositoryError(safeCode(error));
    } finally {
      client.release(discardClient);
    }
  }

  return Object.freeze({
    async lease({ agencyId, leaseSeconds = 60, maxAttempts = 5 } = {}) {
      if (!UUID.test(agencyId ?? '') || !Number.isSafeInteger(leaseSeconds) || leaseSeconds < 30 || leaseSeconds > 300
        || !Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5) invalid();
      return transact(agencyId, async (client) => {
        const row = (await client.query(
          'SELECT * FROM public.app_lease_portal_provider_credential_verification_job($1,$2,$3)',
          [agencyId, leaseSeconds, maxAttempts],
        )).rows[0] ?? null;
        return row ? mapLease(row, agencyId) : null;
      });
    },
    async complete({ agencyId, jobId, leaseToken, verificationId } = {}) {
      if (!UUID.test(agencyId ?? '') || !UUID.test(jobId ?? '') || !UUID.test(leaseToken ?? '') || !UUID.test(verificationId ?? '')) invalid();
      return transact(agencyId, async (client) => {
        const row = (await client.query(
          'SELECT * FROM public.app_complete_portal_provider_credential_verification_job($1,$2,$3,$4)',
          [agencyId, jobId, leaseToken, verificationId],
        )).rows[0] ?? null;
        if (!row || row.job_id !== jobId || row.status !== 'completed' || !PROVIDERS.has(row.provider)
          || !['verified', 'failed'].includes(row.result)
          || !Number.isSafeInteger(row.credential_row_version) || row.credential_row_version < 2) {
          throw new PortalProviderCredentialVerificationJobRepositoryError();
        }
        return Object.freeze({
          jobId: row.job_id,
          status: row.status,
          provider: row.provider,
          result: row.result,
          credentialRowVersion: row.credential_row_version,
        });
      });
    },
  });
}
