import { randomUUID, createHash } from 'node:crypto';

const leases = new WeakSet();
const JOB_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const UUID = /^[a-f0-9-]{36}$/;
const MAX_CAS_ATTEMPTS = 8;

function invalid() {
  throw new Error('Backup worker lease adapter is invalid or unavailable.');
}

function exactKeys(value, expected) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === [...expected].sort().join(',');
}

function encode(record) {
  return Buffer.from(JSON.stringify(record), 'utf8');
}

function leaseExpiry(timestamp, leaseMs) {
  if (!Number.isSafeInteger(timestamp) || timestamp < 1) invalid();
  const expiresAt = timestamp + leaseMs;
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= timestamp) invalid();
  return expiresAt;
}

function decode(object, jobId) {
  if (object === null) return { version: null, generation: 0, leaseId: null, ownerId: null, expiresAt: 0 };
  if (!exactKeys(object, ['body', 'sha256', 'version']) || !Buffer.isBuffer(object.body)
    || typeof object.version !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(object.version)
    || !/^[a-f0-9]{64}$/.test(object.sha256 ?? '')
    || createHash('sha256').update(object.body).digest('hex') !== object.sha256) invalid();
  let value;
  try { value = JSON.parse(object.body.toString('utf8')); } catch { invalid(); }
  if (!Buffer.from(JSON.stringify(value), 'utf8').equals(object.body)
    || !exactKeys(value, ['jobId', 'generation', 'leaseId', 'ownerId', 'expiresAt'])
    || value.jobId !== jobId || !Number.isSafeInteger(value.generation) || value.generation < 1
    || !Number.isSafeInteger(value.expiresAt) || value.expiresAt < 0
    || (value.leaseId !== null && !UUID.test(value.leaseId))
    || (value.ownerId !== null && !UUID.test(value.ownerId))
    || ((value.leaseId === null) !== (value.ownerId === null))
    || (value.ownerId === null && value.expiresAt !== 0)
    || (value.ownerId !== null && value.expiresAt < 1)) invalid();
  return { ...value, version: object.version };
}

/**
 * Create an operation lease over a durable CAS/serialization store. `runIfCurrent`
 * must hold the same cross-process serialization primitive used by lease writes for
 * the full duration of the callback, so a generation takeover cannot race a mutation.
 */
export function createBackupWorkerLeaseAdapter({ store, leaseMs, heartbeatMs, now = Date.now, ownerId = randomUUID } = {}) {
  if (!store || typeof store.read !== 'function' || typeof store.writeIfVersion !== 'function'
    || typeof store.runIfCurrent !== 'function'
    || !Number.isSafeInteger(leaseMs) || leaseMs < 300 || leaseMs > 300_000
    || !Number.isSafeInteger(heartbeatMs) || heartbeatMs < 100 || heartbeatMs > Math.floor(leaseMs / 3)
    || typeof now !== 'function' || typeof ownerId !== 'function') invalid();

  async function read(jobId) {
    let object;
    try { object = await store.read({ jobId }); } catch { invalid(); }
    return decode(object, jobId);
  }

  async function write(jobId, current, next) {
    let result;
    try {
      const body = encode(next);
      result = await store.writeIfVersion({
        jobId,
        expectedVersion: current.version,
        body,
        sha256: createHash('sha256').update(body).digest('hex'),
      });
    } catch { invalid(); }
    if (result !== true && result !== false) invalid();
    return result;
  }

  async function acquire(jobId, id) {
    for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt += 1) {
      const current = await read(jobId);
      const timestamp = now();
      if (!Number.isSafeInteger(timestamp) || timestamp < 1) invalid();
      if (current.ownerId && current.expiresAt > timestamp) return null;
      const next = {
        jobId,
        generation: current.generation + 1,
        leaseId: id,
        ownerId: ownerId(),
        expiresAt: leaseExpiry(timestamp, leaseMs),
      };
      if (!UUID.test(next.ownerId) || !Number.isSafeInteger(next.generation)) invalid();
      if (await write(jobId, current, next)) return { ...next, version: undefined };
    }
    return null;
  }

  async function assertCurrent(jobId, token) {
    const current = await read(jobId);
    const timestamp = now();
    if (!Number.isSafeInteger(timestamp) || timestamp < 1
      || current.generation !== token.generation || current.leaseId !== token.leaseId
      || current.ownerId !== token.ownerId || current.expiresAt <= timestamp) invalid();
  }

  async function heartbeat(jobId, token) {
    for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt += 1) {
      const current = await read(jobId);
      const timestamp = now();
      if (!Number.isSafeInteger(timestamp) || timestamp < 1
        || current.generation !== token.generation || current.leaseId !== token.leaseId
        || current.ownerId !== token.ownerId || current.expiresAt <= timestamp) invalid();
      const next = { ...current, version: undefined, expiresAt: leaseExpiry(timestamp, leaseMs) };
      if (await write(jobId, current, next)) return;
    }
    invalid();
  }

  async function release(jobId, token) {
    for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt += 1) {
      const current = await read(jobId);
      if (current.generation !== token.generation || current.leaseId !== token.leaseId || current.ownerId !== token.ownerId) return;
      const next = { jobId, generation: current.generation, leaseId: null, ownerId: null, expiresAt: 0 };
      if (await write(jobId, current, next)) return;
    }
  }

  const adapter = Object.freeze({
    async runExclusive({ jobId, mode }, run) {
      if (!JOB_ID.test(jobId ?? '') || !['backup', 'restore', 'retention'].includes(mode) || typeof run !== 'function') invalid();
      const leaseId = randomUUID();
      const token = await acquire(jobId, leaseId);
      if (!token) return null;
      let heartbeatInFlight;
      let heartbeatFailure;
      const interval = setInterval(() => {
        if (heartbeatInFlight || heartbeatFailure) return;
        heartbeatInFlight = heartbeat(jobId, token)
          .catch((error) => { heartbeatFailure = error; })
          .finally(() => { heartbeatInFlight = null; });
      }, heartbeatMs);
      interval.unref?.();
      const fence = Object.freeze({
        generation: token.generation,
        leaseId,
        async assertCurrent() {
          if (heartbeatFailure) invalid();
          await assertCurrent(jobId, token);
        },
        async heartbeat() {
          if (heartbeatFailure) invalid();
          await heartbeat(jobId, token);
        },
        async commit(action) {
          if (heartbeatFailure || typeof action !== 'function') invalid();
          try {
            return await store.runIfCurrent({
              jobId,
              generation: token.generation,
              leaseId: token.leaseId,
              ownerId: token.ownerId,
            }, async () => {
              await assertCurrent(jobId, token);
              return action();
            });
          } catch { invalid(); }
        },
      });
      if (heartbeatInFlight) await heartbeatInFlight;
      try {
        await fence.assertCurrent();
        const result = await run(fence);
        await fence.assertCurrent();
        return result;
      } finally {
        clearInterval(interval);
        if (heartbeatInFlight) await heartbeatInFlight;
        await release(jobId, token);
      }
    },
  });
  leases.add(adapter);
  return adapter;
}

export function assertBackupWorkerLeaseAdapter(adapter) {
  if (!leases.has(adapter)) invalid();
  return adapter;
}
