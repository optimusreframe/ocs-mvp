const providers = new WeakSet();
const leases = new WeakMap();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function invalid() {
  throw new Error('Backup restore session pool provider is invalid or unavailable.');
}

function validScope(scope) {
  return scope && typeof scope === 'object' && !Array.isArray(scope)
    && Object.keys(scope).sort().join(',') === 'agencyId,deploymentId'
    && UUID.test(scope.agencyId ?? '') && UUID.test(scope.deploymentId ?? '');
}

/** Opens a control-plane pool through a statically injected authority and binds its lease to one deployment. */
export function createBackupRestoreSessionPoolProviderAdapter({ openControlPlanePool } = {}) {
  if (typeof openControlPlanePool !== 'function') invalid();
  const provider = Object.freeze({
    kind: 'ocs-backup-restore-session-pool-provider',
    async open({ scope } = {}) {
      if (!validScope(scope)) invalid();
      const normalizedScope = Object.freeze({ agencyId: scope.agencyId.toLowerCase(), deploymentId: scope.deploymentId.toLowerCase() });
      let opened;
      try { opened = await openControlPlanePool(Object.freeze({ scope: normalizedScope })); } catch { invalid(); }
      if (!opened || typeof opened !== 'object' || Array.isArray(opened)
        || Object.keys(opened).sort().join(',') !== 'close,pool'
        || !opened.pool || typeof opened.pool.query !== 'function' || typeof opened.close !== 'function') {
        try { if (typeof opened?.close === 'function') await opened.close(); } catch {}
        invalid();
      }
      let closed = false;
      let closePromise;
      const lease = Object.freeze({
        kind: 'ocs-backup-restore-session-pool-lease', scope: normalizedScope, pool: opened.pool,
        async close() {
          if (closed) return;
          if (closePromise) return closePromise;
          closePromise = (async () => {
            try { await opened.close(); closed = true; } catch { invalid(); }
            finally { if (!closed) closePromise = undefined; }
          })();
          return closePromise;
        },
      });
      leases.set(lease, { scope: normalizedScope, isClosed: () => closed });
      return lease;
    },
  });
  providers.add(provider);
  return provider;
}

export function assertBackupRestoreSessionPoolProvider(value) {
  if (!providers.has(value)) invalid();
  return value;
}

export function assertBackupRestoreSessionPoolLease(value, scope) {
  const state = leases.get(value);
  if (!state || state.isClosed() || !validScope(scope)
    || state.scope.agencyId !== scope.agencyId.toLowerCase()
    || state.scope.deploymentId !== scope.deploymentId.toLowerCase()) invalid();
  return value;
}
