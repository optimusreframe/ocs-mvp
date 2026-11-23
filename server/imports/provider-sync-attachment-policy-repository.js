const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RESOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
export const PROVIDER_SYNC_ATTACHMENT_POLICY_ACTOR_ID = '00000000-0000-4000-8000-000000000026';

function unavailable() {
  throw new ProviderSyncAttachmentPolicyRepositoryError();
}

export class ProviderSyncAttachmentPolicyRepositoryError extends Error {
  constructor() {
    super('Provider sync attachment policy is unavailable.');
    this.name = 'ProviderSyncAttachmentPolicyRepositoryError';
    this.code = 'PROVIDER_SYNC_ATTACHMENT_POLICY_UNAVAILABLE';
  }
}

/** Reads one agency policy under the dedicated, RLS-scoped provider worker role. */
export function createProviderSyncAttachmentPolicyReader({ pool, agencyId, databaseResourceId } = {}) {
  if (!pool || typeof pool.connect !== 'function' || !UUID.test(agencyId ?? '')
    || typeof databaseResourceId !== 'string' || !RESOURCE_ID.test(databaseResourceId)
    || databaseResourceId.includes('..')) unavailable();

  return async function readAttachmentPolicy({ agencyId: requestedAgencyId } = {}) {
    if (requestedAgencyId !== agencyId) unavailable();
    let client;
    let transactionOpen = false;
    try {
      client = await pool.connect();
      if (!client || typeof client.query !== 'function' || typeof client.release !== 'function') unavailable();
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      transactionOpen = true;
      await client.query('SET LOCAL ROLE ocs_provider_sync_worker');
      await client.query("SELECT set_config('ocs.agency_id',$1,true),set_config('ocs.actor_id',$2,true)", [agencyId, PROVIDER_SYNC_ATTACHMENT_POLICY_ACTOR_ID]);
      const identity = (await client.query(
        'SELECT public.app_provider_sync_worker_runtime_database_matches($1,$2) AS matches',
        [agencyId, databaseResourceId],
      )).rows;
      if (!Array.isArray(identity) || identity.length !== 1 || identity[0]?.matches !== true) unavailable();

      const rows = (await client.query(`SELECT agency_id AS "agencyId",enabled,
          allowed_media_types AS "allowedMediaTypes",allowed_extensions AS "allowedExtensions",
          category_extensions AS "categoryExtensions",max_attachment_bytes AS "maxAttachmentBytes",version
        FROM public.agency_email_attachment_policies WHERE agency_id=$1`, [agencyId])).rows;
      if (!Array.isArray(rows) || rows.length > 1) unavailable();
      const row = rows[0] ?? null;
      if (row && (row.agencyId !== agencyId || typeof row.enabled !== 'boolean'
        || !Array.isArray(row.allowedMediaTypes) || !Array.isArray(row.allowedExtensions)
        || !row.categoryExtensions || typeof row.categoryExtensions !== 'object' || Array.isArray(row.categoryExtensions)
        || !Number.isSafeInteger(row.maxAttachmentBytes) || !Number.isSafeInteger(row.version) || row.version < 1)) unavailable();
      await client.query('COMMIT');
      transactionOpen = false;
      return row ? Object.freeze({
        agencyId,
        version: row.version,
        attachmentPolicy: Object.freeze({
          enabled: row.enabled,
          allowedMediaTypes: Object.freeze([...row.allowedMediaTypes]),
          allowedExtensions: Object.freeze([...row.allowedExtensions]),
          categoryExtensions: Object.freeze(Object.fromEntries(Object.entries(row.categoryExtensions).map(([key, value]) => [key, Object.freeze([...value])]))),
          maxAttachmentBytes: row.maxAttachmentBytes,
        }),
      }) : null;
    } catch {
      if (transactionOpen && client) await client.query('ROLLBACK').catch(() => {});
      throw new ProviderSyncAttachmentPolicyRepositoryError();
    } finally {
      try { client?.release(); } catch {}
    }
  };
}
