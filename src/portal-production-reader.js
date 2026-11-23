import { assertLocalApiPath } from './local-api-path.js';
import { capturePortalSessionReadScope, portalSessionReadScopeIsCurrent } from './portal-session-read-scope.js';
import { completePortalDocumentDownload } from './portal-document-download.js';

const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const text = (v, max) => typeof v === 'string' && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
const invalid = () => new Error('Invalid Portal response.');
export function validatePortalClaimPage(body) {
  const fields = ['progress', 'documents', 'requests', 'appointments', 'support'];
  const visibility = body?.visibility;
  if (!exact(body, ['items', 'visibility', 'nextCursor']) || !exact(visibility, [...fields, 'version', 'externalServices'])
    || !fields.every(k => typeof visibility[k] === 'boolean') || !Number.isSafeInteger(visibility.version) || visibility.version < 0 || visibility.externalServices !== false
    || !(body.nextCursor === null || text(body.nextCursor, 500) && body.nextCursor.length > 0)
    || !Array.isArray(body.items) || body.items.length > 100) throw invalid();
  const claimIds = new Set();
  for (const item of body.items) {
    if (!exact(item, ['id', 'claimNumber', 'lossType', 'lossDate', 'status', 'documents']) || !uuid(item.id) || claimIds.has(item.id)
      || !text(item.claimNumber, 120) || !item.claimNumber.length || !(item.lossType === null || text(item.lossType, 80))
      || !(item.lossDate === null || typeof item.lossDate === 'string' && /^\d{4}-\d\d-\d\d$/.test(item.lossDate))
      || ![null, 'in_progress', 'completed'].includes(item.status) || !Array.isArray(item.documents)) throw invalid();
    claimIds.add(item.id);
    const documentIds = new Set();
    for (const doc of item.documents) {
      if (!exact(doc, ['id', 'fileName', 'version']) || !uuid(doc.id) || documentIds.has(doc.id) || !text(doc.fileName, 255) || !Number.isSafeInteger(doc.version) || doc.version < 1) throw invalid();
      documentIds.add(doc.id);
    }
  }
  return body;
}

export function createPortalProductionReader({ client, origin = globalThis.location?.origin, fetchImpl = globalThis.fetch }) {
  if (new URL(origin).protocol !== 'https:') throw invalid();
  let token = 0;
  let controller = null;
  let page = null;
  let pageScope = null;
  const identity = () => ({ requestToken: token, sessionGeneration: client.snapshot.generation, agencyId: client.snapshot.agencyId, role: 'Customer', authenticated: client.snapshot.status === 'authenticated' });
  const invalidate = () => { token += 1; controller?.abort(); controller = null; page = null; pageScope = null; };
  async function request(path) {
    const url = new URL(assertLocalApiPath(path, origin), origin).href;
    const response = await fetchImpl(url, { credentials: 'same-origin', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller?.signal });
    if (response.redirected || response.url && response.url !== url) throw invalid();
    return response;
  }
  return Object.freeze({
    invalidate,
    captureClaimScope(claimId) {
      if (!portalSessionReadScopeIsCurrent(pageScope, identity()) || !page?.items.some(item => item.id === claimId)) return null;
      return Object.freeze({ ...pageScope, claimId, visibility: Object.freeze({ ...page.visibility }) });
    },
    claimScopeIsCurrent(scope) {
      return portalSessionReadScopeIsCurrent(scope, identity()) && page?.items.some(item => item.id === scope.claimId) === true;
    },
    async readClaims(cursor = null) {
      if (cursor !== null && (!text(cursor, 500) || !cursor.length)) throw invalid();
      invalidate();
      const scope = capturePortalSessionReadScope(identity());
      if (!scope) throw invalid();
      controller = new AbortController();
      const response = await request(`/v1/portal/claims${cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`}`);
      if (!response.ok) throw Object.assign(new Error('Portal read rejected.'), { status: response.status });
      if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) throw invalid();
      const body = validatePortalClaimPage(await response.json());
      if (!portalSessionReadScopeIsCurrent(scope, identity())) return null;
      page = body;
      pageScope = scope;
      return body;
    },
    async download(claimId, documentId, { download, redact }) {
      const claim = page?.items.find(item => item.id === claimId);
      const doc = page?.visibility.documents && claim?.documents.find(item => item.id === documentId);
      const scope = pageScope;
      if (!doc || !portalSessionReadScopeIsCurrent(scope, identity())) throw invalid();
      const isCurrent = () => portalSessionReadScopeIsCurrent(scope, identity()) && page?.items.includes(claim);
      const response = await request(`/v1/portal/claims/${claim.id}/documents/${doc.id}/content`);
      return completePortalDocumentDownload(response, {
        fileName: doc.fileName.replace(/[\\/\u0000-\u001f\u007f]/g, '_') || 'document',
        isCurrent, download, redact: failure => { invalidate(); redact(failure); },
      });
    },
  });
}
