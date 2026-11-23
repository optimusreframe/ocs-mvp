const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VERSION = /^[A-Za-z0-9._:-]{1,128}$/;
const WORKER_ACTOR_ID = '00000000-0000-4000-8000-000000000021';

function unavailable() {
  throw new PortalGmailRefreshTokenRotationError();
}

export class PortalGmailRefreshTokenRotationError extends Error {
  constructor(code = 'PORTAL_GMAIL_REFRESH_ROTATION_UNAVAILABLE') {
    super('Gmail refresh token rotation could not be persisted.');
    this.name = 'PortalGmailRefreshTokenRotationError';
    this.code = code;
  }
}

function validateRotationInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).sort().join(',') !== 'agencyId,expectedCredentialVersion,nextCredentialVersion,priorSecretVersionId,provider,refreshToken,rotationId,signal'
    || !UUID.test(input.agencyId ?? '') || input.provider !== 'gmail'
    || !UUID.test(input.rotationId ?? '') || !VERSION.test(input.expectedCredentialVersion ?? '')
    || !VERSION.test(input.nextCredentialVersion ?? '') || input.nextCredentialVersion === input.expectedCredentialVersion
    || !Buffer.isBuffer(input.refreshToken) || input.refreshToken.length < 16 || input.refreshToken.length > 8192
    || input.signal === undefined || typeof input.signal?.aborted !== 'boolean'
    || typeof input.signal?.addEventListener !== 'function' || typeof input.signal?.removeEventListener !== 'function'
    || input.signal.aborted) unavailable();
}

function validateRepositoryInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).sort().join(',') !== 'agencyId,expectedCredentialVersion,nextCredentialVersion,priorSecretVersionId,rotationId,secretVersionId'
    || !UUID.test(input.agencyId ?? '') || !UUID.test(input.rotationId ?? '')
    || !VERSION.test(input.expectedCredentialVersion ?? '') || !VERSION.test(input.nextCredentialVersion ?? '')
    || input.expectedCredentialVersion === input.nextCredentialVersion
    || !VERSION.test(input.priorSecretVersionId ?? '') || !VERSION.test(input.secretVersionId ?? '')
    || input.priorSecretVersionId === input.secretVersionId) unavailable();
}

function mapReceipt(row, request) {
  if (!row || row.agency_id !== request.agencyId || row.rotation_id !== request.rotationId
    || row.expected_credential_version !== request.expectedCredentialVersion
    || row.credential_version !== request.nextCredentialVersion
    || row.secret_version_id !== request.secretVersionId || row.persisted !== true) unavailable();
  return Object.freeze({
    agencyId: row.agency_id,
    rotationId: row.rotation_id,
    expectedCredentialVersion: row.expected_credential_version,
    credentialVersion: row.credential_version,
    secretVersionId: row.secret_version_id,
    persisted: true,
  });
}

function withAbort(promise, signal) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      const aborted = () => reject(new PortalGmailRefreshTokenRotationError());
      if (signal.aborted) aborted();
      else signal.addEventListener('abort', aborted, { once: true });
      Promise.resolve(promise).finally(() => signal.removeEventListener('abort', aborted)).catch(() => {});
    }),
  ]);
}

/** Fixed-function repository. The DB function stages no secret bytes and enforces worker/tenant/CAS scope. */
export function createPortalGmailRefreshTokenRotationRepository({ pool } = {}) {
  if (!pool || typeof pool.connect !== 'function') unavailable();

  return Object.freeze({
    async commitRefreshTokenRotation(input = {}) {
      validateRepositoryInput(input);
      const client = await pool.connect();
      let transactionMayBeOpen = false;
      let discardClient = false;
      try {
        transactionMayBeOpen = true;
        await client.query('BEGIN');
        await client.query('SET LOCAL ROLE ocs_portal_delivery_worker');
        await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [input.agencyId, WORKER_ACTOR_ID]);
        const result = await client.query(
          'SELECT * FROM public.app_commit_portal_gmail_refresh_token_rotation($1,$2,$3,$4,$5,$6)',
          [input.agencyId, input.rotationId, input.expectedCredentialVersion, input.nextCredentialVersion,
            input.priorSecretVersionId, input.secretVersionId],
        );
        if (!Array.isArray(result?.rows) || result.rows.length !== 1) unavailable();
        const receipt = mapReceipt(result.rows[0], input);
        await client.query('COMMIT');
        transactionMayBeOpen = false;
        return receipt;
      } catch (error) {
        if (transactionMayBeOpen) {
          try { await client.query('ROLLBACK'); } catch { discardClient = true; }
        }
        if (error instanceof TypeError || error instanceof PortalGmailRefreshTokenRotationError) throw error;
        if (error?.code === '40001') throw new PortalGmailRefreshTokenRotationError('PORTAL_GMAIL_REFRESH_ROTATION_CONFLICT');
        throw new PortalGmailRefreshTokenRotationError();
      } finally {
        client.release(discardClient);
      }
    },
  });
}

/**
 * Two-step secret-store + DB-CAS coordinator. A staged secret is never used
 * unless its exact tenant/reference/version is committed by the DB function.
 * Uncommitted immutable secret versions are intentionally left for a separate
 * reachability-based janitor; deleting after an ambiguous DB response is unsafe.
 */
export function createPortalGmailRefreshTokenRotationStore({ agencyId, secretWriter, repository } = {}) {
  if (!UUID.test(agencyId ?? '') || typeof secretWriter?.writeImmutableVersion !== 'function'
    || typeof repository?.commitRefreshTokenRotation !== 'function') unavailable();
  const reference = `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-refresh-token`;

  return Object.freeze({
    async persistRefreshToken(input = {}) {
      validateRotationInput(input);
      if (input.agencyId !== agencyId) unavailable();
      const stagedBytes = Buffer.from(input.refreshToken);
      let staged;
      try {
        staged = await withAbort(Promise.resolve().then(() => secretWriter.writeImmutableVersion(Object.freeze({
          agencyId,
          provider: 'gmail',
          purpose: 'portal-gmail-oauth-refresh-token',
          reference,
          rotationId: input.rotationId,
          value: stagedBytes,
          signal: input.signal,
        }))), input.signal);
        if (input.signal.aborted || !staged || typeof staged !== 'object' || Array.isArray(staged)
          || Object.keys(staged).sort().join(',') !== 'agencyId,persisted,reference,rotationId,versionId'
          || staged.agencyId !== agencyId || staged.reference !== reference || staged.rotationId !== input.rotationId
          || staged.persisted !== true || !VERSION.test(staged.versionId ?? '')) unavailable();

        const receipt = await withAbort(Promise.resolve().then(() => repository.commitRefreshTokenRotation({
          agencyId,
          rotationId: input.rotationId,
          expectedCredentialVersion: input.expectedCredentialVersion,
          nextCredentialVersion: input.nextCredentialVersion,
          priorSecretVersionId: input.priorSecretVersionId,
          secretVersionId: staged.versionId,
        })), input.signal);
        if (input.signal.aborted || !receipt || typeof receipt !== 'object' || Array.isArray(receipt)
          || Object.keys(receipt).sort().join(',') !== 'agencyId,credentialVersion,expectedCredentialVersion,persisted,rotationId,secretVersionId'
          || receipt.agencyId !== agencyId || receipt.rotationId !== input.rotationId
          || receipt.expectedCredentialVersion !== input.expectedCredentialVersion
          || receipt.credentialVersion !== input.nextCredentialVersion || receipt.persisted !== true) unavailable();
        return receipt;
      } catch {
        unavailable();
      } finally {
        stagedBytes.fill(0);
      }
    },
  });
}
