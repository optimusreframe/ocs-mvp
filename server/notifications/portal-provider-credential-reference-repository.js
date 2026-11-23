const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VERSION = /^[A-Za-z0-9._:-]{1,128}$/;
const PROVIDERS = new Set(['gmail', 'vonage']);
const STATUSES = new Set(['active', 'awaiting_verification']);
const WORKER_ACTOR_ID = '00000000-0000-4000-8000-000000000021';

export class PortalProviderCredentialReferenceRepositoryError extends Error {
  constructor(code = 'PORTAL_PROVIDER_CREDENTIAL_LOOKUP_UNAVAILABLE') {
    super('Portal provider credential metadata is unavailable.');
    this.name = 'PortalProviderCredentialReferenceRepositoryError';
    this.code = code;
  }
}

function unavailable() {
  throw new PortalProviderCredentialReferenceRepositoryError();
}

function validateRequest({ agencyId, provider, expectedStatus }) {
  if (!UUID.test(agencyId ?? '') || !PROVIDERS.has(provider) || !STATUSES.has(expectedStatus)) {
    throw new TypeError('Portal provider credential lookup input is invalid.');
  }
}

function project(row, agencyId, provider, expectedStatus) {
  if (!row || row.agency_id !== agencyId || row.provider !== provider || row.status !== expectedStatus
    || !VERSION.test(row.credential_version ?? '') || !Number.isSafeInteger(row.credential_row_version)
    || row.credential_row_version < 1 || !row.public_config || typeof row.public_config !== 'object'
    || Array.isArray(row.public_config) || !row.secret_references || typeof row.secret_references !== 'object'
    || Array.isArray(row.secret_references)) unavailable();
  const publicFields = provider === 'gmail' ? ['clientId', 'fromAddress'] : ['applicationId', 'senderId'];
  if (Object.keys(row.public_config).sort().join(',') !== [...publicFields].sort().join(',')) unavailable();
  const result = {
    agencyId,
    provider,
    status: expectedStatus,
    credentialVersion: row.credential_version,
    ...(expectedStatus === 'awaiting_verification' ? { credentialRowVersion: row.credential_row_version } : {}),
    ...row.public_config,
    secretReferences: row.secret_references,
  };
  return Object.freeze(result);
}

/** Read-only database adapter. Only the active Portal worker identity can resolve references. */
export function createPortalProviderCredentialReferenceRepository({ pool } = {}) {
  if (!pool || typeof pool.connect !== 'function') throw new TypeError('Portal provider credential repository requires a database pool.');

  async function resolve({ agencyId, provider, expectedStatus }) {
    validateRequest({ agencyId, provider, expectedStatus });
    const client = await pool.connect();
    let transactionMayBeOpen = false;
    let discardClient = false;
    try {
      transactionMayBeOpen = true;
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE ocs_portal_delivery_worker');
      await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [agencyId, WORKER_ACTOR_ID]);
      const rows = (await client.query(
        'SELECT * FROM public.app_resolve_portal_provider_credential($1,$2,$3)', [agencyId, provider, expectedStatus],
      )).rows;
      if (!Array.isArray(rows) || rows.length !== 1) unavailable();
      const metadata = project(rows[0], agencyId, provider, expectedStatus);
      await client.query('COMMIT');
      transactionMayBeOpen = false;
      return metadata;
    } catch (error) {
      if (transactionMayBeOpen) {
        try { await client.query('ROLLBACK'); }
        catch { discardClient = true; }
      }
      if (error instanceof TypeError) throw error;
      if (error instanceof PortalProviderCredentialReferenceRepositoryError) throw error;
      if (error?.code === '42501') throw new PortalProviderCredentialReferenceRepositoryError('PORTAL_PROVIDER_CREDENTIAL_LOOKUP_NOT_AUTHORIZED');
      throw new PortalProviderCredentialReferenceRepositoryError();
    } finally {
      client.release(discardClient);
    }
  }

  return Object.freeze({
    resolveActivePortalProviderCredential: ({ agencyId, provider } = {}) => resolve({ agencyId, provider, expectedStatus: 'active' }),
    resolveAwaitingVerificationPortalProviderCredential: ({ agencyId, provider } = {}) => resolve({ agencyId, provider, expectedStatus: 'awaiting_verification' }),
  });
}
