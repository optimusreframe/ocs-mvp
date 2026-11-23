const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VERSION = /^[A-Za-z0-9._:-]{1,128}$/;
const WORKER_ACTOR_ID = '00000000-0000-4000-8000-000000000021';
const MIN_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_VERSIONS = 100;

export class PortalGmailRefreshTokenReconciliationError extends Error {
  constructor() {
    super('Gmail refresh-token versions could not be reconciled.');
    this.name = 'PortalGmailRefreshTokenReconciliationError';
    this.code = 'PORTAL_GMAIL_REFRESH_VERSION_RECONCILIATION_UNAVAILABLE';
  }
}

function invalid() { throw new PortalGmailRefreshTokenReconciliationError(); }

function validateIdentity(agencyId, reference) {
  if (!UUID.test(agencyId ?? '')
    || reference !== `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-refresh-token`) invalid();
}

function validateCandidate(candidate, agencyId, reference, now) {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)
    || Object.keys(candidate).sort().join(',') !== 'agencyId,createdAt,immutable,reference,versionId'
    || candidate.agencyId !== agencyId || candidate.reference !== reference
    || !VERSION.test(candidate.versionId ?? '') || candidate.immutable !== true
    || typeof candidate.createdAt !== 'string' || !Number.isFinite(Date.parse(candidate.createdAt))
    || Date.parse(candidate.createdAt) > now + 5 * 60 * 1000) invalid();
  return Date.parse(candidate.createdAt);
}

function validateRetirementReceipt(row, agencyId, reference, versionId) {
  if (!row || row.agency_id !== agencyId || row.secret_reference !== reference
    || row.secret_version_id !== versionId || typeof row.retired !== 'boolean'
    || (row.retired && !(row.retired_at instanceof Date))) invalid();
  return Object.freeze({
    agencyId,
    reference,
    versionId,
    retired: row.retired,
    retiredAt: row.retired_at?.toISOString() ?? null,
  });
}

/** Calls only the fixed worker capability that writes a durable retirement tombstone. */
export function createPortalGmailRefreshTokenRetirementRepository({ pool } = {}) {
  if (!pool || typeof pool.connect !== 'function') invalid();
  return Object.freeze({
    async retireUnreferencedVersion({ agencyId, reference, versionId, createdAt } = {}) {
      validateIdentity(agencyId, reference);
      if (!VERSION.test(versionId ?? '') || !Number.isFinite(Date.parse(createdAt ?? ''))
        || Date.parse(createdAt) > Date.now() - MIN_AGE_MS) invalid();
      const client = await pool.connect();
      let transactionMayBeOpen = false;
      let discardClient = false;
      try {
        transactionMayBeOpen = true;
        await client.query('BEGIN');
        await client.query('SET LOCAL ROLE ocs_portal_delivery_worker');
        await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [agencyId, WORKER_ACTOR_ID]);
        const result = await client.query(
          'SELECT * FROM public.app_retire_portal_gmail_refresh_token_version($1,$2,$3,$4)',
          [agencyId, reference, versionId, new Date(createdAt).toISOString()],
        );
        if (!Array.isArray(result?.rows) || result.rows.length !== 1) invalid();
        const receipt = validateRetirementReceipt(result.rows[0], agencyId, reference, versionId);
        await client.query('COMMIT');
        transactionMayBeOpen = false;
        return receipt;
      } catch {
        if (transactionMayBeOpen) {
          try { await client.query('ROLLBACK'); } catch { discardClient = true; }
        }
        invalid();
      } finally {
        client.release(discardClient);
      }
    },
  });
}

/**
 * Agency-pinned janitor. It trusts only immutable version metadata, asks the
 * DB to tombstone a stale version under the same fence used by credential
 * writes, then deletes that exact version. Any uncertainty leaves bytes intact.
 */
export function createPortalGmailRefreshTokenVersionReconciler({
  agencyId, secretStore, repository, clock = () => Date.now(),
} = {}) {
  const reference = `ocs/tenants/${agencyId}/portal-delivery/gmail/gmail-refresh-token`;
  validateIdentity(agencyId, reference);
  if (typeof secretStore?.listImmutableVersions !== 'function'
    || typeof secretStore?.deleteImmutableVersion !== 'function'
    || typeof repository?.retireUnreferencedVersion !== 'function'
    || typeof clock !== 'function') invalid();

  return Object.freeze({
    async reconcile({ signal, limit = MAX_VERSIONS } = {}) {
      try {
        if (signal?.aborted || !Number.isInteger(limit) || limit < 1 || limit > MAX_VERSIONS) invalid();
        const listed = await secretStore.listImmutableVersions(Object.freeze({
          agencyId, provider: 'gmail', purpose: 'portal-gmail-oauth-refresh-token', reference,
          limit, signal,
        }));
        if (!Array.isArray(listed) || listed.length > limit) invalid();
        const now = clock();
        if (!Number.isFinite(now)) invalid();
        const result = { examined: 0, retained: 0, retired: 0, deleted: 0 };
        const seen = new Set();
        for (const candidate of listed) {
          if (signal?.aborted) invalid();
          const createdAt = validateCandidate(candidate, agencyId, reference, now);
          if (seen.has(candidate.versionId)) invalid();
          seen.add(candidate.versionId);
          result.examined += 1;
          if (createdAt > now - MIN_AGE_MS) {
            result.retained += 1;
            continue;
          }
          const retirement = await repository.retireUnreferencedVersion({
            agencyId, reference, versionId: candidate.versionId, createdAt: candidate.createdAt, signal,
          });
          if (retirement?.retired !== true || retirement.agencyId !== agencyId
            || retirement.reference !== reference || retirement.versionId !== candidate.versionId) {
            result.retained += 1;
            continue;
          }
          result.retired += 1;
          const deletion = await secretStore.deleteImmutableVersion(Object.freeze({
            agencyId, provider: 'gmail', purpose: 'portal-gmail-oauth-refresh-token', reference,
            versionId: candidate.versionId, signal,
          }));
          if (!deletion || typeof deletion !== 'object' || Array.isArray(deletion)
            || Object.keys(deletion).sort().join(',') !== 'agencyId,deleted,reference,versionId'
            || deletion.agencyId !== agencyId || deletion.reference !== reference
            || deletion.versionId !== candidate.versionId || deletion.deleted !== true) invalid();
          result.deleted += 1;
        }
        return Object.freeze(result);
      } catch {
        invalid();
      }
    },
  });
}
