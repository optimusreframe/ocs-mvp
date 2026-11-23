import { fullDemoShellHtml } from './full-demo-screen-shell-test-fixture.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const html=fullDemoShellHtml;
const demo=readFileSync(resolve(root,'src/full-demo.js'),'utf8');
const demoCss=readFileSync(resolve(root,'src/full-demo.css'),'utf8');
const documentLibraryView=readFileSync(resolve(root,'src/document-library-view.js'),'utf8');

test('document operation shortcuts navigate to their destination modules',()=>{
  const nav=html.match(/<div class="subnav">([\s\S]*?)<\/div>/)?.[1]||'';
  for(const [label,route] of [
    ['Template library','templates'],['Required documents','admin'],
    ['Signature requests','signatures'],['Client uploads','documents'],['Review queue','documents'],
  ]){
    const button=[...nav.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
      .find(([,attrs,content])=>content.includes(label)&&attrs.includes(`data-screen="${route}"`));
    assert.ok(button,`${label} opens ${route}`);
  }
  assert.match(nav,/data-documents-view="files">Claim documents/);
  assert.match(nav,/data-documents-view="activity">Document activity/);
  assert.match(nav,/data-admin-tab-target="required-documents"/);
  assert.match(nav,/Document activity<\/button>/);
  assert.match(nav,/Document activity<\/button>[\s\S]*?data-documents-view="activity"|data-documents-view="activity"[\s\S]*?Document activity/);
  assert.match(nav,/Client uploads[\s\S]*?data-document-file-filter="client-visible"|data-document-file-filter="client-visible"[\s\S]*?Client uploads/);
  assert.match(nav,/Review queue[\s\S]*?data-document-file-filter="needs-review"|data-document-file-filter="needs-review"[\s\S]*?Review queue/);
});

test('document file tabs are semantic controls and filter only labeled demo rows',()=>{
  for(const filter of ['all','client-visible','internal','generated','needs-review']){
    assert.match(html,new RegExp(`<button[^>]*data-document-file-filter="${filter}"[^>]*aria-pressed="(?:true|false)"[^>]*aria-selected="(?:true|false)"`));
  }
  assert.equal((html.match(/data-document-file-row=/g)||[]).length,4);
  assert.equal((html.match(/data-document-folder=/g)||[]).length,4);
  assert.match(html,/data-document-folder-filter aria-label="Filtrar archivos por carpeta"/);
  assert.match(html,/data-document-clear-filters/);
  assert.match(html,/data-document-filter-status aria-live="polite"/);
  assert.match(demo,/const tab=event\.target\.closest\?\.\('#documents \.tabs \[data-document-file-filter\]'\)/);
  assert.match(demo,/function applyDemoDocumentFileFilters\(\)/);
  assert.match(demo,/row\.dataset\.documentFolder===localDemoDocumentFolderFilter/);
  assert.match(demo,/const globalSearch=event\.target\.closest\?\.\('#globalSearch'\)/);
  assert.match(demo,/if\(document\.querySelector\('\.screen\.active'\)\?\.id==='documents'\)applyDemoDocumentFileFilters\(\)/);
  assert.match(demo,/const globalQuery=document\.querySelector\('#globalSearch'\)\?\.value\.trim\(\)\.toLowerCase\(\)\|\|''/);
  assert.match(demo,/\(!globalQuery\|\|text\.includes\(globalQuery\)\)/);
  assert.match(demo,/búsqueda global “\$\{globalQuery\}”/);
  assert.match(demo,/const clear=event\.target\.closest\?\.\('#documents \[data-document-clear-filters\]'\)/);
  assert.match(demo,/if\(clear\)\{localDemoDocumentFolderFilter='all';localDemoDocumentSearch=''/);
  assert.match(demo,/document\.addEventListener\('change',event=>\{/);
  assert.match(demo,/aria-pressed',String\(selected\)/);
  assert.match(demo,/aria-selected',String\(selected\)/);
  assert.match(documentLibraryView,/function renderLocalDocumentActivity\(panel\)/);
  const activityRenderer=documentLibraryView.match(/function renderLocalDocumentActivity\(panel\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.ok(activityRenderer);
  assert.doesNotMatch(activityRenderer,/\.style\./);
  assert.match(activityRenderer,/row\.className='local-document-activity-item'/);
  assert.match(demoCss,/#documents \.local-document-activity-list\{display:grid;gap:10px/);
  assert.match(demoCss,/@media\(max-width:620px\)\{#documents \.local-document-activity-panel/);
  assert.match(documentLibraryView,/Solo eventos sintéticos guardados en esta sesión del navegador\. No es un registro de auditoría del servidor\./);
  assert.match(documentLibraryView,/const relevant=\(state\.activity\|\|\[\]\)\.filter\(item=>\/document\|template\|upload\|signature\/i/);
  assert.match(demo,/const viewLink=event\.target\.closest\?\.\('#documents \.subnav \[data-documents-view\]'\)/);
  assert.match(demo,/const activityRefresh=event\.target\.closest\?\.\('#documents \[data-local-document-activity-refresh\]'\)/);
  assert.match(documentLibraryView,/if\(visualNote\)visualNote\.hidden=showingActivity/);
  assert.match(documentLibraryView,/pagecols\.hidden=true/);
  assert.match(documentLibraryView,/recordPanel\.hidden=showingActivity/);
  assert.match(documentLibraryView,/Eventos de documentos, templates y firmas creados en esta sesión local del demo\./);
  assert.match(documentLibraryView,/screenActions\.hidden=showingActivity/);
  const documentsWorkspace=documentLibraryView.match(/function renderLocalDocumentsWorkspace\(\)[\s\S]*?\n\}/)?.[0]||'';
  assert.doesNotMatch(documentsWorkspace,/\.style\./);
  assert.match(demo,/data-local-document-activity-back/);
});

test('document index sorts, paginates and reports the filtered local result set',()=>{
  const section=html.match(/<section id="documents"[\s\S]*?<\/section>/)?.[0]||'';
  for(let column=0;column<6;column++)assert.match(section,new RegExp(`data-document-sort="${column}"`));
  assert.match(section,/aria-sort="none"/);
  assert.match(section,/data-document-pagination/);
  assert.match(section,/data-document-page="previous"/);
  assert.match(section,/data-document-page="next"/);
  assert.match(section,/data-document-page-status aria-live="polite"/);
  assert.match(demo,/localDemoDocumentSort=\{column:0,direction:'asc'\}/);
  assert.match(demo,/localDemoDocumentPage=0;applyDemoDocumentFileFilters\(\)/);
  assert.match(demo,/matchingRows\.sort\([\s\S]*?localeCompare\(right,undefined,\{numeric:true,sensitivity:'base'\}\)/);
  assert.match(demo,/LOCAL_DEMO_DOCUMENT_PAGE_SIZE=10/);
  assert.match(demo,/row\.hidden=!visibleRows\.has\(row\)/);
  assert.match(demo,/Mostrando \$\{pageStart\+1\}–\$\{pageStart\+visible\} de \$\{matchingRows\.length\}/);
  assert.match(demo,/if\(next\)next\.disabled=localDemoDocumentPage>=pageCount-1/);
  assert.match(demoCss,/#documents \.document-list-pagination\{display:flex/);
  assert.match(demoCss,/@media\(max-width:620px\)\{#documents \.document-list-pagination/);
});

test('permission-scoped API document workspace sorts loaded pages without dropping cursor pagination',()=>{
  const workspace=documentLibraryView.match(/function renderLocalDocumentsWorkspace\(\)[\s\S]*?\n\}/)?.[0]||'';
  const loader=documentLibraryView.match(/async function loadLocalDocumentsWorkspace\(append=false\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(workspace,/Ordenar resultados cargados/);
  assert.match(workspace,/translatePortalPreviewText\(label,state\.uiLanguage\)/);
  assert.match(workspace,/state\.uiLanguage==='en'\?`\$\{workspace\.items\.length\} document\(s\) loaded/);
  assert.match(workspace,/workspace\.sort===value/);
  assert.match(workspace,/sortDocumentList\(canProjectLocalDocuments\?workspace\.items:\[\],workspace\.sort\)/);
  assert.match(workspace,/roleCapability==='allowed'&&workspace\.actor===localApiDemoActor\(\)/);
  assert.match(documentLibraryView,/Object\.assign\(workspace,redactDocumentListOnDeniedRead\(workspace,error\.status\)\)/);
  assert.match(workspace,/if\(workspace\.nextCursor\)[\s\S]*?more\.dataset\.localDocumentsAction='more'/);
  assert.match(demo,/document\.addEventListener\('click',[\s\S]*?documentsAction\.dataset\.localDocumentsAction==='more'\)void loadLocalDocumentsWorkspace\(true\)/);
  assert.match(documentLibraryView,/documentListQuery\(\{documentType:workspace\.documentType,status:workspace\.status,classification:workspace\.classification,q:workspace\.query,cursor:append\?workspace\.nextCursor:null,limit:25\}\)/);
  assert.match(demo,/function localDocumentListFilterKey\(\)\{const params=new URLSearchParams\(\)/);
  assert.match(demo,/function localDocumentListWorkspace\(\)\{localDocumentListWorkspacePromise \|\|= import\('\.\/document-list-workspace\.js'\)/);
  assert.match(loader,/filters=localDocumentListFilterKey\(\)/);
  assert.match(loader,/workspace\.filterKey=filters/);
  assert.match(loader,/filters,currentFilters:localDocumentListFilterKey\(\)/);
  assert.match(loader,/filters===localDocumentListFilterKey\(\)/);
  assert.match(workspace,/workspace\.filterKey!==currentFilterKey/);
  assert.match(workspace,/documento\(s\) cargado\(s\)/);
});

test('opening a document claim rechecks actor and capability before projecting the claim into Client 360',()=>{
  const open=demo.match(/async function openLocalDocumentClaim\(claimId,targetTab='documents'\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(open,/if\(!localApiHasCapability\('claims\.read'\)\)/);
  assert.match(open,/actor!==localApiDemoActor\(\)\|\|!localApiHasCapability\('claims\.read'\)/);
  assert.match(open,/result\.body\?\.id!==claimId\|\|!result\.body\.clientId/);
  const projection=demo.match(/function openLocalApiClaimInWorkspace\(claimIdOrRecord,edit=false,detailTab='tasks'\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(projection,/if\(!localApiHasCapability\('claims\.read'\)\)/);
  assert.ok(projection.indexOf("localApiHasCapability('claims.read')")<projection.indexOf('localCustomerWorkspace.actor='));
});

test('editing a claim from the portfolio loads its policyholder and policy choices before rendering the editor',()=>{
  const projection=demo.match(/function openLocalApiClaimInWorkspace\(claimIdOrRecord,edit=false,detailTab='tasks'\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(projection,/localCustomerWorkspace\.editing=false/,'do not render an edit form with stale or uninitialized association choices');
  assert.match(projection,/if\(edit\)\{void openLocalClaimEditForm\(claim\);return\}/,'portfolio Edit must run the scoped association-choice loader');
  assert.doesNotMatch(projection,/localCustomerWorkspace\.editing=edit\?\{kind:'claims',id:claimId\}:false/,'do not bypass the guarded edit-form loader');
  const editorLoader=demo.match(/async function openLocalClaimEditForm\(claim\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(editorLoader,/captureLocalCustomerMutationContext\('claims','claims\.write'\)/);
  assert.match(editorLoader,/localCustomerRequest\(`\/v1\/policies\?/);
  assert.match(editorLoader,/\/policyholders\?status=active/);
  assert.match(editorLoader,/\/policyholders\?status=archived/);
  assert.match(editorLoader,/if\(isCurrent\(\)\)renderLocalCustomerWorkspace\(\)/);
});

test('document upload creates a synthetic metadata record without selecting or saving file bytes',()=>{
  assert.match(demo,/const upload=event\.target\.closest\?\.\('#documents \[data-action="upload"\]'\)/);
  assert.match(demo,/openForm\('new-document',null,\{title:'Documento sintético de prueba',fileName:'evidencia-sintetica-demo\.pdf'/);
  assert.match(demo,/\['documentType',\s*'Tipo de documento',\s*'select',\s*true/);
  assert.match(demo,/\['fileName',\s*'Nombre de archivo sintético',\s*'text',\s*true/);
  assert.match(demo,/No se seleccionan ni guardan archivos reales, y nada se envía a servicios externos\./);
  assert.doesNotMatch(demo,/\['fileName','Archivo local · vista temporal','file'/);
  assert.match(demo,/if \(config\.kind === 'document' && !values\.fileName\) values\.fileName = existing\?\.fileName \|\| 'archivo-demo\.pdf'/);
  assert.match(html,/data-document-search-input aria-label="Buscar archivos del expediente demo"/);
  assert.match(html,/data-document-search-form/);
  assert.equal((html.match(/<option value="[^"]+">Estimates<\/option>/g)||[]).length,1);
  assert.match(demo,/document\.addEventListener\('submit',event=>\{\s*const form=event\.target\.closest\?\.\('#documents \[data-document-search-form\]'\)/);
  assert.match(demo,/localDemoDocumentSearch=input\?\.value\.trim\(\)\.toLowerCase\(\)\|\|'';applyDemoDocumentFileFilters\(\)/);
  assert.match(demo,/function renderLocalDemoDocumentRows\(\)/);
  assert.match(demo,/row\.dataset\.documentSearchText=/);
  assert.match(demo,/const preview=event\.target\.closest\?\.\('#documents \[data-document-preview-demo\]'\)/);
  assert.match(demo,/if\(config\.kind==='document'&&document\.querySelector\('\.screen\.active'\)\?\.id==='documents'\)renderLocalDocumentsWorkspace\(\)/);
});

test('portal photo metadata enters the main review queue and review keeps it internal',()=>{
  assert.match(demo,/reviewPortalPhotoMetadata\(state\.documents\[index\],now\(\)\)/);
  assert.match(demo,/function portalPhotoUpload\(\)[\s\S]*?import\('\.\/portal-photo-upload\.js'\)/);
  assert.match(demo,/item\.origin==='customer_portal'\?'needs-review'/);
  assert.match(demo,/view\.dataset\.documentReviewDemo=item\.id/);
  assert.match(demo,/Marcar revisado · mantener interno/);
  assert.ok(demo.includes("discard.dataset.documentMetadataDiscard=item.id"));
  assert.ok(demo.includes("const isPortalVisible=visiblePortalDocuments([item],item.relatedClaim||'').length>0"));
  assert.ok(demo.includes("isPortalVisible?'client-visible'"));
  assert.match(demo,/nada puede publicarlo en el portal|no puede publicarlo en el portal/);
});

test('saved template mappings join the local template CRUD list',()=>{
  assert.match(html,/id="templates"[\s\S]*data-action="save-template">Save mapping/);
  assert.match(demo,/state\.templateMappings = mappings; state\.templateMappingSavedAt = now\(\);\s*saveSimulationRecord\('template'/);
  assert.match(demo,/makeRecordPanel\('documents', 'Templates creados en esta demo', state\.templates, 'template'/);
  assert.match(demo,/template: 'new-template'/);
  assert.match(demo,/if \(formForKind\[kind\]\) actions\.append\(safeButton\('Editar'/);
  assert.match(demo,/actions\.append\(safeButton\('Eliminar', 'btn sm danger', 'delete', record\.id\)\)/);
  assert.match(demo,/askConfirmation\('Eliminar elemento de demo', message, \(\) => doDeleteConfirmed\(kind, id\), 'Eliminar'\)/);
});
