import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { installDocumentLibraryRevalidation } from './document-library-view.js';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const viewSource = await readFile(new URL('./document-library-view.js', import.meta.url), 'utf8');

function functionSource(signature) {
  return source.match(new RegExp(`${signature}[\\s\\S]*?\\n\\}`))?.[0] || '';
}

test('the shared document index clears pages and fences any request already in flight', () => {
  assert.match(source, /function invalidateLocalDocumentLibrary\(clearFilters=false\)\{localDocumentsWorkspace\.request\+\+;localDocumentsWorkspace\.items=\[\];localDocumentsWorkspace\.nextCursor=null;localDocumentsWorkspace\.loaded=false;localDocumentsWorkspace\.loading=false;localDocumentsWorkspace\.moreBusy=false;localDocumentsWorkspace\.error='';if\(clearFilters\)Object\.assign\(localDocumentsWorkspace,\{documentType:'',status:'',classification:'',query:'',sort:'updated-newest'\}\)\}/);
  assert.match(source, /ocs:capabilities-updated[\s\S]*?invalidateLocalDocumentLibrary\(true\)/, 'a role or agency change clears private search/filter state as well as cached rows');
  const customerList = functionSource('function invalidateLocalDocumentReadModels\\(clientId=localCustomerWorkspace\\.clientId,claimId=');
  assert.match(customerList, /invalidateLocalDocumentLibraryAfterMutation\(\)/);
  assert.match(customerList, /const key=`\$\{actor\}:\$\{clientId\}:documents`/);
  assert.match(customerList, /localCustomerWorkspace\.data\.documents=null/);
  assert.match(customerList, /localCustomerWorkspace\.tab==='documents'\)void loadLocalCustomerTab\('documents'\)/);
});

test('document library scope changes and denied reads clear query terms without clearing filters on ordinary refresh', () => {
  const listContext = source.match(/function localDocumentListContext\(\)\{[^\n]*\}/)?.[0] ?? '';
  assert.match(listContext, /customerWorkspaceContextKey\(/);
  assert.match(listContext, /accessPolicy:localActiveAccessPolicy/);
  assert.match(listContext, /documents\.read:\$\{localApiCapabilityDecision\('documents\.read'\)\}/);
  assert.match(viewSource, /workspace\.context&&workspace\.context!==currentContext\)\{Object\.assign\(workspace,resetDocumentListFilters\(workspace\)\)/, 'switching agency, actor, role, or permission clears the previous scope search');
  assert.match(viewSource, /if\(!actor\|\|!canReadDocuments\)\{Object\.assign\(workspace,resetDocumentListFilters\(workspace\)\)/, 'local denial clears filters before rendering an unavailable state');
  assert.match(viewSource, /redactDocumentListOnDeniedRead\(workspace,error\.status\)/, 'API authorization denial uses the shared redaction path');
  assert.match(viewSource, /search\.dataset\.localDocumentsSearchInput=''/, 'the search control exposes a language-independent selector');
  assert.match(source, /documentsAction\.closest\('\.local-documents-api-panel'\)\?\.querySelector\('\[data-local-documents-search-input\]'\)/, 'the Search button reads the field in either interface language');
});

test('claim and template document mutations invalidate the shared and customer document read models after a successful write', () => {
  const generate = functionSource('async function generateLocalClaimTemplateDocument\\(item,claimId\\)\\{');
  const save = functionSource('async function saveLocalClaimLinkedForm\\(form\\)\\{');
  const archive = functionSource('async function archiveLocalClaimLinkedItem\\(button\\)\\{');
  const publish = functionSource('async function saveLocalClaimDocumentPublication\\(form\\)\\{');
  assert.match(generate, /invalidateLocalDocumentReadModels\(generatedClaimClientId,claimId\)/);
  assert.match(save, /if\(kind==='documents'\)invalidateLocalDocumentReadModels\(localCustomerWorkspace\.clientId,claimId\)/);
  assert.match(archive, /if\(documentRecord\)invalidateLocalDocumentReadModels\(localCustomerWorkspace\.clientId,claimId\)/);
  assert.match(publish, /reconcileCommittedScopedMutation\(\{isCurrent,invalidate:/, 'a confirmed publication invalidates its cached projections even if role or agency changed while the response was pending');
  assert.match(publish, /invalidateLocalClaimLinkedReadModels\(\{agencyId,clientId,claimId,kind:'documents'\}\)/);
  assert.match(source, /function invalidateLocalClaimLinkedReadModels\(\{agencyId,clientId,claimId,kind\}\)[\s\S]*?claimMutationReadModelScopeMatches\([\s\S]*?invalidateLocalDocumentLibraryAfterMutation\(\)/);
  assert.match(publish, /if\(!reconciled\)return;await loadLocalClaimLinkedDetail/);
});

test('a committed document write reloads the global library when that view is already active', () => {
  const refresh = functionSource('function invalidateLocalDocumentLibraryAfterMutation\\(\\)\\{');
  assert.match(refresh, /invalidateLocalDocumentLibrary\(\)/);
  assert.match(refresh, /document\.querySelector\('\.screen\.active'\)\?\.id==='documents'\)void loadLocalDocumentsWorkspace\(\)/);
  const customer = functionSource('function invalidateLocalDocumentReadModels\\(clientId=localCustomerWorkspace\.clientId,claimId=');
  const claimScope = functionSource('function invalidateLocalClaimLinkedReadModels\\(\\{agencyId,clientId,claimId,kind\\}\\)\\{');
  assert.match(customer, /invalidateLocalDocumentLibraryAfterMutation\(\)/);
  assert.match(claimScope, /if\(kind==='documents'\)invalidateLocalDocumentLibraryAfterMutation\(\)/);
});

test('policy upload, metadata correction, and archive or restore refresh the global document list', () => {
  const upload = functionSource('async function uploadPolicyFile\\(file,policyId,synthetic\\)\\{');
  const lifecycle = functionSource('async function changeLocalPolicyDocumentStatus\\(documentId,status\\)\\{');
  const metadata = functionSource('async function saveLocalPolicyMetadata\\(form\\)\\{');
  assert.match(upload, /invalidateLocalDocumentReadModels\(clientId,result\.claimId\|\|''\);\s*validatePolicyUploadResponse\(result,\{clientId,policyId,fileName,mediaType,byteSize\}\)/);
  assert.match(lifecycle, /if\(!isSameLocalPolicyWorkspace\(operation\)\)return;invalidateLocalDocumentReadModels\(operation\.clientId,item\.claimId\|\|''\);if\(!isCurrentLocalPolicyOperation\(operation\)\)return/);
  assert.match(metadata, /if\(!isSameLocalPolicyWorkspace\(operation\)\)return;invalidateLocalDocumentReadModels\(operation\.clientId,item\.claimId\|\|''\);if\(!isCurrentLocalPolicyOperation\(operation\)\)return/);
  assert.match(upload, /if\(!isSameLocalPolicyWorkspace\(operation\)\)return;[\s\S]*?invalidateLocalDocumentReadModels\(clientId\)/, 'a successful upload still invalidates views if the user changed tabs in the same client context');
});

test('email attachment registration invalidates the document list after creating claim metadata', () => {
  const marker = 'registerClaimDocument:async(record,claim)=>';
  const start = source.indexOf(marker);
  assert.notEqual(start, -1);
  const end = source.indexOf(',openClaimDocument:', start);
  const adapter = source.slice(start, end);
  assert.match(adapter, /await localCustomerRequest\(`\/v1\/claims\/\$\{encodeURIComponent\(claim\.id\)\}\/documents`[\s\S]*?\);invalidateLocalDocumentReadModels\(claim\.clientId\|\|'',claim\.id\)/);
});

test('entering the document module revalidates worker-updated scan and visibility states', () => {
  assert.match(source, /if\(document\.querySelector\('\.screen\.active'\)\?\.id==='documents'\)\{renderLocalDocumentsWorkspace\(\);void loadLocalDocumentsWorkspace\(\)\}/);
});

test('document permission bootstrap stays in a loading state and resumes the list when permissions become ready', () => {
  const load = functionSource('async function loadLocalActiveCapabilities\\(\\)\\{');
  assert.match(viewSource, /localApiCapabilityStatus\(\)!=='loading'\?'No se pudieron verificar los permisos locales/);
  assert.match(viewSource, /workspace\.error=capability==='unavailable'&&localApiCapabilityStatus\(\)!=='loading'\?/);
  assert.match(load, /if\(document\.querySelector\('\.screen\.active'\)\?\.id==='documents'\)\{renderLocalDocumentsWorkspace\(\);void loadLocalDocumentsWorkspace\(\)\}refreshActiveDocumentTemplateWorkspaceAfterCapabilities\(\);refreshActiveApprovalWorkspaceAfterCapabilities\(\);refreshActiveAutomationWorkspaceAfterCapabilities\(\);refreshActiveWorkflowWorkspaceAfterCapabilities\(\);announceLocalCapabilitiesReady\(role\);return\}/, 'the demo Admin fast path refreshes Documents after making its permissions ready');
  assert.match(load, /if\(state\.roleDemo===role&&document\.querySelector\('\.screen\.active'\)\?\.id==='documents'\)\{\s*renderLocalDocumentsWorkspace\(\);\s*if\(localApiCapabilityDecision\('documents\.read'\)==='allowed'\)void loadLocalDocumentsWorkspace\(\);\s*\}/);
  assert.match(source, /localApiCapabilityStatus:\(\)=>localActiveCapabilitiesStatus/);
});

test('document library rendering is lazy-loaded on demand and exposes a retry if its chunk fails', () => {
  assert.doesNotMatch(source, /^import\s+.*document-library-view\.js/m);
  assert.match(source, /import\('\.\/document-library-view\.js'\)\.then\(\(\{createDocumentLibraryView\}\)/);
  assert.match(source, /localDocumentLibraryViewPromise=null;throw error/);
  assert.match(source, /data-document-library-load-error/);
  assert.match(source, /retry\.dataset\.localDocumentsAction='refresh'/);
  assert.match(viewSource, /return Object\.freeze\(\{ render: renderLocalDocumentsWorkspace, load: loadLocalDocumentsWorkspace, dispose: disposeRevalidation \}\)/);
});

test('document library revalidates scan and visibility state on focus or resume only while active and visible', () => {
  const windowListeners = new Map();
  const documentListeners = new Map();
  const timers = new Map();
  let observeRouteChange = null;
  let observerDisconnected = false;
  class MutationObserverFake { constructor(callback) { observeRouteChange = callback; } observe(target, options) { assert.equal(target.id, 'documents'); assert.deepEqual(options, { attributes: true, attributeFilter: ['class'] }); } disconnect() { observerDisconnected = true; } }
  let nextTimer = 0;
  const windowTarget = { addEventListener: (name, callback) => windowListeners.set(name, callback), removeEventListener: name => windowListeners.delete(name), setInterval: callback => { const id = ++nextTimer; timers.set(id, callback); return id; }, clearInterval: id => timers.delete(id) };
  const documentTarget = { visibilityState: 'visible', addEventListener: (name, callback) => documentListeners.set(name, callback), removeEventListener: name => documentListeners.delete(name) };
  let active = false;
  let busy = false;
  let refreshes = 0;
  const dispose = installDocumentLibraryRevalidation({ windowTarget, documentTarget, observeTarget: { id: 'documents' }, MutationObserverClass: MutationObserverFake, isDocumentsActive: () => active, isBusy: () => busy, refresh: () => { refreshes += 1; }, intervalMs: 30_000 });
  windowListeners.get('focus')();
  assert.equal(refreshes, 0, 'another route must not trigger document reads');
  active = true;
  windowListeners.get('focus')();
  assert.equal(refreshes, 1, 'focusing the app while Documents is active refreshes worker-updated state');
  assert.equal(timers.size, 1, 'one 30-second revalidation timer runs for the active file list');
  const tick = [...timers.values()][0];
  busy = true;
  tick();
  assert.equal(refreshes, 1, 'periodic refresh skips active document operations');
  busy = false;
  tick();
  assert.equal(refreshes, 2, 'periodic refresh updates scan and visibility without another user action');
  documentTarget.visibilityState = 'hidden';
  documentListeners.get('visibilitychange')();
  assert.equal(refreshes, 2, 'hidden tabs do not poll the local API');
  assert.equal(timers.size, 0, 'hiding the browser cancels the active timer');
  documentTarget.visibilityState = 'visible';
  documentListeners.get('visibilitychange')();
  assert.equal(refreshes, 3, 'returning to a visible tab revalidates the list');
  assert.equal(timers.size, 1, 'resume starts exactly one timer');
  active = false;
  observeRouteChange();
  assert.equal(timers.size, 0, 'leaving the Documents route cancels its timer');
  dispose();
  assert.equal(windowListeners.size + documentListeners.size, 0, 'disposing removes both listeners');
  assert.equal(observerDisconnected, true, 'disposing disconnects the route observer');
  assert.match(viewSource, /installDocumentLibraryRevalidation\(\{windowTarget:globalThis\.window,documentTarget:globalThis\.document,observeTarget:screen,isDocumentsActive:\(\)=>document\.querySelector\('\.screen\.active'\)\?\.id==='documents'&&workspace\.view!=='activity'&&localApiCapabilityDecision\('documents\.read'\)==='allowed',isBusy:\(\)=>workspace\.loading\|\|workspace\.moreBusy,refresh:\(\)=>loadLocalDocumentsWorkspace\(\)\}\)/);
});
