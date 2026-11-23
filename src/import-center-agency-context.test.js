import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const demo = readFileSync(resolve(root, 'src/full-demo.js'), 'utf8');
const view = readFileSync(resolve(root, 'src/import-studio-view.js'), 'utf8');

test('Import Center workspace context includes both demo identities, agency, permissions, and policy', () => {
  assert.match(demo, /function localImportWorkspaceContextKey\(actorKey=localImportBatches\.actor\)\{[\s\S]*?localApiDemoActor\(\).*?actorKey.*?localImportActor\(actorKey\).*?staffAuthSession\.snapshot\.mode[\s\S]*?agencyId:staffAuthSession\.snapshot\.selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID[\s\S]*?accessPolicy:localActiveAccessPolicy/);
  assert.match(demo, /\['clients\.read','claims\.read','agency\.access\.manage','claims\.import\.review'\]/);
});

test('agency changes invalidate Import Center pages, cursors, previews, and in-flight requests', () => {
  assert.match(demo, /function syncLocalImportWorkspaceContext\(\)[\s\S]*?localImportBatches\.requestToken\+\+[\s\S]*?localImportRecords\.sequence\+\+[\s\S]*?localImportReversalPreview[\s\S]*?localImportApiPreview[\s\S]*?localImportSyncCheckpoints\.sequence\+\+[\s\S]*?localImportSyncHistory\.sequence\+\+/);
  assert.match(demo, /function syncLocalImportWorkspaceContext\(\)[\s\S]*?const csv=importPreviewTools\?\.csvStatus\(\);if\(previous\|\|csv\?\.rows\.length\|\|csv\?\.busy\|\|csv\?\.error\)clearImportCsv\(\)/, 'a tenant, actor, role, policy, or auth-mode change purges in-memory CSV rows and invalidates parsing');
  assert.match(demo, /function renderImportStudio\(requestedStep\)\{\s*syncLocalCustomerAgencyContext\(\);\s*syncLocalImportWorkspaceContext\(\)/);
  assert.match(demo, /function importReviewPreview\(\)[\s\S]*?localImportApiPreview\.context===localImportWorkspaceContextKey\(\)/);
});

test('Import Center batches and records pagination binds cursor pages to the current context', () => {
  const batches = demo.match(/async function refreshLocalImportBatches\(\{append=false\}=\{\}\)[\s\S]*?\n}\nasync function openLocalImportBatch/)?.[0] || '';
  const records = demo.match(/async function refreshLocalImportRecords\(reset=true\)[\s\S]*?\n}\nasync function exportLocalImportRecords/)?.[0] || '';
  assert.ok(batches);
  assert.ok(records);
  for (const body of [batches, records]) {
    assert.match(body, /syncLocalImportWorkspaceContext\(\)/);
    assert.match(body, /context===localImportWorkspaceContextKey\((?:actorKey|selectedActor)\)/);
    assert.match(body, /if\(!isCurrent\(\)\)return/);
  }
  assert.match(view, /localImportRecords\.context/);
  assert.match(demo, /localImportRecords\.context=context/);
});

test('legacy import drafts require a client decision and offer a source-aware rebuild path', () => {
  assert.match(demo, /action==='rebuild'/);
  assert.match(demo, /item\.sourceMode==='csv_upload'/);
  assert.match(demo, /customerMatches:\{\}\};save\(\)/);
  assert.match(demo, /cancelled and its staged rows cleared/);
  assert.match(view, /needsIdentityReview/);
  assert.match(view, /Cancel and rebuild proposal/);
  assert.match(view, /Re-upload the original CSV/);
  assert.match(view, /if\(!needsIdentityReview\)card\.append\(button\('Aprobar y aplicar demo'/);
});

test('Import Center proposals, reversals, exports, previews, and checkpoint actions discard stale agency results', () => {
  const batchAction = demo.match(/async function actOnLocalImportBatch\(button\)[\s\S]*?\n}\nasync function previewLocalImportReversal/)?.[0] || '';
  const checkpointAction = demo.match(/async function actOnLocalImportSyncCheckpoint\(button\)[\s\S]*?\n}\nasync function refreshLocalImportBatches/)?.[0] || '';
  const exportRecords = demo.match(/async function exportLocalImportRecords\(button\)[\s\S]*?\n}\nasync function downloadAuthorizedClaimsCsv/)?.[0] || '';
  const preview = demo.match(/async function refreshLocalImportPreview\(\)[\s\S]*?\n}\nlet importStudioView/)?.[0] || '';
  for (const body of [batchAction, checkpointAction, exportRecords, preview]) {
    assert.ok(body);
    assert.match(body, /localImportWorkspaceContextKey/);
    assert.match(body, /isCurrent\(\)/);
  }
  assert.match(demo, /async function previewLocalImportReversal\(button\)\{\s*syncLocalImportWorkspaceContext\(\)/);
});

test('provider sync proposals are tenant fenced, explicitly selected, converted to drafts, and routed to Import Center review', () => {
  const refresh = demo.match(/async function refreshLocalProviderImportProposals\(\{append=false\}=\{\}\)[\s\S]*?\n}\nfunction resetLocalProviderImportProposals/)?.[0] || '';
  const convert = demo.match(/async function convertLocalProviderImportProposal\(button\)[\s\S]*?\n}\nasync function refreshLocalImportSyncCheckpoints/)?.[0] || '';
  assert.ok(refresh);
  assert.ok(convert);
  assert.match(demo, /async function previewLocalProviderImportProposal\(proposalId\)/);
  assert.match(demo, /delete currentPreviews\[proposalId\]/);
  assert.match(demo, /previewByProposal:\{\.\.\.localProviderImportReview\.previewByProposal,\[proposalId\]:\{error:error\.message/);
  assert.match(refresh, /provider-sync-proposals/);
  assert.match(refresh, /reconciledConversions/);
  assert.match(refresh, /converted:append\?\{\.\.\.localProviderImportReview\.converted,\.\.\.reconciledConversions\}:reconciledConversions/);
  assert.match(refresh, /actorKey===localImportBatches\.actor&&role===state\.roleDemo/);
  assert.match(refresh, /context===localImportWorkspaceContextKey\(actorKey\)/);
  assert.match(convert, /data-provider-source-record\]:checked/);
  assert.match(convert, /if\(!selected\.length\)/);
  assert.match(convert, /if-match/);
  assert.match(convert, /provider-sync-proposals\/\$\{encodeURIComponent\(proposal\.id\)\}\/convert/);
  assert.match(convert, /createNewClientIds\.push\(recordId\)/);
  assert.match(convert, /Choose whether to create or match a client for every selected row/);
  assert.match(demo, /provider-sync-proposals\/\$\{encodeURIComponent\(proposal\.id\)\}\/preview/);
  assert.match(demo, /reviewed\.mappingVersion!==localProviderFieldMappings\.version/);
  assert.match(demo, /previewByProposal:\{\}/);
  assert.match(convert, /const expectedMode=proposal\.demoFixture\?'demo_fixture':'provider_sync_review'/);
  assert.match(convert, /\['draft','pending','applied','rejected','cancelled','reversed'\]\.includes\(batch\.status\)/);
  assert.match(convert, /The existing Import Center batch is/);
  assert.match(convert, /actorKey===localImportBatches\.actor&&role===state\.roleDemo/);
  assert.match(demo, /button\.dataset\.providerProposalConvert\)\{void convertLocalProviderImportProposal\(button\)/);
  assert.match(demo, /button\.dataset\.providerProposalOpenBatch\)\{state\.importWorkspace=\{\.\.\.importWorkspace\(\),step:7\};save\(\);void openLocalImportBatch\(button\.dataset\.providerProposalOpenBatch\)/);
  assert.match(view, /dataset\.providerProposalSource/);
  assert.match(view, /dataset\.providerSourceRecord/);
  assert.match(view, /dataset\.providerClientMatch/);
  assert.match(view, /Choose a client action…/);
  assert.match(view, /no identity is inferred from name or address/);
  assert.match(view, /Create a new client from this reviewed record/);
  assert.match(view, /Choose exactly one action for every candidate/);
  assert.match(view, /row\.clientDecision==='match_existing'/);
  assert.match(view, /Create a new client from this reviewed row/);
  assert.match(demo, /createNewClientIds=sourceRecordIds\.filter\(recordId=>decisions\[recordId\]==='__new__'\)/);
  assert.match(view, /No hay propuestas de proveedor pendientes para esta fuente/);
  assert.match(view, /providerProposalFixture/);
  assert.match(view, /providerProposalPreview/);
  assert.match(view, /rowReview\.status!=='new_candidate'/);
  assert.match(view, /createElement\('details'\)/);
  assert.match(view, /View normalized fields/);
  assert.match(view, /Source record ID/);
  assert.match(view, /Mapped source values are validated against the current agency schema/);
  assert.match(view, /Review mapped custom fields/);
  assert.match(view, /previewCurrent/);
  assert.match(view, /proposal\.conversion\?\{id:proposal\.conversion\.batchId/);
  assert.match(view, /Applied after independent approval/);
  assert.match(view, /terminal batch/);
  assert.match(view, /configuration only/);
  assert.match(demo, /function loadLocalProviderImportFixture\(\)/);
  assert.match(demo, /local-fixture-\$\{crypto\.randomUUID\(\)\}/);
  assert.match(demo, /localCustomerRequest\('\/v1\/import-center\/preview'/);
  assert.match(demo, /demoFixture\)\{const workspace=importWorkspace\(\);result=await localCustomerRequest\('\/v1\/import-center\/batches'/);
});

test('linked provider batch loads by its exact tenant-scoped ID, stays pinned across paging, and can retry', () => {
  const open = demo.match(/async function openLocalImportBatch\(batchId\)[\s\S]*?\n}\nasync function refreshLocalImportRecords/)?.[0] || '';
  const refresh = demo.match(/async function refreshLocalImportBatches\(\{append=false\}=\{\}\)[\s\S]*?\n}\nasync function openLocalImportBatch/)?.[0] || '';
  assert.ok(open);
  assert.match(open, /syncLocalImportWorkspaceContext\(\)/);
  assert.match(open, /localImportWorkspaceContextKey\(actorKey\)/);
  assert.match(open, /role===state\.roleDemo/);
  assert.match(open, /\/v1\/import-center\/batches\/\$\{encodeURIComponent\(batchId\)\}/);
  assert.match(open, /result\.body\?\.id!==batchId/);
  assert.match(open, /focusError/);
  assert.match(open, /localImportBatches\.items=\[result\.body/);
  assert.match(refresh, /localImportBatches\.focusBatchId/);
  assert.match(refresh, /\/v1\/import-center\/batches\/\$\{encodeURIComponent\(localImportBatches\.focusBatchId\)\}/);
  assert.match(demo, /button\.dataset\.importBatchDetailRetry\)\{void openLocalImportBatch\(button\.dataset\.importBatchDetailRetry\)/);
  assert.match(view, /Loading the linked Import Center batch/);
  assert.match(view, /Retry linked batch/);
  assert.match(demo, /focusBatchId:'',focusBusy:false,focusError:''/);
});
