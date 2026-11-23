function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
}

function fingerprint(payload) {
  return JSON.stringify(stableValue(payload));
}

export function createClientCreateAttemptStore({ createKey = () => globalThis.crypto.randomUUID() } = {}) {
  const attempts = new Map();

  return Object.freeze({
    get(payload) {
      const id = fingerprint(payload);
      if (!attempts.has(id)) attempts.set(id, createKey());
      return attempts.get(id);
    },
    clear(payload) {
      attempts.delete(fingerprint(payload));
    },
    clearAll() {
      attempts.clear();
    },
  });
}
