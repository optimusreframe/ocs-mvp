import { fail } from './errors.js';

export const IMPORT_CHECKPOINT_MAX_RETRIES = 3;
export const IMPORT_CHECKPOINT_MAX_TTL_MS = 24 * 60 * 60 * 1000;
const SOURCES = new Set(['ClaimWizard', 'Airtable', 'Google Sheets']);
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function validDate(value) {
  const time = typeof value === 'string' || value instanceof Date ? new Date(value).getTime() : NaN;
  return Number.isFinite(time) ? time : null;
}

function validateScope({ agencyId, source }) {
  if (typeof agencyId !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(agencyId) || !SOURCES.has(source)) fail('invalid_import_checkpoint_scope', 'An agency and supported synthetic source are required.');
}

function validateVersion(expectedVersion) {
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) fail('invalid_import_checkpoint_version', 'An expected checkpoint version is required.');
}

function validateToken(value, name) {
  if (typeof value !== 'string' || !TOKEN.test(value)) fail('invalid_import_checkpoint_token', `${name} must be a bounded opaque token.`);
}

function validateState(checkpoint, { agencyId, source }) {
  validateScope({ agencyId, source });
  if (!checkpoint || checkpoint.agencyId !== agencyId || checkpoint.source !== source) fail('import_checkpoint_scope_mismatch', 'The checkpoint belongs to another agency or source.');
  if (!Number.isInteger(checkpoint.version) || checkpoint.version < 1 || !['ready', 'paused', 'expired'].includes(checkpoint.status)) fail('invalid_import_checkpoint_state', 'The checkpoint state is invalid.');
  validateToken(checkpoint.cursor, 'Cursor');
  const expiresAt = validDate(checkpoint.cursorExpiresAt);
  if (expiresAt === null) fail('invalid_import_checkpoint_state', 'The checkpoint cursor expiry is invalid.');
  return expiresAt;
}

function expiryFor(cursorExpiresAt, now) {
  const nowMs = validDate(now);
  const expiryMs = validDate(cursorExpiresAt);
  if (nowMs === null || expiryMs === null || expiryMs <= nowMs || expiryMs - nowMs > IMPORT_CHECKPOINT_MAX_TTL_MS) fail('invalid_import_checkpoint_expiry', 'Cursor expiry must be in the future and within 24 hours.');
  return new Date(expiryMs).toISOString();
}

export function createImportSyncCheckpoint({ agencyId, source, cursor, cursorExpiresAt, now = new Date() } = {}) {
  validateScope({ agencyId, source });
  validateToken(cursor, 'Cursor');
  const nowMs = validDate(now);
  if (nowMs === null) fail('invalid_import_checkpoint_time', 'Checkpoint time is invalid.');
  return { agencyId, source, status: 'ready', cursor, cursorExpiresAt: expiryFor(cursorExpiresAt, now), version: 1, pageCount: 0, consecutiveFailures: 0, retryExhausted: false, nextRetryAt: null, lastPageKey: null, lastConsumedCursor: null, updatedAt: new Date(nowMs).toISOString(), externalServices: false };
}

export function advanceImportSyncCheckpoint({ checkpoint, agencyId, source, expectedVersion, consumedCursor, pageKey, nextCursor, nextCursorExpiresAt, pageReview, now = new Date() } = {}) {
  const expiresAt = validateState(checkpoint, { agencyId, source });
  validateVersion(expectedVersion);
  validateToken(consumedCursor, 'Consumed cursor');
  validateToken(pageKey, 'Page idempotency key');
  validateToken(nextCursor, 'Next cursor');
  const nowMs = validDate(now);
  if (nowMs === null) fail('invalid_import_checkpoint_time', 'Checkpoint time is invalid.');
  if (checkpoint.lastPageKey === pageKey && checkpoint.lastConsumedCursor === consumedCursor) return { checkpoint, replayed: true };
  if (checkpoint.version !== expectedVersion) fail('import_checkpoint_version_conflict', 'The checkpoint changed; reload it before continuing.', 409);
  if (checkpoint.status !== 'ready') fail('import_checkpoint_not_ready', 'A paused or expired checkpoint cannot advance.');
  if (expiresAt <= nowMs) fail('import_checkpoint_expired', 'The source cursor expired; pause and reinitialize the synthetic run.');
  if (checkpoint.nextRetryAt && validDate(checkpoint.nextRetryAt) > nowMs) fail('import_checkpoint_backoff', 'The current source page is still in bounded retry backoff.');
  if (checkpoint.cursor !== consumedCursor) fail('import_checkpoint_cursor_conflict', 'The consumed cursor is stale or does not match this checkpoint.', 409);
  if (!pageReview || pageReview.agencyId !== agencyId || pageReview.source !== source || pageReview.cursor !== consumedCursor
    || pageReview.checkpointVersion !== expectedVersion || pageReview.status !== 'ready_to_advance') {
    fail('import_checkpoint_review_required', 'Resolve every required field in the current page review before advancing.', 409);
  }
  const nextExpiry = expiryFor(nextCursorExpiresAt, now);
  return {
    checkpoint: { ...checkpoint, cursor: nextCursor, cursorExpiresAt: nextExpiry, version: checkpoint.version + 1, pageCount: checkpoint.pageCount + 1, consecutiveFailures: 0, nextRetryAt: null, lastPageKey: pageKey, lastConsumedCursor: consumedCursor, updatedAt: new Date(nowMs).toISOString() },
    replayed: false,
  };
}

export function recordImportSyncPageFailure({ checkpoint, agencyId, source, expectedVersion, pageKey, now = new Date() } = {}) {
  const expiresAt = validateState(checkpoint, { agencyId, source });
  validateVersion(expectedVersion);
  validateToken(pageKey, 'Page idempotency key');
  const nowMs = validDate(now);
  if (nowMs === null) fail('invalid_import_checkpoint_time', 'Checkpoint time is invalid.');
  if (checkpoint.version !== expectedVersion) fail('import_checkpoint_version_conflict', 'The checkpoint changed; reload it before continuing.', 409);
  if (checkpoint.status !== 'ready') fail('import_checkpoint_not_ready', 'A paused or expired checkpoint cannot retry.');
  if (expiresAt <= nowMs) return { checkpoint: { ...checkpoint, status: 'expired', version: checkpoint.version + 1, nextRetryAt: null, updatedAt: new Date(nowMs).toISOString() }, exhausted: true };
  if (checkpoint.consecutiveFailures > 0 && checkpoint.lastPageKey !== pageKey) fail('import_checkpoint_retry_key_conflict', 'A failed source page must keep the same idempotency key until it advances.', 409);
  if (checkpoint.lastPageKey === pageKey && checkpoint.nextRetryAt && validDate(checkpoint.nextRetryAt) > nowMs) return { checkpoint, replayed: true, exhausted: false };
  const consecutiveFailures = checkpoint.consecutiveFailures + 1;
  const exhausted = consecutiveFailures >= IMPORT_CHECKPOINT_MAX_RETRIES;
  const backoffMs = Math.min(60_000 * (2 ** (consecutiveFailures - 1)), 15 * 60_000);
  return { checkpoint: { ...checkpoint, status: exhausted ? 'paused' : 'ready', version: checkpoint.version + 1, consecutiveFailures, retryExhausted: exhausted, lastPageKey: pageKey, nextRetryAt: exhausted ? null : new Date(nowMs + backoffMs).toISOString(), updatedAt: new Date(nowMs).toISOString() }, replayed: false, exhausted };
}

export function setImportSyncCheckpointPaused({ checkpoint, agencyId, source, expectedVersion, paused, now = new Date() } = {}) {
  validateState(checkpoint, { agencyId, source });
  validateVersion(expectedVersion);
  const nowMs = validDate(now);
  if (nowMs === null || typeof paused !== 'boolean') fail('invalid_import_checkpoint_state', 'Pause decision and checkpoint time are required.');
  if (checkpoint.version !== expectedVersion) fail('import_checkpoint_version_conflict', 'The checkpoint changed; reload it before continuing.', 409);
  if (checkpoint.status === 'expired' || checkpoint.status === 'paused' && paused || checkpoint.status === 'ready' && !paused) fail('import_checkpoint_invalid_transition', 'The checkpoint cannot make that pause transition.');
  if (!paused && checkpoint.retryExhausted) fail('import_checkpoint_retries_exhausted', 'Retries are exhausted; create a new checkpoint before resuming.');
  if (!paused && validDate(checkpoint.cursorExpiresAt) <= nowMs) fail('import_checkpoint_expired', 'An expired source cursor cannot resume.');
  return { ...checkpoint, status: paused ? 'paused' : 'ready', version: checkpoint.version + 1, updatedAt: new Date(nowMs).toISOString() };
}

export function expireImportSyncCheckpoint({ checkpoint, agencyId, source, expectedVersion, now = new Date() } = {}) {
  const expiresAt = validateState(checkpoint, { agencyId, source });
  validateVersion(expectedVersion);
  const nowMs = validDate(now);
  if (nowMs === null) fail('invalid_import_checkpoint_time', 'Checkpoint time is invalid.');
  if (checkpoint.version !== expectedVersion) fail('import_checkpoint_version_conflict', 'The checkpoint changed; reload it before continuing.', 409);
  if (checkpoint.status === 'expired') return { checkpoint, replayed: true };
  if (expiresAt > nowMs) fail('import_checkpoint_not_expired', 'The source cursor is still valid.');
  return { checkpoint: { ...checkpoint, status: 'expired', version: checkpoint.version + 1, nextRetryAt: null, updatedAt: new Date(nowMs).toISOString() }, replayed: false };
}

export function restartImportSyncCheckpoint({ checkpoint, agencyId, source, expectedVersion, cursor, cursorExpiresAt, now = new Date() } = {}) {
  validateState(checkpoint, { agencyId, source });
  validateVersion(expectedVersion);
  const nowMs = validDate(now);
  if (nowMs === null) fail('invalid_import_checkpoint_time', 'Checkpoint time is invalid.');
  if (checkpoint.version !== expectedVersion) fail('import_checkpoint_version_conflict', 'The checkpoint changed; reload it before continuing.', 409);
  if (checkpoint.status !== 'expired' && !(checkpoint.status === 'paused' && checkpoint.retryExhausted)) fail('import_checkpoint_restart_not_allowed', 'Only an expired or retry-exhausted checkpoint can restart.', 409);
  validateToken(cursor, 'Cursor');
  return { ...createImportSyncCheckpoint({ agencyId, source, cursor, cursorExpiresAt, now }), version: checkpoint.version + 1, pageCount: 0 };
}
