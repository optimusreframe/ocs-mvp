const WORKER_ACTOR_ID = '00000000-0000-4000-8000-000000000021';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OUTCOMES = new Set(['accepted', 'provider_rejected', 'provider_retryable', 'provider_ambiguous']);

export class PortalDeliveryRepositoryError extends Error {
  constructor(code = 'PORTAL_DELIVERY_DATABASE_UNAVAILABLE') {
    super('Portal delivery repository operation failed.');
    this.name = 'PortalDeliveryRepositoryError';
    this.code = code;
  }
}

function safeCode(error) {
  if (error?.code === '42501') return 'PORTAL_DELIVERY_NOT_AUTHORIZED';
  if (error?.code === '40001' || error?.code === '40P01') return 'PORTAL_DELIVERY_CONFLICT';
  if (typeof error?.code === 'string' && /^08[A-Z0-9]{3}$/.test(error.code)) return 'PORTAL_DELIVERY_DATABASE_UNAVAILABLE';
  return 'PORTAL_DELIVERY_DATABASE_UNAVAILABLE';
}

/** Minimal same-database adapter for the NOLOGIN portal-delivery capability role. */
export function createPortalDeliveryWorkerRepository({ pool } = {}) {
  if (!pool || typeof pool.connect !== 'function') throw new TypeError('Portal delivery repository requires a database pool.');

  async function transact(agencyId, query) {
    if (!UUID.test(agencyId ?? '')) throw new TypeError('Portal delivery repository tenant is invalid.');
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
      throw new PortalDeliveryRepositoryError(safeCode(error));
    } finally {
      client.release(discardClient);
    }
  }

  return Object.freeze({
    async verifyIdentity({ agencyId }) {
      const row = await transact(agencyId, async (client) =>
        (await client.query('SELECT public.app_verify_portal_delivery_worker_identity($1) AS active', [agencyId])).rows[0] ?? null);
      if (typeof row?.active !== 'boolean') throw new PortalDeliveryRepositoryError('PORTAL_DELIVERY_IDENTITY_UNAVAILABLE');
      return row.active;
    },
    async listEncryptionKeyUsage({ agencyId }) {
      const rows = await transact(agencyId, async (client) =>
        (await client.query('SELECT * FROM public.app_portal_delivery_key_usage($1)', [agencyId])).rows);
      if (!Array.isArray(rows) || rows.some((row) => typeof row?.encryption_key_id !== 'string'
        || !/^[A-Za-z0-9._-]{1,32}$/.test(row.encryption_key_id)
        || typeof row.retained_ciphertexts !== 'string' || !/^\d{1,19}$/.test(row.retained_ciphertexts)
        || BigInt(row.retained_ciphertexts) < 1n)) {
        throw new PortalDeliveryRepositoryError('PORTAL_DELIVERY_KEY_USAGE_UNAVAILABLE');
      }
      return Object.freeze(rows.map((row) => Object.freeze({
        keyId: row.encryption_key_id,
        retainedCiphertexts: row.retained_ciphertexts,
      })));
    },
    async lease({ agencyId, leaseSeconds }) {
      if (!Number.isSafeInteger(leaseSeconds) || leaseSeconds < 30 || leaseSeconds > 900) {
        throw new RangeError('Portal delivery lease bounds are invalid.');
      }
      const row = await transact(agencyId, async (client) =>
        (await client.query('SELECT * FROM public.app_lease_portal_delivery($1,$2)', [agencyId, leaseSeconds])).rows[0] ?? null);
      if (!row) return null;
      return Object.freeze({
        intentId: row.intent_id,
        kind: row.kind,
        channel: row.channel,
        encryptionKeyId: row.encryption_key_id,
        nonce: row.encryption_nonce,
        tag: row.encryption_tag,
        ciphertext: row.encrypted_payload,
        attempt: row.attempt,
        leaseActorId: row.lease_actor_id,
        leaseToken: row.lease_token,
        leaseExpiresAt: row.lease_expires_at,
      });
    },
    async finish({ agencyId, intentId, leaseToken, outcome, providerReceipt = null } = {}) {
      if (!UUID.test(intentId ?? '') || !UUID.test(leaseToken ?? '') || !OUTCOMES.has(outcome)
        || (providerReceipt !== null && (typeof providerReceipt !== 'string' || providerReceipt.length > 200))) {
        throw new TypeError('Portal delivery completion input is invalid.');
      }
      const row = await transact(agencyId, async (client) =>
        (await client.query('SELECT * FROM public.app_finish_portal_delivery($1,$2,$3,$4,$5)',
          [agencyId, intentId, leaseToken, outcome, providerReceipt])).rows[0] ?? null);
      if (!row) throw new PortalDeliveryRepositoryError('PORTAL_DELIVERY_COMPLETION_UNCONFIRMED');
      return Object.freeze({
        intentId: row.intent_id,
        status: row.status,
        attempt: row.attempt,
        failureCode: row.failure_code,
        availableAt: row.available_at,
      });
    },
  });
}
