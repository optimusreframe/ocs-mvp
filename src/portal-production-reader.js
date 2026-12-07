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

export async function readPortalPageWithFreshScope(reader,cursor,isCurrent){
  try{return {page:await reader.readClaims(cursor),cursor};}
  catch(error){
    if(!isCurrent()||!error.claimScopeUnverified||![403,404,409].includes(error.status))throw error;
    return {page:await reader.readClaims(null),cursor:null};
  }
}

export function createPortalProductionReader({ client, onClaimDenied = () => {}, origin = globalThis.location?.origin, fetchImpl = globalThis.fetch }) {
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
  async function verifyLink(claimId,visibilityVersion,isCurrent){
    if(!isCurrent())return false;
    try{
      const response=await request('/v1/portal/claims/'+claimId+'/scope');
      if(!isCurrent())return false;
      if(response.status!==200)throw Object.assign(Error('Portal claim unavailable.'),{status:response.status});
      if(!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??''))throw invalid();
      const proof=await response.json();if(!isCurrent())return false;
      if(!exact(proof,['claimId','visibilityVersion'])||proof.claimId!==claimId||!Number.isSafeInteger(proof.visibilityVersion)||proof.visibilityVersion<0)throw invalid();
      if(proof.visibilityVersion!==visibilityVersion)throw Object.assign(Error('Portal visibility changed.'),{status:409});
      return true;
    }catch(error){
      if(!isCurrent())return false;
      if ([403, 404].includes(error.status)) onClaimDenied(claimId);
      throw Object.assign(error,{claimScopeUnverified:true});
    }
  }
  function currentClaim(scope){return portalSessionReadScopeIsCurrent(scope,identity())&&page?.items.some(item=>item.id===scope.claimId)===true;}
  return Object.freeze({
    invalidate,
    verifyClaimScope(scope){
      if(!currentClaim(scope))return Promise.resolve(false);
      return verifyLink(scope.claimId,scope.visibility.version,()=>currentClaim(scope));
    },
    captureClaimScope(claimId) {
      if (!portalSessionReadScopeIsCurrent(pageScope, identity()) || !page?.items.some(item => item.id === claimId)) return null;
      return Object.freeze({ ...pageScope, claimId, visibility: Object.freeze({ ...page.visibility }) });
    },
    claimScopeIsCurrent(scope) {
      return currentClaim(scope);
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
      // A list may reach the browser after a relationship was revoked. A cursor
      // is never evidence of membership or non-membership in an individual claim.
      const active=()=>portalSessionReadScopeIsCurrent(scope,identity());
      for(let i=0;i<body.items.length;i+=4){
        const verified=await Promise.all(body.items.slice(i,i+4).map(row=>verifyLink(row.id,body.visibility.version,active)));
        if(!active()||verified.some(value=>!value))return null;
      }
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
      const revoke=failure=>{if(isCurrent()){invalidate();redact(failure);}};
      const check=()=>verifyLink(claim.id,page?.visibility.version,isCurrent);
      try{if(!await check())return {status:'stale'};}
      catch(error){revoke(error);if([401,403,404,409].includes(error.status))return {status:'denied'};throw error;}
      const response = await request(`/v1/portal/claims/${claim.id}/documents/${doc.id}/content`);
      return completePortalDocumentDownload(response, {
        fileName: doc.fileName.replace(/[\\/\u0000-\u001f\u007f]/g, '_') || 'document',
        isCurrent, authorize:check, download, redact:revoke,
      });
    },
  });
}
