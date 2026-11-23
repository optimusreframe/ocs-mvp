const WORKER_ACTOR_ID = '00000000-0000-4000-8000-000000000021';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VERSION = /^[A-Za-z0-9._:-]{1,128}$/;
const PROVIDERS = new Set(['gmail', 'vonage']);
const CONTRACT_VERSION = 'portal-provider-credential-v1';

export class PortalProviderCredentialVerificationRepositoryError extends Error {
  constructor(code = 'PORTAL_PROVIDER_VERIFICATION_UNAVAILABLE') {
    super('Portal provider credential verification could not be recorded.');
    this.name = 'PortalProviderCredentialVerificationRepositoryError';
    this.code = code;
  }
}

function safeCode(error) {
  if (error?.code === '42501') return 'PORTAL_PROVIDER_VERIFICATION_NOT_AUTHORIZED';
  if (error?.code === '40001' || error?.code === '40P01') return 'PORTAL_PROVIDER_VERIFICATION_CONFLICT';
  if (error?.code === '23505') return 'PORTAL_PROVIDER_VERIFICATION_REPLAY_CONFLICT';
  if (typeof error?.code === 'string' && /^08[A-Z0-9]{3}$/.test(error.code)) return 'PORTAL_PROVIDER_VERIFICATION_UNAVAILABLE';
  return 'PORTAL_PROVIDER_VERIFICATION_UNAVAILABLE';
}

function invalid() {
  throw new TypeError('Portal provider credential verification input is invalid.');
}

/** Minimal worker-role adapter; callers pass sanitized preflight evidence, never secret material. */
export function createPortalProviderCredentialVerificationRepository({ pool } = {}) {
  if (!pool || typeof pool.connect !== 'function') throw new TypeError('Portal provider verification repository requires a database pool.');

  async function transact(agencyId, query) {
    const client = await pool.connect();
    let transactionMayBeOpen = false;
    let discardClient = false;
    try {
      transactionMayBeOpen = true;
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE ocs_portal_delivery_worker');
      await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [agencyId, WORKER_ACTOR_ID]);
      const value = await query(client);
      await client.query('COMMIT');
      transactionMayBeOpen = false;
      return value;
    } catch (error) {
      if (transactionMayBeOpen) {
        try { await client.query('ROLLBACK'); }
        catch { discardClient = true; }
      }
      if (error instanceof TypeError || error instanceof RangeError) throw error;
      throw new PortalProviderCredentialVerificationRepositoryError(safeCode(error));
    } finally {
      client.release(discardClient);
    }
  }

  return Object.freeze({
    async recordForJob({ agencyId, jobId, leaseToken, verificationId, verification } = {}) {
      if (!UUID.test(agencyId ?? '') || !UUID.test(jobId ?? '') || !UUID.test(leaseToken ?? '')
        || !UUID.test(verificationId ?? '') || !verification
        || verification.agencyId !== agencyId || !PROVIDERS.has(verification.provider)
        || !VERSION.test(verification.credentialVersion ?? '')
        || !Number.isSafeInteger(verification.credentialRowVersion) || verification.credentialRowVersion < 1
        || !['verified', 'failed'].includes(verification.status) || verification.activationPermitted !== false
        || !Number.isSafeInteger(verification.secretVersionCount) || verification.secretVersionCount < 0
        || verification.secretVersionCount > (verification.provider === 'gmail' ? 2 : 1)
        || (verification.status === 'verified' && verification.secretVersionCount !== (verification.provider === 'gmail' ? 2 : 1))
        || typeof verification.checkedAt !== 'string' || !Number.isFinite(Date.parse(verification.checkedAt))) invalid();
      const checkedAt = new Date(verification.checkedAt);
      const row = await transact(agencyId, async (client) => (await client.query(
        'SELECT * FROM public.app_record_portal_provider_credential_verification_for_job($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
        [agencyId, jobId, leaseToken, verificationId, verification.provider, verification.credentialVersion,
          verification.credentialRowVersion, verification.status, verification.secretVersionCount, CONTRACT_VERSION, checkedAt],
      )).rows[0] ?? null);
      if (!row || row.verification_id !== verificationId || row.provider !== verification.provider
        || row.credential_version !== verification.credentialVersion || row.result !== verification.status
        || !['awaiting_verification', 'active'].includes(row.resulting_status)
        || !Number.isSafeInteger(row.resulting_credential_row_version) || row.resulting_credential_row_version < 2
        || !(row.recorded_at instanceof Date) || (verification.status === 'verified' && row.resulting_status !== 'active')
        || (verification.status === 'failed' && row.resulting_status !== 'awaiting_verification')) {
        throw new PortalProviderCredentialVerificationRepositoryError();
      }
      return Object.freeze({
        verificationId: row.verification_id,
        provider: row.provider,
        credentialVersion: row.credential_version,
        result: row.result,
        credentialStatus: row.resulting_status,
        credentialRowVersion: row.resulting_credential_row_version,
        recordedAt: row.recorded_at.toISOString(),
      });
    },
  });
}
