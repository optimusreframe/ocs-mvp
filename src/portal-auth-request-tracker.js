export function createPortalAuthRequestTracker() {
  const pending = new Set();

  return Object.freeze({
    run(operation) {
      if (typeof operation !== 'function') throw new TypeError('A portal auth operation is required.');
      const request = Promise.resolve().then(operation);
      pending.add(request);
      return request.finally(() => pending.delete(request));
    },

    async drain() {
      while (pending.size) await Promise.allSettled([...pending]);
    },

    get pendingCount() {
      return pending.size;
    },
  });
}
