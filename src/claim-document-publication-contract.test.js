import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('./full-demo.js', import.meta.url), 'utf8');
const api = await readFile(new URL('../server/app.js', import.meta.url), 'utf8');
const renderer = source.match(/function renderLocalClaimLinkedDetails\(claim\)\{[\s\S]*?\nfunction createLocalClaimLinkedForm/)?.[0] ?? '';
const publication = source.match(/async function saveLocalClaimDocumentPublication\(form\)\{[\s\S]*?\n\}/)?.[0] ?? '';
const metadata = source.match(/async function saveLocalClaimLinkedForm\(form\)\{[\s\S]*?\n\}/)?.[0] ?? '';
const archive = source.match(/async function archiveLocalClaimLinkedItem\(button\)\{[\s\S]*?\n\}/)?.[0] ?? '';
const publicationRoute = api.match(/app\.put\('\/v1\/claims\/:claimId\/documents\/:documentId\/publication'[\s\S]*?\n  \}\);/)?.[0] ?? '';
const metadataRoute = api.match(/app\.patch\('\/v1\/claims\/:claimId\/documents\/:documentId'[\s\S]*?\n  \}\);/)?.[0] ?? '';

test('claim document portal controls require a clean eligible file and an explicit linked-recipient confirmation', () => {
  assert.match(renderer, /item\.documentType!=='generated_template'&&item\.status==='available_internal'&&item\.scanStatus==='clean'&&item\.classification==='customer_shareable'/);
  assert.match(renderer, /select\.name='policyholderId';select\.required=true/);
  assert.match(renderer, /confirm\.name='confirmed';confirm\.required=true/);
  assert.match(publication, /values\.get\('confirmed'\)!=='on'/);
  assert.match(publication, /detail\.publicationPolicyholders\|\|\[\]\)\.some\(person=>person\.id===policyholderId\)/);
  assert.match(renderer, /no envía email, SMS ni archivos a servicios externos/);
});

test('claim publication is bound to the visibility revision and the API rechecks tenant, permissions, file state and policyholder links', () => {
  assert.match(publication, /'if-match':`"\$\{item\.visibilityRevision\}"`/);
  assert.match(publication, /body:JSON\.stringify\(\{visibility,policyholderId,confirmed:true\}\)/);
  assert.match(publicationRoute, /requirePermission\(request,reply,'documents\.publish'\)/);
  assert.match(publicationRoute, /setDocumentPublication\(current,claim,request\.body,expectedRevision/);
  assert.match(publicationRoute, /linkedPolicyholders/);
  assert.match(publicationRoute, /if\(!updated\)throw fail\(412/);
  assert.match(publicationRoute, /await audit\(db,request,publication\.events\[0\]\.type/);
});

test('document metadata edit and archive/restore use both document versions and require confirmation for status changes', () => {
  assert.match(metadata, /headers\['if-match'\]=kind==='documents'\?`"\$\{version\}-\$\{form\.dataset\.visibilityRevision\}"`/);
  assert.match(metadataRoute, /parseIfMatchPair\(request\.headers\['if-match'\]\)/);
  assert.match(metadataRoute, /current\.version!==expectedVersion\|\|current\.visibilityRevision!==expectedVisibilityRevision/);
  assert.match(archive, /window\.confirm\(`¿Quieres \$\{label\}\?/);
  assert.match(archive, /const etag=documentRecord\?`"\$\{button\.dataset\.version\}-\$\{button\.dataset\.visibilityRevision\}"`/);
  assert.match(metadataRoute, /await audit\(db,request,event,'document'/);
});
