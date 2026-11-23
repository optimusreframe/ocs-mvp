export function createPortalRequestAttemptStore({ createKey = () => globalThis.crypto.randomUUID() } = {}) {
  let current = null;

  return Object.freeze({
    get(claimId, payload) {
      const fingerprint = JSON.stringify({
        claimId: String(claimId),
        payload: Object.fromEntries(Object.entries(payload).sort(([left], [right]) => left.localeCompare(right))),
      });
      if (!current || current.fingerprint !== fingerprint) {
        current = { fingerprint, idempotencyKey: createKey() };
      }
      return current.idempotencyKey;
    },
    clear() {
      current = null;
    },
  });
}
