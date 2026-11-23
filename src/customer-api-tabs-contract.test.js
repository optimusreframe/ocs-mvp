import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = (await Promise.all([readFile(new URL('./full-demo.js', import.meta.url), 'utf8'),readFile(new URL('./customer-workspace-view.js', import.meta.url), 'utf8')])).join('\n');
const customerView = await readFile(new URL('./customer-workspace-view.js', import.meta.url), 'utf8');
const customerPolicyI18n = await readFile(new URL('./customer-policy-intake-i18n.js', import.meta.url), 'utf8');
const claimCreateView = await readFile(new URL('./staff-claim-create-view.js', import.meta.url), 'utf8') + '\n' + await readFile(new URL('./staff-claim-create-fields.js', import.meta.url), 'utf8');
const tabList = source.match(/const localCustomerTabs=\[([\s\S]*?)\];/)?.[1] ?? '';
const loader = source.match(/async function loadLocalCustomerTab\(tab=localCustomerWorkspace\.tab,append=false\)\{([\s\S]*?)\nasync function loadMoreLocalPolicyDocuments/)?.[1] ?? '';
const renderer = source.match(/function renderLocalCustomerWorkspace\(\)\{([\s\S]*?)\nfunction renderLocalCustomFields/)?.[1] ?? '';
const requestScope = await readFile(new URL('./customer-tab-request-scope.js', import.meta.url), 'utf8');
const relationInvalidation = await readFile(new URL('./customer-relation-read-model-invalidation.js', import.meta.url), 'utf8');
const entitySave = source.match(/async function saveLocalCustomerEntity\(form\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
const entityForm = source.match(/function createLocalCustomerEntityForm\(kind,item\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
const customerNoteSave = source.match(/async function saveLocalCustomerNoteEdit\(form\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
const customerNoteStatus = source.match(/async function changeLocalCustomerNoteStatus\(button\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
const customerNoteLookup = source.match(/function localCustomerNoteById\(noteId\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
const staffAuthBoot = source.match(/function bootStaffAuthSession\(\)\{([\s\S]*?)\n\}/)?.[1] ?? '';

test('Customer 360 restores its directory after a direct route load waits for demo auth and capabilities', () => {
  assert.match(staffAuthBoot, /await staffAuthSession\.inspect\(\)/);
  assert.match(staffAuthBoot, /if\(staffAuthSession\.snapshot\.mode==='demo'\)\{\s*await loadLocalActiveCapabilities\(\);\s*if\(document\.querySelector\('\.screen\.active'\)\?\.id==='customer'\)renderLocalCustomerWorkspace\(\)/);
});

test('Customer 360 renderer receives its selected-client availability dependency', () => {
  assert.match(customerView, /const context=getContext\(\)/, 'the lazy renderer obtains its current host context');
  for (const dependency of ['customerClientAvailability', 'resolveCustomerTabSelection', 'invalidateRequestContext', 'clearCustomerDataOnActorChange', 'customerDirectoryOptionLabels', 'readClientCreateAttempt', 'claimDisplayReference', 'customerNoteLinkedClaimId', 'customerRecordMatchesId', 'normalizeCustomerClaimFilters', 'policySourceDocumentAction', 'translateCustomerClaimsText']) {
    assert.match(source, new RegExp(`customerWorkspaceView=createCustomerWorkspaceView\\(\\(\\)=>\\(\\{[^\\n]*\\b${dependency}\\b`), `${dependency} is supplied to the lazy renderer`);
    assert.match(customerView, new RegExp(`const \\{[^\\n]*\\b${dependency}\\b[^\\n]*\\}=context`), `${dependency} is read from the renderer context`);
  }
  assert.match(customerView, /import \{ customerTabClientAvailable \} from '\.\/customer-tab-navigation\.js'/, 'the tab availability policy is directly imported to avoid a stale dynamic-injection value during HMR');
  assert.match(customerView, /const \{renderOfflineCustomerDossier,normalizeOfflineCustomerCollections\}=offlineCustomerDossierModule/);
});

test('Customer 360 keeps the eight original tabs plus direct client tasks in the API dossier', () => {
  for (const [key, label] of [
    ['profile', 'Cliente'], ['claims', 'Claims'], ['tasks', 'Tareas de cliente'], ['documents', 'Documentos'], ['properties', 'Propiedades'],
    ['policies', 'Pólizas'], ['mortgages', 'Hipotecas'], ['activity', 'Actividad'], ['notes', 'Notas internas'],
  ]) {
    assert.match(tabList, new RegExp(`\\['${key}','${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}'\\]`), `tab ${key} remains visible in the dossier map`);
  }
  assert.equal([...tabList.matchAll(/\['[a-z]+','[^']+'\]/g)].length, 9, 'the dossier does not silently drop or duplicate a tab');
});

test('Customer 360 archive actions name the property or policy and have reversible translations', () => {
  assert.match(renderer, /const entityLabel=localCustomerWorkspace\.tab==='properties'\?'propiedad':'póliza';archive\.textContent=item\.status==='archived'\?`Restaurar \$\{entityLabel\}`:`Archivar \$\{entityLabel\}`/);
  for (const [spanish, english] of [['Archivar propiedad', 'Archive property'], ['Archivar póliza', 'Archive policy'], ['Restaurar propiedad', 'Restore property'], ['Restaurar póliza', 'Restore policy']]) {
    assert.ok(customerPolicyI18n.includes(`['${spanish}', '${english}']`), `${spanish} must have a contextual English label`);
  }
});

test('Customer 360 directory searches every visible client and keeps cursor pages bound to the active query', () => {
  const directoryLoader = source.match(/async function loadLocalClientDirectory\(force=false,query=localClientDirectory\.query\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const directoryPager = source.match(/async function loadMoreLocalClientDirectory\(\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(source, /import \{ customerDirectoryQuery, normalizeCustomerDirectoryQuery \} from '\.\/customer-directory-query\.js'/);
  assert.match(source, /data-local-client-directory-search/);
  assert.match(source, /data-local-client-directory-clear/);
  assert.match(directoryLoader, /localClientDirectory\.query=normalizeCustomerDirectoryQuery\(query\)/);
  assert.match(directoryLoader, /customerDirectoryQuery\(\{q:localClientDirectory\.query,limit:100\}\)/);
  assert.match(directoryPager, /customerDirectoryQuery\(\{q:directory\.query,cursor,limit:100\}\)/);
  assert.match(source, /if\(!localApiHasCapability\('clients\.read'\)\)\{localCustomerWorkspace\.message='Tu rol demo no puede buscar clientes\.'/);
  assert.match(source, /localClientDirectory\.query\?'No se encontraron clientes para esta búsqueda/);
});

test('Customer 360 blocks new-client intake while the authorized directory is loading or unavailable', () => {
  assert.match(customerView, /const directoryUnavailable=Boolean\(localClientDirectory\.busy\|\|localClientDirectory\.error\)/);
  assert.match(customerView, /addClient\.disabled=Boolean\([\s\S]*?directoryUnavailable\)/);
  assert.match(customerView, /directoryUnavailable\?translateCustomerPolicyIntakeText\(localClientDirectory\.busy\?'Espera a que termine la consulta del directorio antes de crear un cliente\.'\s*:\s*'Reintenta el directorio antes de crear un cliente\.'/);
  const intakeHandler=source.match(/const newClient=event\.target\.closest\?\.\('\[data-local-client-intake-open\]'\);([\s\S]*?)const retryClientCreateRecovery/)?.[1]??'';
  assert.match(intakeHandler, /if\(localClientDirectory\.busy\|\|localClientDirectory\.error\)/, 'the event handler repeats the availability guard');
  assert.match(intakeHandler, /Reintenta el directorio antes de crear un cliente\./);
  assert.match(customerPolicyI18n, /\['Espera a que termine la consulta del directorio antes de crear un cliente\.', 'Wait for the directory check to finish before creating a customer\.'\]/);
  assert.match(customerPolicyI18n, /\['Reintenta el directorio antes de crear un cliente\.', 'Retry the directory before creating a customer\.'\]/);
});

test('every Customer 360 tab resolves through its selected-client API route', () => {
  assert.match(loader, /const clientId=localCustomerWorkspace\.clientId/);
  assert.match(loader, /customerClientAvailability\(actor,localCustomerWorkspace\.clientId,localClientDirectory\)/);
  assert.match(loader, /if\(tab==='profile'\)\{\s*const profile=await localCustomerRequest\(`\/v1\/clients\/\$\{clientId\}`\)/);
  assert.match(loader, /else if\(tab==='claims'\)\{const query=customerClaimsQuery\(\{clientId,filters:localCustomerWorkspace\.claimFilters\}\);value=await page\(`\/v1\/claims\?\$\{query\}`,true\)\}/);
  assert.match(loader, /else if\(tab==='documents'\)\{const \{appendDocumentListPage,documentListQuery,validateDocumentListPage\}=await localDocumentListWorkspace\(\);const query=documentListQuery\(\{clientId,limit:25/);
  assert.match(loader, /localCustomerRequest\(`\/v1\/documents\?\$\{query\}`\)/);
  assert.match(loader, /else if\(tab==='properties'\)value=await page\(`\/v1\/properties\?clientId=\$\{clientId\}&status=\$\{localCustomerWorkspace\.entityStatus\.properties\}&limit=100`,true\)/);
  assert.match(loader, /else if\(tab==='policies'\)\{\s*value=await page\(`\/v1\/policies\?clientId=\$\{clientId\}&status=\$\{localCustomerWorkspace\.entityStatus\.policies\}&limit=100`,true\)/);
  assert.match(loader, /value=await page\(`\/v1\/clients\/\$\{clientId\}\/mortgages\?status=active&limit=100`\)/);
  assert.match(loader, /else if\(tab==='activity'\|\|tab==='notes'\)\{[\s\S]*?value=await page\(`\/v1\/clients\/\$\{clientId\}\/\$\{tab\}\?\$\{query\}`\);\s*\}/);
});

test('Customer 360 Claims offers bounded search, status and sort controls scoped to the selected client', () => {
  assert.match(renderer, /if\(localCustomerWorkspace\.tab==='claims'\)\{\s*const claimText=value=>translateCustomerClaimsText\(value,state\.uiLanguage\);const form=document\.createElement\('form'\);form\.className='formgrid local-customer-claim-filters';form\.setAttribute\('role','search'\)/);
  for (const label of ['Buscar claims', 'Estado', 'Ordenar', 'Aplicar filtros']) assert.ok(renderer.includes(label), `claim filter exposes ${label}`);
  assert.match(renderer, /\['','Todos'\],\['open','Abiertos'\],\['closed','Cerrados'\]/);
  assert.match(renderer, /\['updated_desc','Actualizados recientemente'\],\['loss_date_desc','Fecha de pérdida · reciente'\],\['loss_date_asc','Fecha de pérdida · antigua'\]/);
  assert.ok(renderer.includes("const filters=normalizeCustomerClaimFilters({q:String(values.get('q')||''),status:String(values.get('status')||''),sort:String(values.get('sort')||'')});if(!filters)return;localCustomerWorkspace.claimFilters=filters"));
  assert.ok(renderer.includes("localCustomerWorkspace.data.claims=null;delete localCustomerWorkspace.pageErrors.claims;void loadLocalCustomerTab('claims')"));
  assert.match(loader, /customerClaimsQuery\(\{clientId,filters:localCustomerWorkspace\.claimFilters\}\)/, 'filters remain bound to the selected client and API cursor');
  assert.match(source, /import \{ customerClaimsQuery, normalizeCustomerClaimFilters \} from '\.\/customer-claims-query\.js'/);
  assert.match(source, /import \{ translateCustomerClaimsText \} from '\.\/customer-claims-i18n\.js'/);
});

test('Customer 360 Notes exposes client-scoped active/archive and bounded text filters backed by cursor pagination', () => {
  assert.match(source, /noteFilters:\{q:'',status:'active'\}/);
  assert.match(loader, /if\(tab==='notes'\)\{\s*query\.set\('status',localCustomerWorkspace\.noteFilters\.status\);\s*if\(localCustomerWorkspace\.noteFilters\.q\)query\.set\('q',localCustomerWorkspace\.noteFilters\.q\)/);
  assert.match(loader, /value=await page\(`\/v1\/clients\/\$\{clientId\}\/\$\{tab\}\?\$\{query\}`\)/);
  assert.match(renderer, /local-customer-note-filters/);
  assert.match(renderer, /search\.maxLength=100/);
  assert.match(renderer, /\['active','Activas'\],\['archived','Archivadas'\]/);
  assert.match(renderer, /if\(!\['active','archived'\]\.includes\(noteStatus\)\)return;localCustomerWorkspace\.noteFilters=\{q,status:noteStatus\};localCustomerWorkspace\.data\.notes=null;delete localCustomerWorkspace\.pageErrors\.notes;void loadLocalCustomerTab\('notes'\)/);
  assert.match(renderer, /if\(body\.nextCursor\)[\s\S]*?dataset\.customerApiMore=''/);
});

test('Customer 360 Notes edits, archives, and restores linked notes through versioned claim APIs', () => {
  assert.match(renderer, /if\(localCustomerNoteEditor\?\.id===item\.id&&localCustomerNoteEditor\.actor===localApiDemoActor\(\)&&localCustomerNoteEditor\.role===state\.roleDemo&&localCustomerNoteEditor\.agencyContext===localCustomerWorkspace\.agencyContext&&localCustomerNoteEditor\.clientId===localCustomerWorkspace\.clientId&&localApiHasCapability\('notes\.read'\)&&localApiCanWrite\('notes\.write'\)\)[\s\S]*?form\.dataset\.customerNoteEdit=item\.id;form\.dataset\.noteId=item\.id;form\.dataset\.claimId=item\.claimId/);
  assert.match(renderer, /else if\(localApiCanWrite\('notes\.write'\)\)[\s\S]*?edit\.dataset\.customerNoteEdit=item\.id/);
  assert.match(renderer, /status\.dataset\.customerNoteStatus=item\.id;status\.dataset\.noteId=item\.id;status\.dataset\.statusTarget=item\.status==='archived'\?'active':'archived'/);
  assert.match(customerNoteSave, /captureLocalCustomerMutationContext\('notes','notes\.write'\)/);
  assert.match(customerNoteSave, /localApiHasCapability\('notes\.read'\)/);
  assert.match(customerNoteSave, /const mutationVersion=Number\(localCustomerNoteEditor\?\.version\?\?item\.version\)/);
  assert.match(customerNoteSave, /localCustomerEntityCreateAttempts\.get\(mutationScope,payload\)/);
  assert.match(customerNoteSave, /'if-match':`"\$\{mutationVersion\}"`,'idempotency-key':idempotencyKey/);
  assert.match(customerNoteSave, /localCustomerEntityCreateAttempts\.clear\(mutationScope,payload\);localCustomerNoteEditor=null/);
  assert.match(customerNoteSave, /const retryable=error\.status===408\|\|error\.status===429\|\|!Number\.isInteger\(error\.status\)\|\|error\.status>=500/);
  assert.match(customerNoteSave, /busy:false,version:mutationVersion,retryRequired:true,title:payload\.title,body:payload\.body/);
  assert.match(renderer, /localCustomerNoteEditor\.retryRequired\?'La respuesta anterior pudo perderse/);
  assert.match(renderer, /titleInput\.readOnly=Boolean\(localCustomerNoteEditor\.retryRequired\)/);
  assert.match(renderer, /bodyInput\.readOnly=Boolean\(localCustomerNoteEditor\.retryRequired\)/);
  assert.match(renderer, /localCustomerNoteEditor\.retryRequired\?'Reintentar guardado':'Guardar nota'/);
  assert.match(source, /localCustomerNoteEditor\?\.id===customerNoteEditCancel\.dataset\.customerNoteEditCancel&&!localCustomerNoteEditor\.busy&&!localCustomerNoteEditor\.retryRequired/);
  assert.match(customerNoteLookup, /note\.id===noteId&&note\.claimId/);
  assert.match(customerNoteSave, /invalidateLocalCustomerRelationReadModels\(context,\{reload:false\}\)/);
  assert.match(customerNoteStatus, /window\.confirm/);
  assert.match(customerNoteStatus, /\['active','archived'\]\.includes\(target\)/);
  assert.match(customerNoteStatus, /const payload=\{status:target\};const mutationScope=\{actor:context\.actor,role:context\.role,agencyContext:context\.agencyContext,clientId:context\.clientId,kind:'notes',claimId:item\.claimId,noteId:item\.id,operation:target==='archived'\?'archive':'restore',version:Number\(item\.version\)\}/);
  assert.match(customerNoteStatus, /'idempotency-key':idempotencyKey/);
  assert.match(customerNoteStatus, /body:JSON\.stringify\(payload\)/);
  assert.match(customerNoteStatus, /if\(error\.status===412\)localCustomerEntityCreateAttempts\.clear\(mutationScope,payload\)/);
  assert.match(customerNoteStatus, /invalidateLocalCustomerRelationReadModels\(context,\{reload:false\}\)/);
  assert.match(source, /event\.target\.closest\?\.\('form\[data-customer-note-edit\]'\)/);
});

test('Customer 360 clears note editor drafts when role, agency, access, or selected client changes', () => {
  const contextSync=source.match(/function syncLocalCustomerAgencyContext\(\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const accessRedaction=source.match(/function redactLocalCustomerDossierAfterDeniedRead\(message,status=401\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const refresh=source.match(/function refreshLocalCustomerAccess\(\)\{([\s\S]*?)\n\}/)?.[1]??'';
  assert.match(source,/function clearLocalCustomerNoteEditor\(\)\{localCustomerNoteEditor=null\}/);
  assert.match(contextSync,/clearLocalCustomerNoteEditor\(\)/);
  assert.match(accessRedaction,/clearLocalCustomerNoteEditor\(\)/);
  assert.match(refresh,/clearLocalCustomerNoteEditor\(\)/);
  assert.match(renderer,/localCustomerNoteEditor\.actor===localApiDemoActor\(\)&&localCustomerNoteEditor\.role===state\.roleDemo&&localCustomerNoteEditor\.agencyContext===localCustomerWorkspace\.agencyContext&&localCustomerNoteEditor\.clientId===localCustomerWorkspace\.clientId&&localApiHasCapability\('notes\.read'\)&&localApiCanWrite\('notes\.write'\)/);
  assert.match(source,/const clientSelect=event\.target\.closest\?\.\('\[data-local-client-select\]'\);if\(clientSelect\)\{if\(!clientSelect\.value\)return;clearLocalCustomerNoteEditor\(\)/);
  assert.match(source,/if\(screen\.classList\.contains\('active'\)&&localApiDemoActor\(\)!==localCustomerWorkspace\.actor\)\{clearLocalCustomerNoteEditor\(\)/);
});

test('Customer 360 validates policyholder ownership before exposing profile relationships', () => {
  assert.match(loader, /const policyholders=await localCustomerRequest\(`\/v1\/clients\/\$\{clientId\}\/policyholders\?status=\$\{localCustomerWorkspace\.entityStatus\.policyholders\}&limit=100`\);if\(!customerRecordsBelongToClient\(policyholders\.body\?\.items,clientId\)\)throw new Error\('La API devolvió policyholders de otro cliente; se ocultaron por seguridad\.'\);profile\.policyholders=policyholders/);
});

test('tab selection is permission-gated and errors/empty pages remain actionable', () => {
  assert.match(renderer, /localCustomerTabs\.forEach\(\(\[key,label\]\)=>\{const tabAllowed=localCustomerTabAllowed\(key\)/);
  assert.match(renderer, /b\.dataset\.customerApiTab=key/);
  assert.match(source, /const customerTab=event\.target\.closest\?\.\('\[data-customer-api-tab\]'\)[\s\S]*?loadLocalCustomerTab\(localCustomerWorkspace\.tab\)/);
  assert.match(source, /if\(!localCustomerTabAllowed\(tab\)\)/);
  assert.match(renderer, /if\(data\.error\)[\s\S]*?dataset\.customerApiRefresh='';retry\.textContent=translateCustomerPolicyIntakeText\('Reintentar pestaña',state\.uiLanguage\)/);
  assert.match(renderer, /Elige una pestaña para leer datos persistidos del API local/);
  assert.match(renderer, /Cargando los datos del expediente/);
});

test('Customer 360 tab selection follows current permissions and client availability', () => {
  assert.match(source, /const clientAvailability=customerClientAvailability\(localApiDemoActor\(\),localCustomerWorkspace\.clientId,localClientDirectory\);\s*const claimScope=\{claimId:localCustomerWorkspace\.claimDetail\.claimId,clientId:localCustomerWorkspace\.clientId,claims:localCustomerWorkspace\.data\.claims\?\.body\?\.items\|\|\[\]\};\s*const clientAvailableForTab=key=>customerTabClientAvailable\(key,clientAvailability,claimScope\);\s*localCustomerWorkspace\.tab=resolveCustomerTabSelection\(localCustomerTabs,localCustomerWorkspace\.tab,key=>localCustomerTabAllowed\(key\)&&clientAvailableForTab\(key\)\)/);
  assert.match(renderer, /const available=clientAvailableForTab\(key\);const allowed=tabAllowed&&available/);
  assert.match(renderer, /b\.setAttribute\('aria-selected',String\(localCustomerWorkspace\.tab===key\)\)/);
  assert.match(renderer, /b\.tabIndex=localCustomerWorkspace\.tab===key\?0:-1/);
  assert.match(source, /import \{ customerTabKeyboardTarget, resolveCustomerTabSelection \} from '\.\/customer-tab-navigation\.js'/);
});

test('Customer 360 empty directory offers a read-authorized refresh without creating a client', () => {
  assert.match(renderer, /const directoryNeedsRefresh=Boolean\(localClientDirectory\.error\)\|\|\(!localClientDirectory\.busy&&!localClientDirectory\.items\.length&&localApiHasCapability\('clients\.read'\)\)/);
  assert.match(renderer, /retry\.dataset\.localClientDirectoryRetry='';retry\.disabled=localClientDirectory\.busy;retry\.textContent=translateCustomerPolicyIntakeText\(localClientDirectory\.error\?'Reintentar directorio':'Actualizar directorio',state\.uiLanguage\)/);
  assert.match(source, /if\(retryDirectory\)\{event\.preventDefault\(\);event\.stopImmediatePropagation\(\);loadLocalClientDirectory\(\);return\}/);
  assert.match(renderer, /if\(localApiCanWrite\('clients\.write'\)\)[\s\S]*?addClient\.dataset\.localClientIntakeOpen=''/);
});

test('Customer 360 binds each request to its response scope and suppresses stale client or role results', () => {
  assert.match(source, /beginCustomerTabRequest,[\s\S]*isCurrentCustomerTabRequest/);
  assert.match(loader, /beginCustomerTabRequest\(localCustomerTabRequestVersions,\{actor,clientId,tab,requestContextVersion:contextVersion\}\)/);
  assert.match(loader, /isCurrentCustomerTabRequest\(request,localCustomerTabRequestVersions,currentRequestContext\(\)\)/);
  assert.match(loader, /requireVisibleTab:true/);
  assert.match(requestScope, /current\.actor\s*===\s*request\.actor/);
  assert.match(requestScope, /current\.clientId\s*===\s*request\.clientId/);
  assert.match(requestScope, /current\.requestContextVersion\s*===\s*request\.requestContextVersion/);
  assert.match(loader, /if\(isLatest\(\)&&isSameContext\(\)\)\{[\s\S]*?localCustomerWorkspace\.data\[tab\]=value/);
});

test('Customer 360 stale property or policy edits reload the current version before another save', () => {
  assert.match(entitySave, /if\(error\.status===412&&edit\)\{localCustomerEntityCreateAttempts\.clear\(mutationScope,mutationPayload\)/,'a stale version discards the old retry key');
  assert.match(entitySave, /if\(error\.status===412&&edit\)\{localCustomerEntityCreateAttempts\.clear\(mutationScope,mutationPayload\);[\s\S]*?invalidateLocalCustomerRelationReadModels\(context,\{affectsClaims:true,affectsMortgages:kind==='properties',propertyId:kind==='properties'\?id:'',reload:false\}\);await loadLocalCustomerTab\(kind\);if\(!context\.isCurrent\(\)\)return;localCustomerWorkspace\.message='El registro cambió en otra sesión/);
  assert.match(source, /form\.dataset\.version=item\?\.version\?String\(item\.version\):''/);
  assert.match(renderer, /localCustomerWorkspace\.editing\?\.kind===localCustomerWorkspace\.tab&&localCustomerWorkspace\.editing\.id===item\.id\)row\.append\(createLocalCustomerEntityForm\(localCustomerWorkspace\.tab,item\)\)/);
});

test('Customer 360 invalidates directory and all tab responses when the selected agency or visibility context changes', () => {
  const agencyContext = source.match(/function currentLocalCustomerAgencyContext\(\)\{[\s\S]*?\n\}/)?.[0] ?? '';
  const synchronizer = source.match(/function syncLocalCustomerAgencyContext\(\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const directoryLoader = source.match(/async function loadLocalClientDirectory\(force=false,query=localClientDirectory\.query\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  const directoryPager = source.match(/async function loadMoreLocalClientDirectory\(\)\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(agencyContext, /selectedAgency\?\.agencyId\|\|DEMO_AGENCY_ID/);
  assert.match(agencyContext, /localCustomerContextCapabilities\.map/);
  assert.match(agencyContext, /accessPolicy:localActiveAccessPolicy/);
  assert.match(synchronizer, /invalidateRequestContext\(localCustomerRequestContext\)/);
  assert.match(synchronizer, /invalidateRequestContext\(localMortgageRequestContext\)/);
  assert.match(synchronizer, /clearCustomerDataOnActorChange\(localCustomerWorkspace,localClientDirectory\)/);
  assert.match(synchronizer, /localCustomerWorkspace\.welcomeDraftQuery=''/);
  assert.match(synchronizer, /localCustomerWorkspace\.createCustomFields=\{client:\[\],claim:\[\]\}/);
  assert.match(synchronizer, /localClientDirectoryRequestSequence\+\+/);
  assert.match(directoryLoader, /syncLocalCustomerAgencyContext\(\)/);
  assert.match(source, /import \{ customerDirectoryRequestIsCurrent \} from '\.\/customer-directory-request-scope\.js'/);
  assert.match(directoryLoader, /const isCurrent=\(\)=>customerDirectoryRequestIsCurrent\(\{requestId,currentRequestId:localClientDirectoryRequestSequence,[\s\S]*?currentAgencyContext:currentLocalCustomerAgencyContext\(\)\}\)/);
  assert.match(directoryLoader, /if\(isCurrent\(\)\)\{localClientDirectory\.items=result\.body\.items\|\|\[\]/);
  assert.match(directoryLoader, /if\(!localClientDirectory\.items\.length\)\{localCustomerWorkspace\.data=\{\};localCustomerWorkspace\.welcomeDraftQuery=''/);
  assert.match(source, /localCustomerWorkspace\.clientId=clientSelect\.value;localCustomerWorkspace\.welcomeDraftQuery='';/);
  assert.match(directoryPager, /const isCurrent=\(\)=>customerDirectoryRequestIsCurrent\(\{requestId,currentRequestId:localClientDirectoryRequestSequence,[\s\S]*?currentAgencyContext:currentLocalCustomerAgencyContext\(\)\}\)/);
  assert.match(directoryPager, /if\(!isCurrent\(\)\)return;const seen=new Set/);
  assert.match(loader, /const agencyContext=localCustomerWorkspace\.agencyContext/);
  assert.match(loader, /localCustomerWorkspace\.agencyContext===agencyContext/);
});

test('Customer 360 entity saves invalidate dossier projections if the user changes tabs while the request is pending', () => {
  assert.match(entitySave, /const isSameWorkspace=\(\)=>context\.isWorkspaceCurrent\(\)/);
  assert.match(entitySave, /const isCurrent=\(\)=>context\.isCurrent\(\)&&document\.querySelector\('\.screen\.active'\)\?\.id==='customer'[\s\S]*?const current=isCurrent\(\);const reconciled=reconcileCustomerRelationMutation\(\{expectedAgencyId:agencyId[\s\S]*?invalidateLocalCustomerEntityMutationReadModels\(\{agencyId,clientId:context\.clientId/);
  assert.doesNotMatch(entitySave, /if\(!isSameWorkspace\(\)\)return result/);
  assert.match(entitySave, /else if\(document\.querySelector\('\.screen\.active'\)\?\.id==='customer'\)await loadLocalCustomerTab\(localCustomerWorkspace\.tab\)/);
  assert.match(entitySave, /finally\{if\(isSameWorkspace\(\)&&localCustomerWorkspace\.busy===kind\)/);
  assert.match(entitySave, /if\(!context\.isCurrent\(\)\)return result/);
});

test('Customer 360 profile and claim writes refresh cached claims, tasks, and dashboard projections', () => {
  const invalidator=source.match(/function invalidateCustomerClaimReadModels\([^)]*\)\{[\s\S]*?\n\}/)?.[0]||'';
  const profileSave=source.match(/async function saveLocalCustomerProfile\(form\)\{[\s\S]*?\n\}/)?.[0]||'';
  const entitySave=source.match(/async function saveLocalCustomerEntity\(form\)\{[\s\S]*?\n\}/)?.[0]||'';
  assert.match(invalidator,/localCustomerWorkspace\.data\.claims=null/);
  assert.match(invalidator,/Object\.assign\(localClaimsIndex,[\s\S]*?items:\[\],nextCursor:null/);
  assert.match(invalidator,/Object\.assign\(localTasksIndex,[\s\S]*?items:\[\],claims:\[\],claimsCursor:null/);
  assert.match(invalidator,/Object\.assign\(localDashboardSummary,[\s\S]*?data:null/);
  assert.match(invalidator,/Object\.assign\(localDashboardQueue,[\s\S]*?items:\[\],nextCursor:null/);
  assert.match(invalidator,/if\(reload&&active==='claims'\)void loadLocalClaimsIndex\(\)/);
  assert.match(invalidator,/if\(reload&&active==='tasks'\)void loadLocalTasksIndex\(\)/);
  assert.match(invalidator,/if\(reload&&active==='dashboard'\)\{void loadLocalDashboardSummary\(\);void loadLocalDashboardQueue\(\)\}/);
  assert.match(profileSave,/reconcileCustomerRelationMutation\(\{expectedAgencyId:agencyId[\s\S]*?affectsClaims:true,affectsClientDirectory:true/);
  assert.doesNotMatch(profileSave,/localCustomerWorkspace\.data\.profile\?\.body!==current/,'an overlapping profile read cannot discard a server-confirmed write');
  assert.match(profileSave,/await loadLocalCustomerTab\(localCustomerWorkspace\.tab\)/);
  assert.match(entitySave,/reconcileCustomerRelationMutation\(\{expectedAgencyId:agencyId[\s\S]*?affectsClaims:true,affectsMortgages:kind==='properties'/);
});

test('Customer 360 profile writes fence every pending tab response before refreshing the selected view', () => {
  const profileSave=source.match(/async function saveLocalCustomerProfile\(form\)\{([\s\S]*?)\n\}/)?.[1]??'';
  assert.match(profileSave,/reconcileCustomerRelationMutation\(\{expectedAgencyId:agencyId[\s\S]*?affectsClientDirectory:true/);
  assert.match(profileSave,/invalidateLocalCustomerEntityMutationReadModels\(\{agencyId,clientId,affectsClaims:true,affectsClientDirectory:true\}/);
  assert.match(relationInvalidation,/for\s*\(\s*const\s*\[tab\]\s*of\s*tabs\s*\)/);
  assert.match(relationInvalidation,/tabRequestVersions\.set\(key,/);
  assert.match(profileSave,/await loadLocalCustomerTab\(localCustomerWorkspace\.tab\)/);
});

test('Customer 360 policyholder mutations refresh the open claim form and fence stale list pages', () => {
  const savePolicyholder=source.match(/async function saveLocalPolicyholderForm\(form\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const changePolicyholder=source.match(/async function changeLocalPolicyholder\(button\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const refresh=source.match(/async function refreshStaffClaimCreatePolicyholders\(clientId\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const loadMore=source.match(/async function loadMoreStaffClaimCreate\(kind\)\{([\s\S]*?)\n\}/)?.[1]??'';
  assert.match(savePolicyholder,/reconcileCustomerRelationMutation\(\{expectedAgencyId:agencyId[\s\S]*?affectsPolicyholders:true/);
  assert.match(changePolicyholder,/reconcileCustomerRelationMutation\(\{expectedAgencyId:agencyId[\s\S]*?affectsPolicyholders:true/);
  const invalidator=source.match(/function invalidateLocalCustomerEntityMutationReadModels\([\s\S]*?\n\}/)?.[0]??'';
  assert.match(invalidator,/if\(affectsPolicyholders&&localApiHasCapability\('clients\.read'\)&&localApiHasCapability\('claims\.write'\)\)void refreshStaffClaimCreatePolicyholders\(clientId\)/);
  assert.match(refresh,/if\(!create\.open\|\|create\.clientId!==clientId\)return/);
  assert.match(refresh,/\+\+create\.policyholdersRequest/);
  assert.match(refresh,/agencyId===staffAuthSession\.snapshot\.selectedAgency\?\.agencyId/);
  assert.match(refresh,/page\.items\.filter\(item=>item\.status==='active'\)/);
  assert.match(loadMore,/kind==='policyholders'&&policyholdersRequest!==staffClaimCreate\.policyholdersRequest/);
  assert.match(claimCreateView,/staffClaimCreate\.policyholdersRefreshing\|\|policyUpload\.busy\|\|requiredUnavailable/);
  assert.match(claimCreateView,/Actualizando policyholders activos del cliente/);
  const reset=source.match(/function resetStaffClaimCreate\(\)\{([^\n]+)/)?.[1]??'';
  assert.match(reset,/staffClaimCreateReview\?\.dispose\(\)/);
  assert.match(reset,/staffClaimCreate\.policyholdersRequest\+\+/);
  assert.match(source,/await ensureStaffClaimCreateReview\(\);if\(generation!==staffClaimCreate.generation\)return/);

});

test('Customer relationship status/delete mutations invalidate cached tabs after an in-flight navigation', () => {
  const capture=source.match(/function captureLocalCustomerMutationContext\(tab,capability\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const invalidator=source.match(/function invalidateLocalCustomerRelationReadModels\(context,\{affectsClaims=false,affectsMortgages=false,propertyId='',reload=true\}=\{\}\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const archive=source.match(/async function archiveLocalCustomerEntity\(button\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const deleteProperty=source.match(/async function deleteLocalCustomerProperty\(button\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const deletePolicy=source.match(/async function deleteLocalCustomerPolicy\(button\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const committedInvalidator=source.match(/function invalidateLocalCustomerEntityMutationReadModels\([\s\S]*?\n\}/)?.[0]??'';
  assert.match(capture,/isWorkspaceCurrent/);
  assert.match(capture,/localCustomerWorkspace\.tab===tab/);
  assert.match(invalidator,/invalidateCustomerRelationReadModels\(\{context,workspace:localCustomerWorkspace,tabs:localCustomerTabs,tabRequestVersions:localCustomerTabRequestVersions,invalidateIntakeProgress:invalidateLocalCustomerIntakeProgress\}\)/);
  assert.match(relationInvalidation,/for\s*\(\s*const\s*\[tab\]\s*of\s*tabs\s*\)/);
  assert.match(relationInvalidation,/tabRequestVersions\.set\(key,/);
  assert.match(relationInvalidation,/workspace\.data\s*=\s*\{\}/);
  assert.match(relationInvalidation,/invalidateClaimRelationshipProjections\(workspace\.claimDetail\)/);
  assert.match(committedInvalidator,/customerRelationMutationAgencyMatches\(agencyId/);
  assert.match(committedInvalidator,/if\(sameClient\)/);
  assert.match(committedInvalidator,/if\(affectsClaims\)invalidateCustomerClaimReadModels\(\{reload:false\}\)/);
  assert.match(committedInvalidator,/if\(affectsMortgages&&sameClient&&propertyId&&propertyId===localMortgagePropertyId\)/);
  assert.match(committedInvalidator,/invalidateRequestContext\(localMortgageRequestContext\);localMortgageItems=\[\]/);
  assert.match(committedInvalidator,/loadLocalCustomerTab\(localCustomerWorkspace\.tab\)/);
  for(const mutation of [archive,deleteProperty,deletePolicy]){
    assert.match(mutation,/reconcileCustomerRelationMutation\(\{expectedAgencyId:agencyId/);
    assert.doesNotMatch(mutation,/if\(!context\.isWorkspaceCurrent\(\)\)return(?=.*?localCustomerRelationReadModels)/s);
    assert.match(mutation,/finally\{if\(context\.isWorkspaceCurrent\(\)&&localCustomerWorkspace\.busy===/);
  }
  assert.match(archive,/affectsClaims:\['properties','policies'\]\.includes\(kind\)/,'property and policy archive/restore refresh claims and dashboard projections');
  assert.match(archive,/affectsMortgages:kind==='properties',propertyId:id/);
  assert.match(deleteProperty,/reconcileCustomerRelationMutation\(\{expectedAgencyId:agencyId[\s\S]*?affectsClaims:true,affectsMortgages:true\}/);
  assert.match(deletePolicy,/reconcileCustomerRelationMutation\(\{expectedAgencyId:agencyId[\s\S]*?affectsClaims:true\}/);
});

test('property and policy create/edit invalidate claim list, task, and dashboard read models', () => {
  const save=source.match(/async function saveLocalCustomerEntity\(form\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const relationInvalidator=source.match(/function invalidateLocalCustomerEntityMutationReadModels\([\s\S]*?\n\}/)?.[0]??'';
  assert.match(save,/reconcileCustomerRelationMutation\(\{expectedAgencyId:agencyId[\s\S]*?invalidateLocalCustomerEntityMutationReadModels\(\{agencyId,clientId:context\.clientId,propertyId:kind==='properties'\?\(result\.body\.id\|\|id\):'',affectsClaims:true,affectsMortgages:kind==='properties'\}/,'successful claim, property, and policy writes reconcile after confirmation and invalidate tenant-scoped views');
  assert.match(relationInvalidator,/invalidateCustomerClaimReadModels\(\{reload:false\}\)/,'related Claims, Tasks and Dashboard projections are invalidated by the shared mutation reconciler');
  assert.doesNotMatch(save,/invalidateCustomerClaimReadModels\(\)/,'the shared invalidator also refreshes claims, tasks, and dashboard projections');
  assert.doesNotMatch(save,/invalidateClaimRelationshipProjections\(localCustomerWorkspace\.claimDetail\)/,'the shared invalidator supersedes claim relationship reads exactly once');
  const claimInvalidator=source.match(/function invalidateCustomerClaimReadModels\([^)]*\)\{([\s\S]*?)\n\}/)?.[1]??'';
  for(const projection of ['localClaimsIndex','localTasksIndex','localDashboardSummary','localDashboardQueue'])assert.match(claimInvalidator,new RegExp(`Object\\.assign\\(${projection},`));
});

test('property, policy, and claim saves invalidate and reload the Customer 360 intake progress snapshot', () => {
  const save=source.match(/async function saveLocalCustomerEntity\(form\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const renderer=source.match(/if\(localCustomerWorkspace\.tab==='profile'\)\{([\s\S]*?)\n  \}/)?.[1]??'';
  assert.match(save,/const current=isCurrent\(\);const reconciled=reconcileCustomerRelationMutation\(\{expectedAgencyId:agencyId[\s\S]*?invalidateLocalCustomerEntityMutationReadModels/,'a confirmed same-agency response invalidates relations even if the initiating UI context is stale');
  assert.match(save,/if\(error\.status===412&&edit\)\{localCustomerEntityCreateAttempts\.clear\(mutationScope,mutationPayload\)/,'a version conflict clears the old idempotency attempt');
  assert.match(save,/if\(error\.status===412&&edit\)\{localCustomerEntityCreateAttempts\.clear\(mutationScope,mutationPayload\);[\s\S]*?invalidateLocalCustomerRelationReadModels\(context,\{affectsClaims:true,affectsMortgages:kind==='properties',propertyId:kind==='properties'\?id:'',reload:false\}\)/,'version conflicts invalidate every projection changed by the concurrent writer');
  assert.match(renderer,/!\['loading','ready'\]\.includes\(intake\?\.status\)/,'an invalidated idle snapshot triggers a fresh read');
  assert.match(renderer,/void loadLocalCustomerIntakeProgress\(\)/);
});

test('a concurrent 412 invalidates Customer 360, claims, tasks, dashboard, detail, and mortgage projections before reload', () => {
  const save=source.match(/async function saveLocalCustomerEntity\(form\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const invalidation=source.match(/function invalidateLocalCustomerRelationReadModels\(context,\{([\s\S]*?)\n\}/)?.[0]??'';
  const claimProjections=source.match(/function invalidateCustomerClaimReadModels\([^)]*\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const conflict=save.match(/if\(error\.status===412&&edit\)\{([\s\S]*?)\}else if/)?.[1]??'';
  assert.match(conflict,/invalidateLocalCustomerRelationReadModels\(context/);
  assert.match(conflict,/await loadLocalCustomerTab\(kind\)/);
  for(const stateName of ['localClaimsIndex','localTasksIndex','localDashboardSummary','localDashboardQueue'])assert.match(claimProjections,new RegExp(`Object\\.assign\\(${stateName},`));
  assert.match(invalidation,/invalidateCustomerRelationReadModels\(\{context,workspace:localCustomerWorkspace,tabs:localCustomerTabs,tabRequestVersions:localCustomerTabRequestVersions,invalidateIntakeProgress:invalidateLocalCustomerIntakeProgress\}\)/);
  assert.match(invalidation,/if\(affectsMortgages&&propertyId===localMortgagePropertyId\)/);
  assert.match(conflict,/affectsMortgages:kind==='properties'/,'property conflicts also invalidate the selected property mortgage snapshot');
});

test('standalone mortgage create/update/archive/delete invalidates the Customer 360 mortgage projection', () => {
  const mortgageInvalidator=source.match(/function invalidateCustomerMortgageProjectionAfterMutation\(context,[\s\S]*?\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const mortgageMutations=['submitLocalMortgage','archiveLocalMortgage','deleteLocalMortgage'].map(name=>source.match(new RegExp(`async function ${name}\\([^\\n]*\\)\\{([\\s\\S]*?)\\n\\}`))?.[1]??'');
  assert.match(mortgageInvalidator,/localCustomerWorkspace\.data\.mortgages=null/);
  assert.match(mortgageInvalidator,/localCustomerTabRequestVersions\.set\(requestKey,/);
  assert.match(mortgageInvalidator,/localCustomerWorkspace\.tab==='mortgages'/);
  for(const mutation of mortgageMutations){
    assert.match(mutation,/invalidateCustomerMortgageProjectionAfterMutation\(context,/);
    assert.doesNotMatch(mutation,/data\.mortgages\)void loadLocalCustomerTab/);
  }
});

test('customer relationship mutations retain the same in-memory idempotency attempt until a confirmed response', () => {
  const policyholder=source.match(/async function saveLocalPolicyholderForm\(form\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const mortgage=source.match(/async function submitLocalMortgage\(form\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const propertyPolicyClaim=source.match(/async function saveLocalCustomerEntity\(form\)\{([\s\S]*?)\n\}/)?.[1]??'';
  for(const [name,body] of [['policyholder',policyholder],['mortgage',mortgage]]){
    assert.match(body,/localCustomerEntityCreateAttempts\.get\(createScope,payload\)/,`${name} create reuses a key for an unchanged retry`);
    assert.match(body,/localCustomerEntityCreateAttempts\.clear\(createScope,payload\)/,`${name} attempt clears only after an accepted create response`);
    assert.doesNotMatch(body,/localStorage|sessionStorage/,`${name} does not persist request keys in browser storage`);
  }
  assert.match(propertyPolicyClaim,/localCustomerEntityCreateAttempts\.get\(createScope,createPayload\)/,'property, policy, and claim creates reuse a key for an unchanged retry');
  assert.match(propertyPolicyClaim,/localCustomerEntityCreateAttempts\.clear\(createScope,createPayload\)/,'property, policy, and claim attempts clear only after an accepted create response');
  assert.doesNotMatch(propertyPolicyClaim,/localStorage|sessionStorage/,'entity request keys are not persisted in browser storage');
  assert.match(policyholder,/mutationScope=id\?[\s\S]*?operation:'update',version/,'policyholder update keys include entity and expected version');
  assert.match(policyholder,/id\?localCustomerEntityCreateAttempts\.get\(mutationScope,payload\):createKey/,'policyholder update retries reuse a key for the same payload and version');
  assert.match(policyholder,/if\(id\)localCustomerEntityCreateAttempts\.clear\(mutationScope,payload\)/,'confirmed policyholder update clears its retained attempt');
  const policyholderChange=source.match(/async function changeLocalPolicyholder\(button\)\{([\s\S]*?)\n\}/)?.[1]??'';
  assert.match(policyholderChange,/policyholderId:id,operation:action,version/,'policyholder archive, restore, and delete keys bind to action and version');
  assert.match(policyholderChange,/localCustomerEntityCreateAttempts\.get\(mutationScope,payload\)/,'policyholder action retries reuse their exact in-memory key');
  assert.match(policyholderChange,/localCustomerEntityCreateAttempts\.clear\(mutationScope,payload\)/,'confirmed policyholder action clears its retained attempt');
  assert.match(mortgage,/mortgageId:form\.dataset\.mortgageId,operation:'update',version/,'mortgage updates bind retry attempts to the record and expected version');
  assert.match(mortgage,/edit\?localCustomerEntityCreateAttempts\.get\(mutationScope,payload\):createKey/,'mortgage edit retries reuse the exact mutation key');
  assert.match(mortgage,/if\(edit\)localCustomerEntityCreateAttempts\.clear\(mutationScope,payload\)/,'confirmed mortgage update clears its mutation attempt');
  assert.match(propertyPolicyClaim,/entityId:id,operation:'update',version:Number\(form\.dataset\.version\)/,'property, policy, and claim edits bind retries to entity and version');
  assert.match(propertyPolicyClaim,/edit\?\(retryContextMatches\?pendingRetry\.key:localCustomerEntityCreateAttempts\.get\(mutationScope,mutationPayload\)\):createKey/,'claim edit replay reuses its retained exact key; other entity edits use their scoped key');
  assert.match(propertyPolicyClaim,/if\(edit\)localCustomerEntityCreateAttempts\.clear\(mutationScope,mutationPayload\)/,'confirmed property, policy, and claim edits clear their retry attempt');
  for(const [name,action] of [['archive','archiveLocalCustomerEntity'],['property delete','deleteLocalCustomerProperty'],['policy delete','deleteLocalCustomerPolicy'],['mortgage archive','archiveLocalMortgage'],['mortgage delete','deleteLocalMortgage']]){
    const body=source.match(new RegExp(`async function ${action}\\(button\\)\\{([\\s\\S]*?)\\n\\}`))?.[1]??'';
    assert.match(body,/localCustomerEntityCreateAttempts\.get\(mutationScope,payload\)/,`${name} reuses the exact retry key`);
    assert.match(body,/localCustomerEntityCreateAttempts\.clear\(mutationScope,payload\)/,`${name} clears the confirmed or stale attempt`);
  }
  const profile=source.match(/async function saveLocalCustomerProfile\(form\)\{([\s\S]*?)\n\}/)?.[1]??'';
  assert.match(profile,/operation:'update',version:current\.version/,'profile retries are bound to their source version');
  assert.match(profile,/localCustomerEntityCreateAttempts\.get\(mutationScope,payload\)/,'profile retries reuse their exact in-memory key');
  assert.match(profile,/localCustomerEntityCreateAttempts\.clear\(mutationScope,payload\)/,'confirmed or stale profile attempts are cleared');
  assert.match(propertyPolicyClaim,/payload\.policyNumber=`DEMO-POLICY-\$\{createKey\.replaceAll\('-',''\)\.slice\(0,16\)\.toUpperCase\(\)\}`/,'policy number remains stable across an ambiguous create retry');
  const synchronizer=source.match(/function syncLocalCustomerAgencyContext\(\)\{([\s\S]*?)\n\}/)?.[1]??'';
  assert.match(synchronizer,/localCustomerEntityCreateAttempts\.clearAll\(\)/,'changing agency, actor, role, or capability context discards old attempts');
});

test('Customer 360 claim edits lock fields and replay the identical payload after an ambiguous response',()=>{
  const save=source.match(/async function saveLocalCustomerEntity\(form\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const form=source.match(/function createLocalCustomerEntityForm\(kind,item=null\)\{([\s\S]*?)\n\}/)?.[1]??'';
  assert.match(save,/retryContextMatches\?JSON\.parse\(JSON\.stringify\(pendingRetry\.payload\)\):claimEditPayload/,'replay uses the exact retained claim payload even though its fields are disabled');
  assert.match(save,/retryContextMatches\?pendingRetry\.key:localCustomerEntityCreateAttempts\.get\(mutationScope,mutationPayload\)/,'replay reuses the exact idempotency key');
  assert.match(save,/kind==='claims'&&edit&&retryableMutationOutcome\(error\)[\s\S]*?entityMutationRetry=\{entityId:id,version:Number\(form\.dataset\.version\),actor:context\.actor,role:context\.role,agencyContext:context\.agencyContext,clientId:context\.clientId,key:mutationKey,payload:mutationPayload\}/,'ambiguous claim edits retain their actor, agency, version, key, and payload');
  assert.match(save,/if\(retryContextMatches\)localCustomerWorkspace\.entityMutationRetry=null/,'confirmed replay clears the pending attempt');
  assert.match(form,/retry\.entityId===item\.id&&retry\.version===Number\(item\.version\)[\s\S]*?retry\.clientId===localCustomerWorkspace\.clientId/,'only the same claim in the same tenant context is locked');
  assert.match(form,/form\.querySelectorAll\('input,select,textarea'\)\.forEach\(control=>\{control\.disabled=true\}\)/,'pending retry prevents editing the committed-or-uncertain payload');
  assert.match(form,/saveButton\.textContent=localCustomerWorkspace\.busy==='claims'\?'Reintentando…':'Reintentar guardado'/,'the retry action is visible and actionable');
});

test('Customer 360 claim editor validates policy and policyholder API scope before offering associations',()=>{
  const open=source.match(/async function openLocalClaimEditForm\(claim\)\{([\s\S]*?)\n\}/)?.[1]??'';
  assert.match(source,/import \{[^}]*validateClaimEditChoices[^}]*\} from '\.\/claim-edit-policy\.js'/);
  assert.match(open,/const choices=validateClaimEditChoices\(context\.clientId,\{policies:result\.body\?\.items,activePolicyholders:activeHolders\.body\?\.items,archivedPolicyholders:archivedHolders\.body\?\.items\}\)/);
  assert.match(open,/validateClaimEditChoices\([\s\S]*?items:choices\.policies,policyholders:choices\.policyholders/);
  assert.match(open,/catch\(error\)\{[\s\S]*?claimEditPolicyChoices=\{actor:context\.actor,clientId:context\.clientId,request,busy:false,error:error\.message,items:\[\],policyholders:\[\]\}[\s\S]*?editing=false[\s\S]*?no abrí el editor de claim/);
});

test('denied mortgage pagination immediately clears previously loaded Customer 360 rows', () => {
  const mortgageLoader=source.match(/async function loadLocalMortgages\(\{append=false\}=\{\}\)\{([\s\S]*?)\n\}/)?.[1]??'';
  assert.match(source,/customerPageReadFailureState/);
  assert.match(mortgageLoader,/customerPageReadFailureState\(\{items:localMortgageItems,cursor:localMortgageNextCursor,append,status:error\.status\|\|0/);
  assert.match(mortgageLoader,/localMortgageItems=\[\.\.\.failure\.items\];localMortgageNextCursor=failure\.cursor/);
  assert.match(mortgageLoader,/if\(failure\.accessDenied\)\{localMortgageLoadedPropertyId=''/);
});

test('policy draft writes and apply-target reads reject stale agency, client, actor, role, and tab responses', () => {
  const saveDraft=source.match(/async function saveLocalPolicyDraft\(form\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const changeDraft=source.match(/async function changeLocalPolicyDraft\(documentId,draft,action,decision=''\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const openApply=source.match(/async function openLocalPolicyApplyEditor\(documentId,draft\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const loadMoreTargets=source.match(/async function loadMoreLocalPolicyApplyPolicyholders\(button\)\{([\s\S]*?)\n\}/)?.[1]??'';
  for(const body of [saveDraft,changeDraft,openApply,loadMoreTargets]){
    assert.match(body,/beginLocalPolicyOperation\(/,'operation snapshots the active policy document and draft');
    assert.match(body,/isCurrentLocalPolicyOperation\(/,'late responses cannot update a different Customer 360 context');
    assert.match(body,/operation\.actor/,'the request uses the captured actor');
  }
  for(const body of [saveDraft,changeDraft,openApply,loadMoreTargets])assert.match(body,/encodeURIComponent\(operation\.clientId\)/);
  assert.match(source,/function isSameLocalPolicyWorkspace\(operation\)[\s\S]*?agencyContext:localCustomerWorkspace\.agencyContext[\s\S]*?clientId:localCustomerWorkspace\.clientId[\s\S]*?requestContextVersion:localCustomerRequestContext\.version/);
  assert.match(source,/function isCurrentLocalPolicyOperation\(operation\)[\s\S]*?localCustomerWorkspace\.tab==='policies'/);
  assert.match(saveDraft,/finally\{if\(isSameLocalPolicyWorkspace\(operation\)&&localCustomerWorkspace\.busy==='policy-draft'\)/);
  assert.match(openApply,/finally\{if\(isSameLocalPolicyWorkspace\(operation\)&&localCustomerWorkspace\.busy==='policy-apply-targets'\)/);
  assert.match(source,/clientSelect\).*?policyDraftEditor=null;localCustomerWorkspace\.policyMetadataEditor=null;localCustomerWorkspace\.policyApplyEditor=null;localCustomerWorkspace\.policyDrafts=\{\}/);
});

test('applying a policy draft invalidates linked customer, mortgage, claim, and document read models', () => {
  const apply=source.match(/async function applyLocalPolicyDraft\(form\)\{([\s\S]*?)\n\}/)?.[1]??'';
  assert.match(apply,/await localCustomerRequest\([\s\S]*?\/apply/,'the local apply transaction remains the mutation source');
  assert.match(apply,/if\(!isSameWorkspace\(\)\)return;\s*const applied=result\.body\.applied\|\|\{\};const createdClaimNavigation=policyApplyCreatedClaimNavigation\(\{applied,createClaim:targets\.createClaim\}\);/,'only the confirmed API response can trigger the created-claim navigation');
  assert.match(apply,/invalidateLocalCustomerRelationReadModels\(\{actor,clientId,isWorkspaceCurrent:isSameWorkspace\},\{affectsClaims:true,affectsMortgages:Boolean\(affectedPropertyId\),propertyId:affectedPropertyId\}\);\s*invalidateLocalDocumentReadModels\(clientId,applied\.claim\?\.id\|\|targets\.claimId\|\|''\)/,'a confirmed apply invalidates intake, relationship, mortgage, claim summary, client document and global document projections');
  assert.match(apply,/if\(createdClaimNavigation\)\{localCustomerWorkspace\.tab=createdClaimNavigation\.tab;localCustomerWorkspace\.claimFilters=\{q:'',status:'',sort:'updated_desc'\};if\(localCustomerWorkspace\.editing\?\.kind==='claims'&&localCustomerWorkspace\.editing\.id==='new'\)localCustomerWorkspace\.editing=false/,'a newly created claim appears in the refreshed list and closes the preserved manual create draft to prevent duplicate submission');
  assert.match(apply,/if\(failure\.invalidateTargets\)\{const affectedPropertyId=policyExtractionAffectedPropertyId\(\{targets,availableTargets:editor\.targets\}\);invalidateLocalCustomerRelationReadModels\(\{actor,clientId,isWorkspaceCurrent:isSameWorkspace\},\{affectsClaims:true,affectsMortgages:true,propertyId:affectedPropertyId\}\);invalidateLocalDocumentReadModels\(clientId,targets\.claimId\|\|''\)/,'stale targets resolve the selected mortgage to its property before clearing related views');
});

test('policy upload, metadata, and archive lifecycle revalidate tenant and role after async responses', () => {
  const upload=source.match(/async function uploadPolicyFile\(file,policyId,synthetic\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const lifecycle=source.match(/async function changeLocalPolicyDocumentStatus\(documentId,status\)\{([\s\S]*?)\n\}/)?.[1]??'';
  const metadata=source.match(/async function saveLocalPolicyMetadata\(form\)\{([\s\S]*?)\n\}/)?.[1]??'';
  for(const body of [upload,lifecycle,metadata]){
    assert.match(body,/beginLocalPolicyOperation\(/,'operation snapshots the active agency and role');
    assert.match(body,/isCurrentLocalPolicyOperation\(/,'only the still-active policy view accepts a response');
    assert.match(body,/operation\.actor/,'the server request uses the captured actor');
    assert.match(body,/operation\.clientId/,'the server request uses the captured client');
    assert.match(body,/finally\{if\(isSameLocalPolicyWorkspace\(operation\)/,'busy state cleanup remains tied to the original workspace');
  }
  assert.match(upload,/const bytes=await file\.arrayBuffer\(\);if\(!isCurrent\(\)\)return;if\(!\(bytes instanceof ArrayBuffer\)\|\|bytes\.byteLength!==byteSize\)throw new Error\([\s\S]*?const contentFingerprint=await policyUploadContentFingerprint\(bytes\);if\(!isCurrent\(\)\)return;\s*const attemptScope=policyUploadAttemptScope\(\{actor:operation\.actor,role:operation\.role,agencyContext:operation\.agencyContext,clientId,policyId,fileName,mediaType,byteSize,lastModified:file\.lastModified\|\|0,contentFingerprint\}\)/,'upload retries bind exact file bytes and declared size to metadata and tenant scope');
  assert.match(source,/function isSameLocalPolicyWorkspace\(operation\)[\s\S]*?isCurrentCustomerPolicyOperationContext/,'cleanup checks workspace identity without requiring the same open tab');
});
