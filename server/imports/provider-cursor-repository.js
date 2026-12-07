import { isClosedClaimWizardHead } from './claimwizard-export-coverage.js';
import {
  decryptProviderCursor,
  encryptProviderCursor,
  providerCursorEnvelopeKeyId,
} from './provider-cursor-envelope.js';

const SOURCES = new Set(['ClaimWizard', 'Airtable', 'Google Sheets']);
const SOURCE_STATUSES = new Set(['ready', 'source_changed']);
const ATTEMPT_RESULTS = new Set(['succeeded', 'source_changed', 'failed']);
const MAX_TTL_MS = 24 * 60 * 60 * 1000;
const AGENCY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function invalid(message = 'Provider checkpoint operation is invalid.') {
  throw new Error(message);
}

function scope({ agencyId, source }) {
  if (!AGENCY_UUID.test(agencyId ?? '') || !SOURCES.has(source)) invalid('Provider checkpoint scope is invalid.');
  return { agencyId: agencyId.toLowerCase(), source };
}

function validExpiry(cursorExpiresAt, now) {
  const expiry = new Date(cursorExpiresAt).getTime();
  const current = new Date(now).getTime();
  if (!Number.isFinite(expiry) || !Number.isFinite(current) || expiry <= current || expiry - current > MAX_TTL_MS) {
    invalid('Provider checkpoint expiry must be in the next 24 hours.');
  }
  return new Date(expiry).toISOString();
}

function assertDatabase(database) {
  if (!database || typeof database.query !== 'function') invalid('Provider checkpoint storage is unavailable.');
  return database;
}

/** Persists only a bounded tenant/source status; never accepts provider details. */
export async function recordProviderImportSourceStatus({ database, agencyId, source, status, checkpointVersion, snapshotGeneration, now = new Date() } = {}) {
  const db = assertDatabase(database);
  const scoped = scope({ agencyId, source });
  const current = new Date(now);
  if (!SOURCE_STATUSES.has(status) || !Number.isFinite(current.getTime())
    || !Number.isSafeInteger(checkpointVersion) || checkpointVersion < 1
    || !Number.isSafeInteger(snapshotGeneration) || snapshotGeneration < 1) invalid('Provider source status is invalid.');
  const result = await db.query(`INSERT INTO public.provider_import_source_status
      (agency_id,source,status,source_changed_at,checkpoint_version,snapshot_generation,updated_at)
    VALUES($1,$2,$3,CASE WHEN $3='source_changed' THEN $4::timestamptz ELSE NULL END,$5,$6,$4)
    ON CONFLICT (agency_id,source) DO UPDATE SET
      status=EXCLUDED.status,
      source_changed_at=CASE WHEN EXCLUDED.status='source_changed'
        THEN EXCLUDED.updated_at ELSE provider_import_source_status.source_changed_at END,
      checkpoint_version=EXCLUDED.checkpoint_version,
      snapshot_generation=EXCLUDED.snapshot_generation,
      updated_at=EXCLUDED.updated_at
    WHERE (provider_import_source_status.snapshot_generation,provider_import_source_status.checkpoint_version)
      <= (EXCLUDED.snapshot_generation,EXCLUDED.checkpoint_version)
    RETURNING agency_id AS "agencyId",source,status,source_changed_at AS "sourceChangedAt",
      checkpoint_version AS "checkpointVersion",snapshot_generation AS "snapshotGeneration",updated_at AS "updatedAt"`,
  [scoped.agencyId, scoped.source, status, current.toISOString(), checkpointVersion, snapshotGeneration]);
  const row = result.rows?.[0];
  if (!row || row.agencyId !== scoped.agencyId || row.source !== scoped.source || row.status !== status
    || row.checkpointVersion !== checkpointVersion || row.snapshotGeneration !== snapshotGeneration
    || !Number.isFinite(new Date(row.updatedAt).getTime())) invalid('Provider source status could not be recorded.');
  return Object.freeze({
    agencyId: row.agencyId,
    source: row.source,
    status: row.status,
    sourceChangedAt: row.sourceChangedAt ? new Date(row.sourceChangedAt).toISOString() : null,
    checkpointVersion: row.checkpointVersion,
    snapshotGeneration: row.snapshotGeneration,
    updatedAt: new Date(row.updatedAt).toISOString(),
  });
}

/** Starts a bounded worker attempt tied to the current checkpoint generation. */
export async function beginProviderImportAttempt({ database, agencyId, source, checkpointVersion, snapshotGeneration, now = new Date() } = {}) {
  const db = assertDatabase(database);
  const scoped = scope({ agencyId, source });
  const current = new Date(now);
  if (!Number.isFinite(current.getTime()) || !Number.isSafeInteger(checkpointVersion) || checkpointVersion < 1
    || !Number.isSafeInteger(snapshotGeneration) || snapshotGeneration < 1) invalid('Provider attempt scope is invalid.');
  const attemptId = randomUUID();
  const row = (await db.query(`UPDATE public.provider_import_source_status
    SET attempt_count=LEAST(attempt_count+1,2147483647),last_attempt_id=$4,
      last_attempt_started_at=$5,last_attempt_finished_at=NULL,last_attempt_result='running',updated_at=$5
    WHERE agency_id=$1 AND source=$2 AND checkpoint_version=$3 AND snapshot_generation=$6
    RETURNING last_attempt_id AS "attemptId",attempt_count AS "attemptCount",
      last_attempt_started_at AS "startedAt",last_attempt_result AS result`,
  [scoped.agencyId, scoped.source, checkpointVersion, attemptId, current.toISOString(), snapshotGeneration])).rows?.[0];
  if (!row || row.attemptId !== attemptId || row.result !== 'running' || !Number.isSafeInteger(row.attemptCount)
    || new Date(row.startedAt).toISOString() !== current.toISOString()) invalid('Provider attempt could not be started.');
  return Object.freeze({ id: attemptId, count: row.attemptCount, startedAt: current.toISOString() });
}

/** Finishes only the latest attempt; results are fixed enums and never include raw errors. */
export async function finishProviderImportAttempt({ database, agencyId, source, attemptId, result, now = new Date() } = {}) {
  const db = assertDatabase(database);
  const scoped = scope({ agencyId, source });
  const current = new Date(now);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(attemptId ?? '')
    || !ATTEMPT_RESULTS.has(result) || !Number.isFinite(current.getTime())) invalid('Provider attempt result is invalid.');
  const row = (await db.query(`UPDATE public.provider_import_source_status
    SET last_attempt_result=$4,last_attempt_finished_at=$5,updated_at=$5
    WHERE agency_id=$1 AND source=$2 AND last_attempt_id=$3 AND last_attempt_result='running'
    RETURNING last_attempt_id AS "attemptId",last_attempt_result AS result,
      last_attempt_finished_at AS "finishedAt"`,
  [scoped.agencyId, scoped.source, attemptId, result, current.toISOString()])).rows?.[0];
  if (!row) return false;
  if (row.attemptId !== attemptId || row.result !== result || new Date(row.finishedAt).toISOString() !== current.toISOString()) {
    invalid('Provider attempt result could not be recorded.');
  }
  return true;
}

function metadata(row) {
  if (!row) return null;
  return Object.freeze({
    agencyId: row.agencyId,
    source: row.source,
    status: row.status,
    cursorExpiresAt: new Date(row.cursorExpiresAt).toISOString(),
    version: row.version,
    snapshotGeneration: row.snapshotGeneration,
    pageCount: row.pageCount,
    consecutiveFailures: row.consecutiveFailures,
    retryExhausted: row.retryExhausted,
    nextRetryAt: row.nextRetryAt ? new Date(row.nextRetryAt).toISOString() : null,
    updatedAt: new Date(row.updatedAt).toISOString(),
  });
}

const RETURNING = `agency_id AS "agencyId",source,status,cursor_expires_at AS "cursorExpiresAt",
  version,page_count AS "pageCount",consecutive_failures AS "consecutiveFailures",
  retry_exhausted AS "retryExhausted",next_retry_at AS "nextRetryAt",
  snapshot_generation AS "snapshotGeneration",updated_at AS "updatedAt"`;

const MAX_POSTGRES_INTEGER = 2_147_483_647;

/**
 * Applies one Admin restart request. The old proposals remain immutable; bumping
 * snapshot_generation makes them stale while binding the next read to `start`.
 * This function must run inside the worker's tenant transaction.
 */
export async function consumeProviderImportRestartRequest({ database, agencyId, source, keyRing, now = new Date() } = {}) {
  const db = assertDatabase(database);
  const scoped = scope({ agencyId, source });
  const current = new Date(now);
  if (!Number.isFinite(current.getTime())) invalid('Provider restart time is invalid.');

  // Serialize the worker transition with Admin request creation without giving the app role row-update privileges.
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
    [`${scoped.agencyId}:provider-sync-restart:${scoped.source}`]);

  const checkpoint = (await db.query(`SELECT version,snapshot_generation AS "snapshotGeneration"
    FROM public.provider_import_sync_checkpoints WHERE agency_id=$1 AND source=$2 FOR UPDATE`,
  [scoped.agencyId, scoped.source])).rows?.[0];
  if (!checkpoint) return null;
  const sourceStatus = (await db.query(`SELECT status,checkpoint_version AS "checkpointVersion",
      snapshot_generation AS "snapshotGeneration"
    FROM public.provider_import_source_status WHERE agency_id=$1 AND source=$2 FOR UPDATE`,
  [scoped.agencyId, scoped.source])).rows?.[0] ?? null;
  const request = (await db.query(`SELECT id,expected_checkpoint_version AS "expectedCheckpointVersion"
    FROM public.provider_import_sync_restart_requests
    WHERE agency_id=$1 AND source=$2 AND status='pending'
    ORDER BY requested_at,id LIMIT 1 FOR UPDATE`, [scoped.agencyId, scoped.source])).rows?.[0] ?? null;
  if (!request) return sourceStatus?.status === 'source_changed'
    ? Object.freeze({ status: 'source_changed', processed: 0 }) : null;
  if (typeof request.id !== 'string' || !Number.isSafeInteger(checkpoint.version)
    || !Number.isSafeInteger(checkpoint.snapshotGeneration)
    || !Number.isSafeInteger(request.expectedCheckpointVersion)) invalid();

  const requestIsCurrent = (sourceStatus?.status === 'source_changed' || await isClosedClaimWizardHead(db,scoped.agencyId,source,sourceStatus))
    && sourceStatus.checkpointVersion === checkpoint.version
    && sourceStatus.snapshotGeneration === checkpoint.snapshotGeneration
    && request.expectedCheckpointVersion === checkpoint.version;
  if (!requestIsCurrent) {
    await db.query(`UPDATE public.provider_import_sync_restart_requests
      SET status='superseded',updated_at=$3 WHERE agency_id=$1 AND id=$2 AND status='pending'`,
    [scoped.agencyId, request.id, current.toISOString()]);
    return Object.freeze({ status: sourceStatus?.status === 'source_changed' ? 'source_changed' : 'superseded', processed: 0 });
  }
  if (checkpoint.version >= MAX_POSTGRES_INTEGER || checkpoint.snapshotGeneration >= MAX_POSTGRES_INTEGER) invalid();

  const nextVersion = checkpoint.version + 1;
  const nextGeneration = checkpoint.snapshotGeneration + 1;
  const cursorEnvelope = encryptProviderCursor('start', { ...scoped, keyRing });
  const cursorKeyId = providerCursorEnvelopeKeyId(cursorEnvelope);
  const expiresAt = new Date(current.getTime() + MAX_TTL_MS).toISOString();
  const updatedCheckpoint = (await db.query(`UPDATE public.provider_import_sync_checkpoints
    SET status='ready',cursor_key_id=$4,cursor_envelope=$5,cursor_expires_at=$6,
      version=$7,snapshot_generation=$8,page_count=0,consecutive_failures=0,
      retry_exhausted=false,next_retry_at=NULL,updated_at=$9
    WHERE agency_id=$1 AND source=$2 AND version=$3
    RETURNING ${RETURNING}`,
  [scoped.agencyId, scoped.source, checkpoint.version, cursorKeyId, cursorEnvelope, expiresAt,
    nextVersion, nextGeneration, current.toISOString()])).rows?.[0];
  if (!updatedCheckpoint || updatedCheckpoint.version !== nextVersion
    || updatedCheckpoint.snapshotGeneration !== nextGeneration) invalid();
  const updatedStatus = (await db.query(`UPDATE public.provider_import_source_status
    SET status='ready',checkpoint_version=$3,snapshot_generation=$4,updated_at=$5
    WHERE agency_id=$1 AND source=$2 AND status=$8
      AND checkpoint_version=$6 AND snapshot_generation=$7
    RETURNING checkpoint_version AS "checkpointVersion",snapshot_generation AS "snapshotGeneration"`,
  [scoped.agencyId, scoped.source, nextVersion, nextGeneration, current.toISOString(), checkpoint.version, checkpoint.snapshotGeneration, sourceStatus.status])).rows?.[0];
  if (!updatedStatus || updatedStatus.checkpointVersion !== nextVersion
    || updatedStatus.snapshotGeneration !== nextGeneration) invalid();
  const completed = (await db.query(`UPDATE public.provider_import_sync_restart_requests
    SET status='completed',completed_generation=$3,updated_at=$4
    WHERE agency_id=$1 AND id=$2 AND status='pending' RETURNING id`,
  [scoped.agencyId, request.id, nextGeneration, current.toISOString()])).rows?.[0];
  if (!completed) invalid();
  return Object.freeze({ status: 'restarted', version: nextVersion, snapshotGeneration: nextGeneration, pageCount: 0 });
}

/** Creates a provider cursor checkpoint. Only encrypted bytes and key metadata reach PostgreSQL. */
export async function createEncryptedProviderCheckpoint({ database, agencyId, source, cursor, cursorExpiresAt, keyRing, now = new Date() } = {}) {
  const db = assertDatabase(database);
  const current = new Date(now);
  if (!Number.isFinite(current.getTime())) invalid('Provider checkpoint time is invalid.');
  const scoped = scope({ agencyId, source });
  const expiresAt = validExpiry(cursorExpiresAt, current);
  const envelope = encryptProviderCursor(cursor, { ...scoped, keyRing });
  const keyId = providerCursorEnvelopeKeyId(envelope);
  const result = await db.query(`INSERT INTO provider_import_sync_checkpoints
      (agency_id,source,status,cursor_key_id,cursor_envelope,cursor_expires_at,version,page_count,updated_at)
    VALUES($1,$2,'ready',$3,$4,$5,1,0,$6)
    ON CONFLICT (agency_id,source) DO NOTHING
    RETURNING ${RETURNING}`,
  [scoped.agencyId, scoped.source, keyId, envelope, expiresAt, current.toISOString()]);
  if (!result.rows?.[0]) invalid('Provider checkpoint already exists or is outside the active tenant scope.');
  return metadata(result.rows[0]);
}

/** Advances with optimistic versioning; plaintext is encrypted before the database call. */
export async function advanceEncryptedProviderCheckpoint({ database, agencyId, source, expectedVersion, cursor, cursorExpiresAt, keyRing, now = new Date() } = {}) {
  const db = assertDatabase(database);
  const current = new Date(now);
  if (!Number.isFinite(current.getTime()) || !Number.isInteger(expectedVersion) || expectedVersion < 1) invalid('Provider checkpoint version or time is invalid.');
  const scoped = scope({ agencyId, source });
  const expiresAt = validExpiry(cursorExpiresAt, current);
  const envelope = encryptProviderCursor(cursor, { ...scoped, keyRing });
  const keyId = providerCursorEnvelopeKeyId(envelope);
  const result = await db.query(`UPDATE provider_import_sync_checkpoints
    SET status='ready',cursor_key_id=$4,cursor_envelope=$5,cursor_expires_at=$6,
      version=version+1,page_count=page_count+1,consecutive_failures=0,
      retry_exhausted=false,next_retry_at=NULL,updated_at=$7
    WHERE agency_id=$1 AND source=$2 AND version=$3 AND status='ready'
    RETURNING ${RETURNING}`,
  [scoped.agencyId, scoped.source, expectedVersion, keyId, envelope, expiresAt, current.toISOString()]);
  if (!result.rows?.[0]) invalid('Provider checkpoint changed, is not ready, or is outside the active tenant scope.');
  return metadata(result.rows[0]);
}

/** Decrypts only within a worker-owned connection and returns the cursor to that worker. */
export async function readEncryptedProviderCheckpoint({ database, agencyId, source, keyRing } = {}) {
  const db = assertDatabase(database);
  const scoped = scope({ agencyId, source });
  const result = await db.query(`SELECT ${RETURNING},cursor_key_id AS "cursorKeyId",cursor_envelope AS "cursorEnvelope",
      EXISTS(SELECT 1 FROM public.provider_import_review_proposals p WHERE p.agency_id=c.agency_id
        AND p.source=c.source AND p.snapshot_generation=c.snapshot_generation AND p.export_end IS NOT NULL) AS sealed
    FROM provider_import_sync_checkpoints c WHERE agency_id=$1 AND source=$2`, [scoped.agencyId, scoped.source]);
  const row = result.rows?.[0];
  if (!row) return null;
  if (providerCursorEnvelopeKeyId(row.cursorEnvelope) !== row.cursorKeyId) invalid('Provider checkpoint key metadata is inconsistent.');
  const checkpoint = metadata(row);
  const cursor = decryptProviderCursor(row.cursorEnvelope, { ...scoped, keyRing });
  return Object.freeze({ ...checkpoint, cursor, ...(row.sealed && {sealed:true}) });
}

/** Returns only the key IDs still referenced by one tenant's checkpoints; RLS remains active. */
export async function listProviderCursorKeyIds({ database, agencyId } = {}) {
  const db = assertDatabase(database);
  if (!AGENCY_UUID.test(agencyId ?? '')) invalid('Provider checkpoint scope is invalid.');
  const tenantId = agencyId.toLowerCase();
  const result = await db.query(`SELECT cursor_key_id AS "keyId"
    FROM provider_import_sync_checkpoints
    WHERE agency_id=$1
    GROUP BY cursor_key_id
    ORDER BY cursor_key_id`, [tenantId]);
  const keyIds = result.rows?.map(({ keyId }) => keyId);
  if (!Array.isArray(keyIds) || keyIds.length > 8
    || keyIds.some((keyId) => typeof keyId !== 'string' || !/^[A-Za-z0-9._-]{1,32}$/.test(keyId))) {
    invalid('Provider checkpoint key inventory is invalid.');
  }
  return Object.freeze([...keyIds]);
}
import { randomUUID } from 'node:crypto';
