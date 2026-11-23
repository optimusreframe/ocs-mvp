const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TEXT = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
export function documentListQuery({ clientId = '', documentType = '', status = '', classification = '', q = '', cursor = null, limit = 25 } = {}) {
  if (!(clientId === '' || UUID.test(clientId)) || typeof documentType !== 'string' || documentType.length > 80 || !['', 'metadata_only', 'quarantined', 'available_internal', 'archived'].includes(status)
    || !['', 'internal', 'customer_shareable', 'restricted'].includes(classification) || typeof q !== 'string' || q.length > 100
    || !(cursor === null || TEXT(cursor, 500)) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError('Document list filters are invalid.');
  const params = new URLSearchParams({ limit: String(limit) });
  if (clientId) params.set('clientId', clientId);
  if (documentType) params.set('documentType', documentType);
  if (status) params.set('status', status);
  if (classification) params.set('classification', classification);
  if (q.trim()) params.set('q', q.trim());
  if (cursor) params.set('cursor', cursor);
  return params;
}

export function documentListFilterKey(filters = {}) {
  return documentListQuery({ ...filters, cursor: null, limit: 25 }).toString();
}

export function validateDocumentListPage(page, limit = 25) {
  if (!page || !Array.isArray(page.items) || page.items.length > limit || !(page.nextCursor === null || TEXT(page.nextCursor, 500))) throw new Error('La lista de documentos no pasó la validación del cliente.');
  const items = page.items.map((item) => {
    const hasClaim = item?.claimId === null ? item?.claimReference === null : UUID.test(item?.claimId || '') && TEXT(item?.claimReference, 120);
    if (!item || !UUID.test(item.id || '') || !hasClaim || !UUID.test(item.clientId || '') || !TEXT(item.clientReference, 40)
      || !TEXT(item.documentType, 80) || !TEXT(item.fileName, 255) || !TEXT(item.mediaType, 127)
      || !(item.byteSize === null || Number.isSafeInteger(item.byteSize) && item.byteSize >= 0)
      || !['internal', 'customer_shareable', 'restricted'].includes(item.classification)
      || !['not_uploaded', 'pending', 'clean', 'rejected'].includes(item.scanStatus)
      || !['metadata_only', 'quarantined', 'available_internal', 'archived'].includes(item.status)
      || !['internal', 'customer'].includes(item.visibility) || !Number.isSafeInteger(item.version) || item.version < 1
      || !Number.isSafeInteger(item.visibilityRevision) || item.visibilityRevision < 1
      || !TEXT(item.createdAt, 40) || !TEXT(item.updatedAt, 40)
      || Object.hasOwn(item, 'content') || Object.hasOwn(item, 'storageKey') || Object.hasOwn(item, 'downloadUrl')) throw new Error('Un documento recibido no pasó la validación segura.');
    const templateSource = item.templateSource;
    if (templateSource !== null && templateSource !== undefined && (!UUID.test(templateSource.draftId || '') || !Number.isSafeInteger(templateSource.version) || templateSource.version < 1
      || !TEXT(templateSource.name, 120) || !Number.isSafeInteger(templateSource.claimVersion) || templateSource.claimVersion < 1
      || Object.keys(templateSource).some((key) => !['draftId', 'version', 'name', 'claimVersion'].includes(key)))) throw new Error('La procedencia del documento no pasó la validación.');
    return Object.freeze({ id: item.id, claimId: item.claimId, claimReference: item.claimReference, clientId: item.clientId, clientReference: item.clientReference, documentType: item.documentType, fileName: item.fileName,
      mediaType: item.mediaType, byteSize: item.byteSize, classification: item.classification, scanStatus: item.scanStatus, status: item.status,
      visibility: item.visibility, templateSource: templateSource ? Object.freeze({ draftId: templateSource.draftId, version: templateSource.version, name: templateSource.name, claimVersion: templateSource.claimVersion }) : null, version: item.version,
      visibilityRevision: item.visibilityRevision, createdAt: item.createdAt, updatedAt: item.updatedAt });
  });
  return Object.freeze({ items: Object.freeze(items), nextCursor: page.nextCursor });
}

export function appendDocumentListPage(previous, next) {
  if (!Array.isArray(previous?.items) || !Array.isArray(next?.items)) throw new TypeError('Document pages are required.');
  const seen = new Set();
  const items = [];
  for (const item of [...previous.items, ...next.items]) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  return Object.freeze({ items: Object.freeze(items), nextCursor: next.nextCursor });
}

export function sortDocumentList(items, sort = 'updated-newest') {
  if (!Array.isArray(items) || !['updated-newest', 'updated-oldest', 'name-asc', 'name-desc', 'claim-asc'].includes(sort)) throw new TypeError('Document sort is invalid.');
  const direction = sort.endsWith('oldest') || sort.endsWith('asc') ? 1 : -1;
  const key = sort.startsWith('updated-') ? 'updatedAt' : sort.startsWith('name-') ? 'fileName' : 'claimReference';
  return [...items].sort((left, right) => {
    const a = String(left?.[key] || (key === 'claimReference' ? left?.clientReference : '') || '');
    const b = String(right?.[key] || (key === 'claimReference' ? right?.clientReference : '') || '');
    const compared = key === 'updatedAt' ? Date.parse(a) - Date.parse(b) : a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
    if (!Number.isFinite(compared) || compared === 0) return String(left?.id || '').localeCompare(String(right?.id || ''));
    return compared * direction;
  });
}

export function resetDocumentListFilters(workspace) {
  if (!workspace || typeof workspace !== 'object') return workspace;
  return { ...workspace, documentType: '', status: '', classification: '', query: '', sort: 'updated-newest' };
}

export function redactDocumentListOnDeniedRead(workspace, status) {
  if (!workspace || ![401, 403, 404].includes(status)) return workspace;
  return { ...resetDocumentListFilters(workspace), items: [], nextCursor: null, loaded: false, loading: false, moreBusy: false };
}

export function generatedDocumentClaimVersionState(item, currentClaimVersion) {
  const source = item?.templateSource;
  if (!source) return null;
  if (!Number.isSafeInteger(currentClaimVersion) || currentClaimVersion < 1) throw new TypeError('A current claim version is required to compare generated output.');
  if (!Number.isSafeInteger(source.claimVersion) || source.claimVersion < 1 || !Number.isSafeInteger(source.version) || source.version < 1) throw new TypeError('Generated document provenance is invalid.');
  return Object.freeze({
    templateName: source.name,
    templateVersion: source.version,
    sourceClaimVersion: source.claimVersion,
    currentClaimVersion,
    needsReview: currentClaimVersion > source.claimVersion,
    versionMismatch: currentClaimVersion !== source.claimVersion,
  });
}

export function documentListRequestIsCurrent({ request, currentRequest, actor, currentActor, context, currentContext, filters, currentFilters, canReadDocuments, isDocumentsScreen }) {
  return Number.isSafeInteger(request) && request > 0 && request === currentRequest && typeof actor === 'string' && actor.length > 0
    && actor === currentActor && typeof context === 'string' && context.length > 0 && context === currentContext
    && typeof filters === 'string' && filters === currentFilters
    && canReadDocuments === true && isDocumentsScreen === true;
}
