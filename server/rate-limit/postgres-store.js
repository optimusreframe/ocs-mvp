import { createHmac } from 'node:crypto';

const MAX_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_REQUESTS = 100_000;
const MAX_BACKOFF_MS = 30 * 24 * 60 * 60 * 1000;

function validateWindow(timeWindow, max) {
  if (!Number.isSafeInteger(timeWindow) || timeWindow < 1 || timeWindow > MAX_WINDOW_MS) {
    throw new Error('Rate-limit windows must be between 1 ms and 7 days.');
  }
  if (!Number.isSafeInteger(max) || max < 1 || max > MAX_REQUESTS) {
    throw new Error('Rate-limit request caps must be between 1 and 100000.');
  }
}

/**
 * Create an @fastify/rate-limit store backed by a shared PostgreSQL database.
 * `keySecret` is the compatibility mode for a single legacy key. `keySecretRing`
 * writes one HMAC bucket per retained key version, allowing old/new instances to
 * coordinate during a staged rotation. The database stores digests, key IDs,
 * counters, and expiry timestamps, never raw remote keys.
 */
function buildPostgresRateLimitStore({ database, keySecret, keySecretRing, allowLegacyRetirement = false }) {
  if (!database || typeof database.query !== 'function') throw new TypeError('A PostgreSQL query client is required.');
  if ((keySecret === undefined) === (keySecretRing === undefined)) throw new TypeError('Configure exactly one rate-limit key or keyring.');
  let keyVersions;
  if (keySecretRing !== undefined) {
    if (!keySecretRing || !/^[A-Za-z0-9._-]{1,32}$/.test(keySecretRing.activeKeyId ?? '')
      || !(keySecretRing.keys instanceof Map) || keySecretRing.keys.size < 1 || keySecretRing.keys.size > 8
      || !keySecretRing.keys.has(keySecretRing.activeKeyId)) throw new TypeError('A bounded rate-limit HMAC key ring is required.');
    if (typeof allowLegacyRetirement !== 'boolean' || (!keySecretRing.keys.has('legacy') && !allowLegacyRetirement)) throw new TypeError('Retiring the legacy rate-limit key requires an explicit usage review.');
    keyVersions = [...keySecretRing.keys.entries()].map(([keyVersion, secret]) => {
      if (!/^[A-Za-z0-9._-]{1,32}$/.test(keyVersion) || !Buffer.isBuffer(secret) || secret.length !== 32) throw new TypeError('Rate-limit key ring entries must use versioned 32-byte keys.');
      return { keyVersion, secret: Buffer.from(secret) };
    }).sort((left, right) => left.keyVersion.localeCompare(right.keyVersion));
    if (new Set(keyVersions.map(({ secret }) => secret.toString('hex'))).size !== keyVersions.length) throw new TypeError('Rate-limit key ring entries must contain distinct key material.');
  } else {
    if (!Buffer.isBuffer(keySecret) || keySecret.length < 32) throw new TypeError('A shared rate-limit HMAC key of at least 32 bytes is required.');
    keyVersions = [{ keyVersion: 'legacy', secret: Buffer.from(keySecret) }];
  }

  return class PostgresRateLimitStore {
    constructor(options = {}, routeScope = '') {
      this.database = database;
      this.continueExceeding = options.continueExceeding === true;
      this.exponentialBackoff = options.exponentialBackoff === true;
      this.routeScope = routeScope;
    }

    incr(key, callback, timeWindow, max) {
      let bucketKeys;
      try {
        validateWindow(timeWindow, max);
        if (typeof key !== 'string' && typeof key !== 'number') throw new TypeError('Rate-limit key must be text or a number.');
        bucketKeys = keyVersions.map(({ keyVersion, secret }) => ({
          keyVersion,
          bucketKey: createHmac('sha256', secret).update(this.routeScope).update('\0').update(String(key)).digest(),
        }));
        if (new Set(bucketKeys.map(({ bucketKey }) => bucketKey.toString('hex'))).size !== bucketKeys.length) throw new TypeError('Rate-limit key versions produced duplicate bucket identifiers.');
      } catch (error) {
        callback(error);
        return;
      }

      this.database.query(`WITH clock AS (SELECT clock_timestamp() AS now),
        input AS (
          SELECT key_version,bucket_key
          FROM unnest($1::text[],$2::bytea[]) AS candidate(key_version,bucket_key)
          ORDER BY key_version,bucket_key
        ), upserted AS (
          INSERT INTO ocs_rate_limit_windows AS existing(key_version,bucket_key,request_count,expires_at)
          SELECT input.key_version,input.bucket_key,1,clock.now + ($3::double precision * interval '1 millisecond')
          FROM input CROSS JOIN clock ORDER BY input.key_version,input.bucket_key
          ON CONFLICT(bucket_key) DO UPDATE SET
            key_version=EXCLUDED.key_version,
            request_count=CASE WHEN existing.expires_at <= (SELECT now FROM clock) THEN 1 ELSE existing.request_count + 1 END,
            expires_at=CASE
              WHEN existing.expires_at <= (SELECT now FROM clock)
                THEN (SELECT now FROM clock) + ($3::double precision * interval '1 millisecond')
              WHEN $5::boolean AND existing.request_count + 1 > $4::integer
                THEN (SELECT now FROM clock) + ($3::double precision * interval '1 millisecond')
              WHEN $6::boolean AND existing.request_count + 1 > $4::integer
                THEN (SELECT now FROM clock) + (LEAST($3::numeric * power(2::numeric, LEAST(existing.request_count - $4::integer,30)), $7::numeric) * interval '1 millisecond')
              ELSE existing.expires_at
            END
          RETURNING request_count,expires_at,(SELECT now FROM clock) AS now
        )
        SELECT max(request_count) AS request_count,max(expires_at) AS expires_at,max(now) AS now FROM upserted`,
      [bucketKeys.map(({ keyVersion }) => keyVersion), bucketKeys.map(({ bucketKey }) => bucketKey), timeWindow, max, this.continueExceeding, this.exponentialBackoff, MAX_BACKOFF_MS])
        .then((result) => {
          const row = result.rows[0];
          if (!row) throw new Error('The shared rate-limit store returned no counter.');
          callback(null, {
            current: Number(row.request_count),
            ttl: Math.max(0, Math.ceil((Date.parse(row.expires_at) - Date.parse(row.now)))),
          });
        })
        .catch((error) => callback(error));
    }

    child(routeOptions) {
      const route = routeOptions?.routeInfo;
      const scope = route && typeof route.method === 'string' && typeof route.url === 'string'
        ? `${route.method.toUpperCase()} ${route.url}`
        : '';
      return new PostgresRateLimitStore(routeOptions, `${this.routeScope}${scope}\0`);
    }
  };
}

export function createPostgresRateLimitStore(options) {
  return buildPostgresRateLimitStore({ ...options, allowLegacyRetirement: false });
}

export async function purgeExpiredPostgresRateLimitWindows({ database, batchSize = 500, signal } = {}) {
  if (!database || typeof database.query !== 'function') throw new TypeError('A PostgreSQL query client is required.');
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 5000) throw new RangeError('Rate-limit cleanup batch size must be between 1 and 5000.');
  let total = 0;
  while (true) {
    if (signal?.aborted) return total;
    const result = await database.query(`WITH expired AS (
      SELECT bucket_key FROM ocs_rate_limit_windows WHERE expires_at <= clock_timestamp()
      ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED
    ) DELETE FROM ocs_rate_limit_windows AS windows USING expired
      WHERE windows.bucket_key=expired.bucket_key`, [batchSize]);
    const removed = result.rowCount ?? 0;
    if (!Number.isSafeInteger(removed) || removed < 0 || removed > batchSize
      || !Number.isSafeInteger(total + removed)) {
      throw new Error('Rate-limit cleanup returned an invalid row count.');
    }
    total += removed;
    if (removed < batchSize) return total;
  }
}

/** Count live rows for one key version before an operator considers pruning it. */
export async function countActivePostgresRateLimitWindowsForKeyVersion({ database, keyVersion } = {}) {
  if (!database || typeof database.query !== 'function') throw new TypeError('A PostgreSQL query client is required.');
  if (typeof keyVersion !== 'string' || !/^[A-Za-z0-9._-]{1,32}$/.test(keyVersion)) throw new TypeError('A valid rate-limit key version is required.');
  const result = await database.query('SELECT count(*)::bigint AS active_count FROM ocs_rate_limit_windows WHERE key_version=$1 AND expires_at>clock_timestamp()', [keyVersion]);
  const count = Number(result.rows[0]?.active_count);
  if (!Number.isSafeInteger(count) || count < 0) throw new Error('Rate-limit key usage count is invalid.');
  return count;
}

/** Create a keyring-only store only after PostgreSQL has atomically retired a version. */
export async function createPostgresRateLimitStoreAfterKeyRetirement({ database, keySecretRing, retiredKeyId } = {}) {
  if (!database || typeof database.query !== 'function') throw new TypeError('A PostgreSQL query client is required.');
  if (typeof retiredKeyId !== 'string' || !/^[A-Za-z0-9._-]{1,32}$/.test(retiredKeyId)) throw new TypeError('A valid retired rate-limit key version is required.');
  if (!keySecretRing || !(keySecretRing.keys instanceof Map) || keySecretRing.keys.has(retiredKeyId)) throw new TypeError('The retired key version must be absent from the active keyring.');
  const result = await database.query('SELECT app_is_rate_limit_key_retired($1) AS retired', [retiredKeyId]);
  if (result.rows[0]?.retired !== true) throw new Error('Rate-limit key version has not been retired in PostgreSQL.');
  return buildPostgresRateLimitStore({ database, keySecretRing, allowLegacyRetirement: true });
}

/** Create a keyring-only store only after PostgreSQL has atomically retired legacy. */
export async function createPostgresRateLimitStoreAfterLegacyRetirement(options = {}) {
  return createPostgresRateLimitStoreAfterKeyRetirement({ ...options, retiredKeyId: 'legacy' });
}
