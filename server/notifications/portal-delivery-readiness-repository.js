const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROVIDERS = new Set(['gmail', 'vonage']);
const RESOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export class PortalDeliveryReadinessRepositoryError extends Error {
  constructor() {
    super('Portal delivery readiness is unavailable.');
    this.name = 'PortalDeliveryReadinessRepositoryError';
    this.code = 'PORTAL_DELIVERY_READINESS_UNAVAILABLE';
  }
}

/** API-role projection: returns a boolean and timestamp, never credential or worker metadata. */
export function createPortalDeliveryReadinessRepository({ pool } = {}) {
  if (!pool || typeof pool.connect !== 'function') throw new TypeError('Portal delivery readiness requires a tenant API database pool.');

  return Object.freeze({
    async resolveChannelReadiness({ agencyId, provider, databaseResourceId } = {}) {
      if (!UUID.test(agencyId ?? '') || !PROVIDERS.has(provider)
        || !RESOURCE_ID.test(databaseResourceId ?? '') || databaseResourceId.includes('..')) {
        throw new TypeError('Portal delivery readiness request is invalid.');
      }
      let client;
      let transactionOpen = false;
      let discard = false;
      try {
        client = await pool.connect();
        if (!client || typeof client.query !== 'function' || typeof client.release !== 'function') throw new Error('unavailable');
        await client.query('BEGIN READ ONLY');
        transactionOpen = true;
        await client.query('SET LOCAL ROLE ocs_app');
        await client.query("SELECT set_config('ocs.agency_id',$1,true)", [agencyId.toLowerCase()]);
        const result = await client.query(
          'SELECT * FROM public.app_portal_delivery_channel_readiness($1,$2,$3)',
          [agencyId.toLowerCase(), provider, databaseResourceId],
        );
        if (!Array.isArray(result?.rows) || result.rows.length !== 1
          || typeof result.rows[0].channel_ready !== 'boolean'
          || !(result.rows[0].observed_at instanceof Date || typeof result.rows[0].observed_at === 'string')
          || !Number.isFinite(Date.parse(result.rows[0].observed_at))) throw new Error('unavailable');
        const { channel_ready: ready, observed_at: observedAt } = result.rows[0];
        await client.query('COMMIT');
        transactionOpen = false;
        return Object.freeze({
          agencyId: agencyId.toLowerCase(), provider, ready,
          observedAt: new Date(observedAt).toISOString(),
        });
      } catch {
        if (transactionOpen && client) {
          try { await client.query('ROLLBACK'); } catch { discard = true; }
        }
        throw new PortalDeliveryReadinessRepositoryError();
      } finally {
        try { client?.release(discard); } catch {}
      }
    },
  });
}
