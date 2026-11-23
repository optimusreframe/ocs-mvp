import { assertAgencyScopedBackupRestoreCleanupReceipt, assertAgencyScopedBackupRestoreTarget } from './backup-restore-worker.js';
import { assertBackupRestoreTargetLease, renewBackupRestoreTargetLease } from './backup-restore-target-provider.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HANDLE = /^[A-Za-z0-9._:-]{1,128}$/;
const ledgers = new WeakSet();

function invalid() {
  throw new Error('Backup restore session ledger is invalid or unavailable.');
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === [...keys].sort().join(',');
}

function iso(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

function assertScope(scope) {
  if (!exactKeys(scope, ['agencyId', 'databaseResourceId', 'deploymentId']) || !UUID.test(scope.agencyId ?? '')
    || !UUID.test(scope.deploymentId ?? '')
    || !HANDLE.test(scope.databaseResourceId ?? '')) invalid();
}

/** Adapter boundary for a durable, idempotent ledger. This module selects no database or provider. */
export function createBackupRestoreSessionLedgerAdapter({ registerIntent, markPrepared, listExpired, markRemoved } = {}) {
  if ([registerIntent, markPrepared, listExpired, markRemoved].some((operation) => typeof operation !== 'function')) invalid();
  const ledger = Object.freeze({
    kind: 'backup-restore-session-ledger',
    async registerIntent(input) {
      if (!exactKeys(input, ['sessionId', 'agencyId', 'databaseResourceId', 'deploymentId', 'artifactId', 'expiresAt'])
        || !UUID.test(input.sessionId ?? '') || !UUID.test(input.agencyId ?? '') || !UUID.test(input.deploymentId ?? '') || !UUID.test(input.artifactId ?? '')
        || !HANDLE.test(input.databaseResourceId ?? '') || !iso(input.expiresAt)) invalid();
      let result;
      try { result = await registerIntent(Object.freeze({ ...input, agencyId: input.agencyId.toLowerCase() })); } catch { invalid(); }
      if (result !== true && result !== false) invalid();
      return result;
    },
    async markPrepared(input) {
      if (!exactKeys(input, ['sessionId', 'sessionHandle']) || !UUID.test(input.sessionId ?? '') || !HANDLE.test(input.sessionHandle ?? '')) invalid();
      let result;
      try { result = await markPrepared(input); } catch { invalid(); }
      if (result !== true) invalid();
      return true;
    },
    async listExpired(input) {
      if (!exactKeys(input, ['agencyId', 'databaseResourceId', 'deploymentId', 'now', 'limit']) || !UUID.test(input.agencyId ?? '')
        || !UUID.test(input.deploymentId ?? '')
        || !HANDLE.test(input.databaseResourceId ?? '') || !iso(input.now)
        || !Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 500) invalid();
      let rows;
      try { rows = await listExpired(Object.freeze({ ...input, agencyId: input.agencyId.toLowerCase() })); } catch { invalid(); }
      if (!Array.isArray(rows) || rows.length > input.limit) invalid();
      const seen = new Set();
      return Object.freeze(rows.map((row) => {
        if (!exactKeys(row, ['sessionId', 'agencyId', 'databaseResourceId', 'deploymentId', 'artifactId', 'sessionHandle', 'expiresAt'])
          || !UUID.test(row.sessionId ?? '') || !UUID.test(row.agencyId ?? '') || !UUID.test(row.deploymentId ?? '') || !UUID.test(row.artifactId ?? '')
          || !HANDLE.test(row.databaseResourceId ?? '')
          || (row.sessionHandle !== null && !HANDLE.test(row.sessionHandle ?? '')) || !iso(row.expiresAt)
          || row.agencyId.toLowerCase() !== input.agencyId.toLowerCase()
          || row.deploymentId.toLowerCase() !== input.deploymentId.toLowerCase()
          || row.databaseResourceId !== input.databaseResourceId || Date.parse(row.expiresAt) > Date.parse(input.now)
          || seen.has(row.sessionId)) invalid();
        seen.add(row.sessionId);
        return Object.freeze({ ...row, agencyId: row.agencyId.toLowerCase() });
      }));
    },
    async markRemoved(input) {
      if (!exactKeys(input, ['sessionId', 'removedAt']) || !UUID.test(input.sessionId ?? '') || !iso(input.removedAt)) invalid();
      let result;
      try { result = await markRemoved(input); } catch { invalid(); }
      if (result !== true) invalid();
      return true;
    },
  });
  ledgers.add(ledger);
  return ledger;
}

export function assertBackupRestoreSessionLedger(value) {
  if (!ledgers.has(value)) invalid();
  return value;
}

/** Reclaims expired scratch sessions after worker death; target cleanup must be idempotent by sessionId. */
export async function reconcileExpiredBackupRestoreSessions({ ledger, target, targetLease, scope, now = new Date().toISOString(), limit = 100, signal } = {}) {
  try { assertBackupRestoreSessionLedger(ledger); } catch { invalid(); }
  assertScope(scope);
  try { assertAgencyScopedBackupRestoreTarget(target, scope); } catch { invalid(); }
  if (targetLease !== undefined) {
    if (targetLease.target !== target) invalid();
    await renewBackupRestoreTargetLease(targetLease, scope);
  }
  let rows;
  try { rows = await ledger.listExpired({ ...scope, now, limit }); } catch { invalid(); }
  let examined = 0;
  let removed = 0;
  for (const row of rows) {
    if (signal?.aborted) break;
    examined += 1;
    if (targetLease !== undefined) await renewBackupRestoreTargetLease(targetLease, scope);
    let receipt;
    try { receipt = await target.cleanup({
      artifactId: row.artifactId, sessionId: row.sessionId,
      ...(row.sessionHandle ? { sessionHandle: row.sessionHandle } : {}),
    }); } catch (error) {
      if (error?.code === 'BACKUP_RESTORE_TARGET_LEASE_LOST') throw error;
      invalid();
    }
    try {
      assertAgencyScopedBackupRestoreCleanupReceipt(receipt, {
        artifactId: row.artifactId, sessionId: row.sessionId, scope,
      });
    } catch { invalid(); }
    if (targetLease !== undefined) assertBackupRestoreTargetLease(targetLease, scope);
    try { await ledger.markRemoved({ sessionId: row.sessionId, removedAt: now }); } catch { invalid(); }
    removed += 1;
  }
  return Object.freeze({ examined, removed });
}
