const ANNOTATION_STATUSES = new Set(['pending', 'associated', 'review']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizedAttemptInput({ actor, agencyId, sourceRowId, sourceVersion, annotationVersion, reviewedAnnotationId = null, payload } = {}) {
  if (typeof actor !== 'string' || !actor.trim()
      || typeof agencyId !== 'string' || !agencyId.trim()
      || typeof sourceRowId !== 'string' || !UUID.test(sourceRowId)
      || typeof sourceVersion !== 'string' || !sourceVersion.trim() || sourceVersion.length > 200
      || !Number.isSafeInteger(annotationVersion) || annotationVersion < 0
      || !(annotationVersion === 0 ? reviewedAnnotationId === null : typeof reviewedAnnotationId === 'string' && UUID.test(reviewedAnnotationId))
      || !payload || typeof payload !== 'object' || Array.isArray(payload)
      || payload.sourceVersion !== sourceVersion
      || !(payload.claimId === null || (typeof payload.claimId === 'string' && UUID.test(payload.claimId)))
      || typeof payload.note !== 'string' || payload.note.length > 500
      || !ANNOTATION_STATUSES.has(payload.status)) {
    throw new TypeError('La anotación necesita scope, versión y datos válidos.');
  }
  return Object.freeze({
    actor: actor.trim(),
    agencyId: agencyId.trim(),
    sourceRowId,
    sourceVersion,
    annotationVersion,
    reviewedAnnotationId: reviewedAnnotationId === null ? null : reviewedAnnotationId.toLowerCase(),
    payload: Object.freeze({
      sourceVersion,
      claimId: payload.claimId,
      note: payload.note.trim(),
      status: payload.status,
    }),
  });
}

function sameAttemptInput(left, right) {
  return left.actor === right.actor
    && left.agencyId === right.agencyId
    && left.sourceRowId === right.sourceRowId
    && left.sourceVersion === right.sourceVersion
    && left.annotationVersion === right.annotationVersion
    && (left.reviewedAnnotationId ?? null) === right.reviewedAnnotationId
    && left.payload.sourceVersion === right.payload.sourceVersion
    && left.payload.claimId === right.payload.claimId
    && left.payload.note === right.payload.note
    && left.payload.status === right.payload.status;
}

export function financeAnnotationAttemptMatchesRow(attempt, input) {
  try {
    if (!attempt || typeof attempt.idempotencyKey !== 'string' || !attempt.idempotencyKey) return false;
    return sameAttemptInput(attempt, normalizedAttemptInput(input));
  } catch {
    return false;
  }
}

export function createFinanceAnnotationAttempt({ current, createIdempotencyKey = () => globalThis.crypto?.randomUUID?.(), ...input } = {}) {
  const normalized = normalizedAttemptInput(input);
  if (financeAnnotationAttemptMatchesRow(current, normalized)) return current;
  const idempotencyKey = createIdempotencyKey();
  if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim() || idempotencyKey.length > 200) {
    throw new TypeError('La anotación requiere una clave de idempotencia válida.');
  }
  return Object.freeze({ ...normalized, idempotencyKey: idempotencyKey.trim() });
}

export function buildFinanceAnnotationRequest(attempt) {
  if (!attempt || !financeAnnotationAttemptMatchesRow(attempt, attempt)) {
    throw new TypeError('La anotación requiere un intento válido.');
  }
  return Object.freeze({
    url: `/v1/finance/source-rows/${encodeURIComponent(attempt.sourceRowId)}/annotation`,
    init: Object.freeze({
      method: 'PUT',
      headers: Object.freeze({
        'content-type': 'application/json',
        'if-match': `"${attempt.annotationVersion}"`,
        'idempotency-key': attempt.idempotencyKey,
        ...(attempt.annotationVersion > 0 ? { 'if-ocs-finance-annotation-id': attempt.reviewedAnnotationId } : {}),
      }),
      body: JSON.stringify(attempt.payload),
    }),
  });
}

export async function saveFinanceAnnotation({ request, attempt } = {}) {
  if (typeof request !== 'function') throw new TypeError('La anotación requiere el transporte API local.');
  const { url, init } = buildFinanceAnnotationRequest(attempt);
  const response = await request(url, init, attempt.actor);
  let body = {};
  try { body = await response.json(); } catch {}
  return { response, body };
}
