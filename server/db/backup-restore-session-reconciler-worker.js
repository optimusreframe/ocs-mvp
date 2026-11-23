import { setTimeout as delay } from 'node:timers/promises';
import { assertAgencyScopedBackupRestoreTarget } from './backup-restore-worker.js';
import { assertBackupRestoreSessionLedger, reconcileExpiredBackupRestoreSessions } from './backup-restore-session-ledger.js';
import { safeOperationalErrorCode } from '../safe-operational-error.js';
import { assertBackupRestoreTargetLease, renewBackupRestoreTargetLease } from './backup-restore-target-provider.js';

const MAX_BATCH_SIZE = 500;
const MIN_INTERVAL_MS = 1_000;
const MAX_INTERVAL_MS = 86_400_000;

function invalid() {
  throw new Error('Backup restore reconciliation worker configuration is invalid or unavailable.');
}

/** Run bounded, agency-scoped cleanup cycles until shutdown, reporting only safe counters and error codes. */
export async function runBackupRestoreSessionReconcilerWorker({
  ledger, target, targetLease, scope, signal, intervalMs = 60_000, batchSize = 100,
  now = Date.now, onResult = () => {}, onError = () => {},
} = {}) {
  if (!signal || typeof signal.aborted !== 'boolean' || typeof signal.addEventListener !== 'function'
    || typeof now !== 'function' || typeof onResult !== 'function' || typeof onError !== 'function'
    || !Number.isSafeInteger(intervalMs) || intervalMs < MIN_INTERVAL_MS || intervalMs > MAX_INTERVAL_MS
    || !Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH_SIZE) invalid();
  try { assertBackupRestoreSessionLedger(ledger); assertAgencyScopedBackupRestoreTarget(target, scope); } catch { invalid(); }
  if (targetLease !== undefined) {
    if (targetLease.target !== target) invalid();
    assertBackupRestoreTargetLease(targetLease, scope);
  }
  if (signal.aborted) return Object.freeze({ status: 'stopped', examined: 0, removed: 0 });

  let examined = 0;
  let removed = 0;
  while (!signal.aborted) {
    const cycleStartedAt = performance.now();
    let cycle;
    try {
      const timestamp = now();
      if (!Number.isSafeInteger(timestamp) || timestamp < 0) invalid();
      cycle = await reconcileExpiredBackupRestoreSessions({
        ledger, target, targetLease, scope, now: new Date(timestamp).toISOString(), limit: batchSize, signal,
      });
      examined += cycle.examined;
      removed += cycle.removed;
      onResult(Object.freeze({ status: signal.aborted ? 'stopped' : 'completed', ...cycle,
        durationMs: Math.max(0, Math.round(performance.now() - cycleStartedAt)) }));
    } catch (error) {
      if (error?.code === 'BACKUP_RESTORE_TARGET_LEASE_LOST') throw error;
      onError(Object.freeze({ status: signal.aborted ? 'stopped' : 'failed', code: safeOperationalErrorCode(error),
        durationMs: Math.max(0, Math.round(performance.now() - cycleStartedAt)) }));
    }
    if (signal.aborted) break;
    if (cycle?.examined === batchSize) continue;
    let remaining = intervalMs;
    while (remaining > 0 && !signal.aborted) {
      const heartbeatMs = targetLease === undefined ? remaining : Math.max(100, Math.floor(targetLease.leaseDurationMs / 3));
      const waitMs = Math.min(remaining, heartbeatMs);
      try { await delay(waitMs, undefined, { signal }); }
      catch (error) {
        if (error?.name === 'AbortError') break;
        onError(Object.freeze({ status: 'failed', code: safeOperationalErrorCode(error), durationMs: Math.max(0, Math.round(performance.now() - cycleStartedAt)) }));
        break;
      }
      remaining -= waitMs;
      if (remaining > 0 && !signal.aborted && targetLease !== undefined) {
        try { await renewBackupRestoreTargetLease(targetLease, scope); }
        catch (error) {
          if (error?.code === 'BACKUP_RESTORE_TARGET_LEASE_LOST') throw error;
          const leaseLost = new Error('Backup restore target lease is no longer current.');
          leaseLost.code = 'BACKUP_RESTORE_TARGET_LEASE_LOST';
          throw leaseLost;
        }
      }
    }
  }
  return Object.freeze({ status: 'stopped', examined, removed });
}
