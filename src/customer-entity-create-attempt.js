function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
}

function attemptFingerprint(scope, payload) {
  return JSON.stringify({ scope: stableValue(scope), payload: stableValue(payload) });
}

export function createCustomerEntityCreateAttemptStore({ createKey = () => globalThis.crypto.randomUUID() } = {}) {
  const attempts = new Map();

  return Object.freeze({
    get(scope, payload) {
      const fingerprint = attemptFingerprint(scope, payload);
      if (!attempts.has(fingerprint)) attempts.set(fingerprint, createKey());
      return attempts.get(fingerprint);
    },
    clear(scope, payload) {
      attempts.delete(attemptFingerprint(scope, payload));
    },
    clearAll() {
      attempts.clear();
    },
  });
}
