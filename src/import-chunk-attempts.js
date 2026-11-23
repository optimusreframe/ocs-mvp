export const MAX_IMPORT_CHUNK_ATTEMPTS = 100;

export function isImportChunkAttemptAmbiguousStatus(status) {
  return [408, 409, 425, 429].includes(status);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FINGERPRINT = /^[a-f0-9]{64}$/;

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

async function sha256(value, cryptoApi = globalThis.crypto) {
  if (!cryptoApi?.subtle?.digest) throw new Error('No se pudo verificar localmente el hash del intento CSV.');
  const bytes = new TextEncoder().encode(value);
  const digest = await cryptoApi.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((part) => part.toString(16).padStart(2, '0')).join('');
}

export async function importChunkMappingFingerprint(mapping, customFieldMapping, cryptoApi) {
  return sha256(stableJson({ mapping, customFieldMapping }), cryptoApi);
}

export function importChunkAttemptKey(fileFingerprint, chunkIndex) {
  if (!FINGERPRINT.test(fileFingerprint || '') || !Number.isSafeInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= 100) return '';
  return `${fileFingerprint}:${chunkIndex}`;
}

/** Persist only file/mapping fingerprints and an idempotency key, never rows or payload-derived hashes. */
export function normalizeImportChunkAttempts(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const attempts = {};
  for (const [key, item] of Object.entries(value)) {
    if (Object.keys(attempts).length >= MAX_IMPORT_CHUNK_ATTEMPTS) break;
    const match = /^([a-f0-9]{64}):(0|[1-9][0-9]?)$/i.exec(key);
    if (!match || !item || typeof item !== 'object' || Array.isArray(item)
      || item.fileFingerprint !== match[1].toLowerCase()
      || item.chunkIndex !== Number(match[2])
      || !FINGERPRINT.test(item.mappingFingerprint || '')
      || !UUID.test(item.idempotencyKey || '')) continue;
    const attempt = {
      fileFingerprint: item.fileFingerprint,
      chunkIndex: item.chunkIndex,
      mappingFingerprint: item.mappingFingerprint,
      idempotencyKey: item.idempotencyKey,
    };
    const mappingSnapshot = normalizeMappingSnapshot(item.mappingSnapshot);
    if (mappingSnapshot) attempt.mappingSnapshot = mappingSnapshot;
    attempts[key] = attempt;
  }
  return attempts;
}

function normalizeMappingSnapshot(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const normalizeMap = (input) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const entries = Object.entries(input);
    if (entries.length > 100) return null;
    const output = {};
    for (const [key, field] of entries) {
      if (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,79}$/.test(key) || typeof field !== 'string' || field.length > 160) return null;
      output[key] = field;
    }
    return output;
  };
  const mapping = normalizeMap(value.mapping);
  const customMapping = value.customFieldMapping;
  if (!customMapping || typeof customMapping !== 'object' || Array.isArray(customMapping)
    || Object.keys(customMapping).some((key) => !['client', 'claim'].includes(key))) return null;
  const client = normalizeMap(customMapping.client);
  const claim = normalizeMap(customMapping.claim);
  if (!mapping || !client || !claim || Object.keys(value).some((key) => !['mapping', 'customFieldMapping'].includes(key))) return null;
  return { mapping, customFieldMapping: { client, claim } };
}

export function prepareImportChunkAttempt({ attempts, fileFingerprint, chunkIndex, mappingFingerprint, mappingSnapshot, createIdempotencyKey }) {
  const key = importChunkAttemptKey(fileFingerprint, chunkIndex);
  if (!key || !FINGERPRINT.test(mappingFingerprint || '') || typeof createIdempotencyKey !== 'function') {
    throw new Error('El intento del lote CSV no tiene un alcance válido.');
  }
  const current = normalizeImportChunkAttempts(attempts)[key];
  if (current) {
    if (current.mappingFingerprint !== mappingFingerprint) {
      const error = new Error('Hay un intento anterior de este lote con otro mapeo. Restaura el mapeo original y revisa las propuestas antes de reintentar.');
      error.code = 'IMPORT_CHUNK_ATTEMPT_MISMATCH';
      throw error;
    }
    return { key, attempt: current, reused: true };
  }
  if (Object.keys(normalizeImportChunkAttempts(attempts)).length >= MAX_IMPORT_CHUNK_ATTEMPTS) throw new Error('Hay demasiados intentos CSV sin resolver. Revisa las propuestas pendientes antes de iniciar otro archivo.');
  const idempotencyKey = createIdempotencyKey();
  if (!UUID.test(idempotencyKey || '')) throw new Error('No se pudo crear una clave idempotente local para el lote.');
  const attempt = { fileFingerprint, chunkIndex, mappingFingerprint, idempotencyKey };
  const normalizedMapping = normalizeMappingSnapshot(mappingSnapshot);
  if (normalizedMapping) attempt.mappingSnapshot = normalizedMapping;
  return { key, attempt, reused: false };
}

/** Persist the scoped attempt before a proposal POST so a transport retry can reuse its key. */
export async function sendImportChunkProposal({ workspace, fileFingerprint, chunkIndex, mappingFingerprint, mappingSnapshot, createIdempotencyKey, persistWorkspace, send }) {
  if (!workspace || typeof persistWorkspace !== 'function' || typeof send !== 'function'
    || workspace.csvFingerprint !== fileFingerprint
    || (Number.isSafeInteger(workspace.csvChunkIndex) ? workspace.csvChunkIndex : 0) !== chunkIndex) {
    throw new Error('El archivo o el lote activo cambió; no se envió la propuesta.');
  }
  const prepared = prepareImportChunkAttempt({
    attempts: workspace.csvChunkAttempts,
    fileFingerprint,
    chunkIndex,
    mappingFingerprint,
    mappingSnapshot,
    createIdempotencyKey,
  });
  const persistedWorkspace = {
    ...workspace,
    csvChunkAttempts: normalizeImportChunkAttempts({
      ...workspace.csvChunkAttempts,
      [prepared.key]: prepared.attempt,
    }),
  };
  persistWorkspace(persistedWorkspace);
  const response = await send({
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': prepared.attempt.idempotencyKey },
  });
  return { response, workspace: persistedWorkspace, attempt: prepared.attempt, reused: prepared.reused };
}

export function importChunkAttemptMappingSnapshot(attempts, fileFingerprint, chunkIndex) {
  const key = importChunkAttemptKey(fileFingerprint, chunkIndex);
  return key ? normalizeImportChunkAttempts(attempts)[key]?.mappingSnapshot || null : null;
}

export function resolveImportChunkAttempt(attempts, fileFingerprint, chunkIndex) {
  const normalized = normalizeImportChunkAttempts(attempts);
  const key = importChunkAttemptKey(fileFingerprint, chunkIndex);
  if (key) delete normalized[key];
  return normalized;
}

/** Link a confirmed proposal to its CSV chunk once, including idempotent response replays. */
export function linkImportChunkProposal(workspace, { fileFingerprint, chunkIndex, batchId, batchCount }) {
  if (!workspace || typeof workspace !== 'object' || workspace.csvFingerprint !== fileFingerprint
    || !importChunkAttemptKey(fileFingerprint, chunkIndex)
    || typeof batchId !== 'string' || !UUID.test(batchId)
    || !Number.isSafeInteger(batchCount) || batchCount < 1 || batchCount > MAX_IMPORT_CHUNK_ATTEMPTS
    || chunkIndex >= batchCount) {
    throw new Error('El archivo o el lote activo cambió; no se avanzó el cursor.');
  }

  const linkedBatches = { ...(workspace.csvChunkBatches || {}) };
  const existingBatchId = linkedBatches[chunkIndex];
  if (existingBatchId && existingBatchId !== batchId) {
    throw new Error('Este lote ya está vinculado a otra propuesta; no se avanzó el cursor.');
  }
  const currentChunkIndex = Number.isSafeInteger(workspace.csvChunkIndex) ? workspace.csvChunkIndex : 0;
  if (existingBatchId !== batchId && currentChunkIndex !== chunkIndex) {
    throw new Error('El cursor ya cambió; no se avanzó el lote activo.');
  }

  linkedBatches[chunkIndex] = batchId;
  const wasAlreadyLinked = existingBatchId === batchId;
  return {
    ...workspace,
    csvChunkAttempts: resolveImportChunkAttempt(workspace.csvChunkAttempts, fileFingerprint, chunkIndex),
    csvChunkBatches: linkedBatches,
    csvChunkIndex: !wasAlreadyLinked && chunkIndex + 1 < batchCount ? chunkIndex + 1 : currentChunkIndex,
  };
}
