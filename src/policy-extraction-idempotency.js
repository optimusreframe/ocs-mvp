function scopeKey(scope, prefix) {
  return `${prefix}${JSON.stringify(scope)}`;
}

export function createPolicyExtractionIdempotencyStore({ createKey = () => globalThis.crypto.randomUUID(), prefix = 'ocs:policy-extraction-job:v1:' } = {}) {
  if (typeof prefix !== 'string' || !/^[a-z0-9:._-]{1,100}$/i.test(prefix)) throw new TypeError('Policy extraction idempotency prefix is invalid.');
  const keys = new Map();

  return Object.freeze({
    get(scope, storage) {
      const key = scopeKey(scope, prefix);
      if (keys.has(key)) return keys.get(key);
      try {
        const stored = storage?.getItem(key);
        if (stored) {
          keys.set(key, stored);
          return stored;
        }
      } catch {
        // The in-memory value below keeps retries stable when browser storage is unavailable.
      }
      const created = createKey();
      keys.set(key, created);
      try { storage?.setItem(key, created); } catch {}
      return created;
    },
    clear(scope, storage) {
      const key = scopeKey(scope, prefix);
      keys.delete(key);
      try { storage?.removeItem(key); } catch {}
    },
  });
}
