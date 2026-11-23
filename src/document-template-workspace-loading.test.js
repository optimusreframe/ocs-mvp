import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const templateView = await readFile(new URL('./document-template-view.js', import.meta.url), 'utf8');

function functionSource(signature) {
  return source.match(new RegExp(`${signature}[\\s\\S]*?\\n\\}`))?.[0] || '';
}

test('document template workspace loads only when the template route needs its client', () => {
  assert.match(source, /import\('\.\/document-template-view\.js'\)/);
  assert.match(source, /document\.querySelector\('\.screen\.active'\)\?\.id!=='templates'\)return/);
  assert.match(templateView, /export function createDocumentTemplateView\(getContext\)/);
  assert.doesNotMatch(source, /^import\s+.*from\s+['"]\.\/document-template-workspace\.js['"]/m);
  assert.match(source, /function documentTemplateWorkspaceModule\(\)\{documentTemplateWorkspaceModulePromise\|\|=import\('\.\/document-template-workspace\.js'\)/);
  assert.match(source, /!documentTemplateClientPromise\|\|documentTemplateClientPromise\.agencyId!==agencyId/);
  assert.match(source, /createDocumentTemplateWorkspace\(\{agencyId,fetchImpl:/);
  assert.match(source, /documentTemplateWorkspaceModule\(\);if\(!documentTemplateRequestIsCurrent/);
});

test('a failed lazy template import clears cached promises so the UI retry can load it again', () => {
  assert.match(source, /import\('\.\/document-template-workspace\.js'\)\.catch\(error=>\{documentTemplateWorkspaceModulePromise=null;documentTemplateClientPromise=null;throw error\}\)/);
  assert.match(source, /\.catch\(error=>\{if\(documentTemplateClientPromise===promise\)documentTemplateClientPromise=null;throw error\}\)/);
});

test('an active template route resumes its local API reads after role capabilities finish loading', () => {
  const refresh = functionSource('function refreshActiveDocumentTemplateWorkspaceAfterCapabilities\\(\\)\\{');
  const capabilities = functionSource('async function loadLocalActiveCapabilities\\(\\)\\{');
  assert.match(refresh, /if\(document\.querySelector\('\.screen\.active'\)\?\.id!=='templates'\)return/);
  assert.match(refresh, /renderLocalDocumentTemplates\(\);\s*if\(localActiveCapabilitiesStatus!=='ready'\)return;\s*void loadLocalDocumentTemplates\(\);\s*void loadLocalDocumentTemplateClaims\(\)/);
  assert.match(source, /if\(localDocumentTemplateWorkspace\.context&&localDocumentTemplateWorkspace\.context!==currentContext\)/);
  assert.match(templateView, /add\('button','btn','Cancelar'\)/);
  assert.match(capabilities, /refreshActiveDocumentTemplateWorkspaceAfterCapabilities\(\);refreshActiveApprovalWorkspaceAfterCapabilities\(\);refreshActiveAutomationWorkspaceAfterCapabilities\(\);refreshActiveWorkflowWorkspaceAfterCapabilities\(\);announceLocalCapabilitiesReady\(role\);return\}/, 'the synchronous Admin demo path refreshes templates and dependent workspaces');
  assert.match(capabilities, /if\(state\.roleDemo===role\)refreshActiveDocumentTemplateWorkspaceAfterCapabilities\(\)/, 'the asynchronous role-permission path refreshes templates');
});

test('template list filter changes supersede pending reads and scope changes clear the prior search', () => {
  const load = source.match(/async function loadLocalDocumentTemplates\(append=false\)\{[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(load);
  assert.match(load, /const status=localDocumentTemplateWorkspace\.status,query=localDocumentTemplateWorkspace\.query\.trim\(\),cursor=append\?localDocumentTemplateWorkspace\.cursor:null/);
  assert.match(load, /client\.list\(\{status,q:query,limit:50,cursor\}\)/);
  assert.doesNotMatch(load, /if\(localDocumentTemplateWorkspace\.loading\)return/);
  assert.match(load, /if\(append&&\(!localDocumentTemplateWorkspace\.cursor\|\|localDocumentTemplateWorkspace\.loading\)\)return/);
  assert.match(load, /localDocumentTemplateWorkspace\.loadedStatus=status;localDocumentTemplateWorkspace\.loadedQuery=query/);
  assert.match(source, /localDocumentTemplateWorkspace\.status='draft';localDocumentTemplateWorkspace\.query='';localDocumentTemplateWorkspace\.editing=null/);
});

test('generating a claim document invalidates the global document library before showing success', () => {
  const generate = source.match(/async function generateLocalClaimTemplateDocument\(item,claimId\)\{[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(generate);
  assert.match(source, /function invalidateLocalDocumentLibrary\(clearFilters=false\)\{localDocumentsWorkspace\.request\+\+;localDocumentsWorkspace\.items=\[\];localDocumentsWorkspace\.nextCursor=null;localDocumentsWorkspace\.loaded=false;localDocumentsWorkspace\.loading=false;localDocumentsWorkspace\.moreBusy=false;localDocumentsWorkspace\.error=''/);
  assert.match(generate, /invalidateLocalDocumentReadModels\(generatedClaimClientId,claimId\)/);
  assert.match(generate, /Se actualizará la biblioteca documental al abrirla/);
  assert.ok(generate.indexOf('invalidateLocalDocumentLibrary()') < generate.indexOf('localDocumentTemplateWorkspace.generatedMessage=`Documento guardado'));
});

test('claim document edits, archival, and portal publication invalidate the shared document library', () => {
  const save = source.match(/async function saveLocalClaimLinkedForm\(form\)\{[\s\S]*?\n\}/)?.[0] || '';
  const archive = source.match(/async function archiveLocalClaimLinkedItem\(button\)\{[\s\S]*?\n\}/)?.[0] || '';
  const publication = source.match(/async function saveLocalClaimDocumentPublication\(form\)\{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(save, /if\(kind==='documents'\)invalidateLocalDocumentReadModels\(localCustomerWorkspace\.clientId,claimId\)/);
  assert.match(archive, /if\(documentRecord\)invalidateLocalDocumentReadModels\(localCustomerWorkspace\.clientId,claimId\)/);
  assert.match(publication, /reconcileCommittedScopedMutation\(\{isCurrent,invalidate:/);
});
