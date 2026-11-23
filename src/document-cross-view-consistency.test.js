import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const demo = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const library = await readFile(new URL('./document-library-view.js', import.meta.url), 'utf8');
const api = await readFile(new URL('../server/app.js', import.meta.url), 'utf8');
const domain = await readFile(new URL('../packages/ocs-domain/src/portal.js', import.meta.url), 'utf8');

function between(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.notEqual(start, -1, `missing source marker: ${startMarker}`);
  assert.notEqual(end, -1, `missing source marker: ${endMarker}`);
  return source.slice(start, end);
}

test('claim document writes invalidate global-library, client-tab and claim-detail read models', () => {
  const invalidation = between(demo, 'function invalidateLocalDocumentReadModels(', 'function localDocumentListContext(');
  const save = between(demo, 'async function saveLocalClaimLinkedForm(', 'async function archiveLocalClaimLinkedItem(');
  const archive = between(demo, 'async function archiveLocalClaimLinkedItem(', 'function createLocalCustomerEntityForm(');
  const generatedTemplate = between(demo, 'async function generateLocalClaimTemplateDocument(', 'async function previewLocalDocumentTemplate(');
  const publication = between(demo, 'async function saveLocalClaimDocumentPublication(', 'async function executeLocalClaimTransition(');

  assert.match(invalidation, /invalidateLocalDocumentLibraryAfterMutation\(\)/);
  assert.match(invalidation, /localCustomerTabRequestVersions\.set\(key,\(localCustomerTabRequestVersions\.get\(key\)\|\|0\)\+1\)/);
  assert.match(invalidation, /localCustomerWorkspace\.data\.documents=null/);
  assert.match(invalidation, /beginClaimDetailTabRequest\(localCustomerWorkspace\.claimDetail,'documents'\)/);
  assert.match(invalidation, /localCustomerWorkspace\.claimDetail\.data\.documents=null/);
  assert.match(save, /if\(kind==='documents'\)invalidateLocalDocumentReadModels\(localCustomerWorkspace\.clientId,claimId\)/);
  assert.match(archive, /if\(documentRecord\)invalidateLocalDocumentReadModels\(localCustomerWorkspace\.clientId,claimId\)/);
  assert.match(generatedTemplate, /invalidateLocalDocumentReadModels\(generatedClaimClientId,claimId\)/);
  assert.match(generatedTemplate, /await loadLocalClaimLinkedDetail\(claimId,'documents'\)/);
  assert.match(publication, /invalidateLocalClaimLinkedReadModels\(\{agencyId,clientId,claimId,kind:'documents'\}\)/);
  assert.match(demo, /function invalidateLocalClaimLinkedReadModels\(\{agencyId,clientId,claimId,kind\}\)[\s\S]*?invalidateLocalDocumentReadModels\(clientId,claimId\)/);
});

test('global document library and claim dossier open the same authorized claim-scoped document list', () => {
  assert.match(library, /open\.dataset\.localDocumentOpenClaim=item\.claimId/);
  assert.match(demo, /openLocalDocumentClaim\(documentOpen\.dataset\.localDocumentOpenClaim\)/);
  const open = between(demo, 'async function openLocalDocumentClaim(', 'async function openLocalDocumentClient(');
  assert.match(open, /localCustomerRequest\(`\/v1\/claims\/\$\{encodeURIComponent\(claimId\)\}`/);
  assert.match(open, /openLocalDocumentClaimInWorkspace\(result\.body,false,targetTab\)/);
});

test('Portal refresh clears stale claims and projects only the selected policyholder’s currently shared clean documents', () => {
  const load = between(demo, 'async function loadLocalDemoPortalRequests(', 'async function loadMoreLocalDemoPortalClaims(');
  const render = between(demo, 'function renderLocalDemoPortalRequests()', 'function redactLocalStaffPortalInboxAfterDeniedRead(');
  const route = between(api, "app.get('/v1/portal/claims'", "app.get('/v1/portal/claims/:claimId/welcome'");
  const projectionStart = domain.indexOf('export function listPortalClaims(');
  assert.notEqual(projectionStart, -1);
  const projection = domain.slice(projectionStart);

  assert.match(render, /loadLocalDemoPortalRequests\(\{refreshClaims:true,requestedClaimId:localPortalRequests\.claimId\}\)/);
  assert.match(load, /if\(refreshClaims\)\{localPortalRequests\.claims=\[\]/);
  assert.match(load, /localPortalApiRequest\('\/v1\/portal\/claims\?limit=50'\)/);
  assert.match(load, /localPortalRequests\.claims=claims\.body\.items\|\|\[\]/);
  assert.match(render, /selectedClaim\.documents/);
  assert.match(route, /request\.portalIdentity/);
  assert.match(route, /policyholder_id=\$3/);
  assert.match(route, /visibility\.documents&&claimIds\.length/);
  assert.match(projection, /document\.status === 'available_internal'/);
  assert.match(projection, /document\.scanStatus === 'clean'/);
  assert.match(projection, /document\.classification === 'customer_shareable'/);
  assert.match(projection, /document\.visibility === 'customer'/);
  assert.match(projection, /document\.policyholderId === policyholderId/);
});
