const core=readFileSync(new URL('./staff-core-claim-loader.js',import.meta.url),'utf8');
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPortalPreviewTranslations, translatePortalPreviewText } from './portal-preview-i18n.js';
import { translateStaffClaimDocumentText } from './staff-claim-document-i18n.js';
import { installStaffClaimDocumentRevalidation } from './staff-claim-document-panel.js';

await Promise.all([loadPortalPreviewTranslations('es'), loadPortalPreviewTranslations('en')]);

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const panel = readFileSync(resolve(root, 'src/staff-claim-document-panel.js'), 'utf8');
const styles = readFileSync(resolve(root, 'src/full-demo.css'), 'utf8');
const demo = readFileSync(resolve(root, 'src/full-demo.js'), 'utf8');
const staffAuthGateView = readFileSync(resolve(root, 'src/staff-auth-gate-view.js'), 'utf8');

test('claim document panel is mounted only inside the authenticated claim expediente', () => {
  assert.match(demo, /get loadStaffClaimDocumentModule\(\)\{return \(\)=>import\('\.\/staff-claim-document-panel\.js'\)/);
  assert.match(core, /module\.createStaffClaimDocumentPanel\(\{client:lease,claimId:scope\.claimId,clientId:scope\.clientId,policyholderIds:record\.policyholderIds/);
  assert.match(staffAuthGateView, /context\.staffClaimDocumentPanel\.mount\(claimDocumentMount\)/);
  assert.match(panel, /client\.capabilities\(\)/);
  assert.match(panel, /documents\.read/);
  assert.match(panel, /documents\.write/);
  assert.doesNotMatch(panel, /localStorage|localApiFetch|localApiDemoActor|x-ocs-local-demo-actor/);
});

test('claim document panel applies the active locale to visible text, labels, and internal status values', () => {
  assert.match(panel, /import \{ translateStaffClaimDocumentText \} from '\.\/staff-claim-document-i18n\.js'/);
  assert.match(panel, /const t = value => translateStaffClaimDocumentText\(value, language, translate\)/);
  assert.match(panel, /function localizeRenderedTree\(root\)/);
  assert.match(panel, /if \(!node\.parentElement\?\.closest\('\[data-ocs-locale-preserve\]'\)\) node\.nodeValue = t\(node\.nodeValue\)/);
  assert.match(panel, /for \(const attribute of \['aria-label', 'aria-description', 'placeholder', 'title'\]\)/);
  assert.match(panel, /localizeRenderedTree\(root\);[\s\S]*?container\.append\(root\)/);
  assert.match(panel, /function preserveLocaleContent\(node\)/);
  assert.match(panel, /data-ocs-locale-preserve/);
  assert.match(panel, /preserveLocaleContent\(el\('h5', '', item\.fileName\)\)/);
  assert.match(panel, /preserveLocaleContent\(el\('option', '', person\.displayName\)\)/);
  assert.match(panel, /const isEnglish = \(\) =>/);
  assert.match(panel, /const documentStatusLabel = status =>/);
  assert.match(panel, /const documentScanStatusLabel = status =>/);
  assert.match(panel, /const extractionStatusLabel = status =>/);
  assert.match(panel, /option\.value = value/);
  assert.match(panel, /documentStatusLabel\(item\.status\)/);
  assert.match(panel, /documentScanStatusLabel\(item\.scanStatus\)/);
});

test('claim document type and policy extraction labels have precise English translations', () => {
  const labels = ['Póliza / declarations', 'Estimado', 'Fotografía', 'Factura', 'Correspondencia', 'Estado hipotecario', 'Otro',
    'Aseguradora', 'Número de póliza', 'Inicio de vigencia', 'Fin de vigencia', 'Dirección', 'Estado de la propiedad',
    'Ciudad', 'Tipo de pérdida', 'Fecha de pérdida', 'Descripción del daño', 'Prestamista', 'Estado del préstamo', 'Estado de escrow'];
  const language = { value: 'en' };
  const translate = value => translatePortalPreviewText(value, language.value);
  for (const label of labels) {
    const english = translateStaffClaimDocumentText(label, () => language.value, translate);
    assert.notEqual(english, label, `${label} must be translated in the claim-document panel`);
    language.value = 'es';
    assert.equal(translateStaffClaimDocumentText(english, () => language.value, translate), label, `${label} must round-trip through the active locale maps`);
    language.value = 'en';
  }
  assert.equal(translateStaffClaimDocumentText('ZIP', () => 'en', translate), 'ZIP', 'ZIP remains an international abbreviation');
  assert.equal(translatePortalPreviewText('Estado', 'en'), 'Status', 'the document list filter keeps its status meaning');
  assert.match(panel, /region: 'Estado de la propiedad'/, 'the extraction form disambiguates property state from document status');
});

test('claim document UI offers validated upload, pending retry, versioned metadata edits, archive and safe download', () => {
  for (const label of ['Revisar carga de documento', 'Subir contenido al registro confirmado', 'Editar metadatos', 'Archivar', 'Restaurar', 'Descargar archivo', 'Actualizar estado del escaneo']) assert.ok(panel.includes(label));
  assert.match(panel, /creation\.review\(file,documentType,classification\)/);
  assert.match(panel, /client\.uploadClaimDocumentContent\(/);
  assert.match(panel, /uploadAbortController\?\.abort\(\)/);
  assert.match(panel, /return Object\.freeze\(\{ mount, openSource, refresh: refreshPermissions, dispose, beginArtifactRender:[\s\S]*?get artifactBlocked\(\)\{return artifactBusy\(\)\},get blocked\(/);
  assert.match(panel, /client\.updateClaimDocument\(/);
  assert.match(panel, /client\.downloadClaimDocument\(/);
  assert.match(panel, /globalThis\.confirm/);
  assert.match(panel, /reportValidity\(\)/);
  assert.match(panel, /en cuarentena/);
  assert.match(styles, /@media\(max-width:760px\)[^{]*\{[^}]*\.staff-claim-doc/);
});

test('portal publication is separate, permission-gated, scan-gated and requires a linked policyholder plus human confirmation', () => {
  for (const label of ['Configurar acceso del portal', 'Quitar acceso del portal', 'Confirmo que este archivo se mostrará en el portal', 'Compartir con titular']) assert.ok(panel.includes(label));
  assert.match(panel, /documents\.publish/);
  assert.match(panel, /clients\.read/);
  assert.match(panel, /item\.classification === 'customer_shareable' && item\.status === 'available_internal' && item\.scanStatus === 'clean'/);
  assert.match(panel, /client\.readPolicyholders\(clientId/);
  assert.match(panel, /page\.items\.filter\(person => linkedPolicyholderIds\.has\(person\.id\)\)/);
  assert.match(panel, /client\.setClaimDocumentPublication\(claimId, item, \{ visibility, policyholderId, confirmed: true \}\)/);
  assert.match(panel, /globalThis\.confirm/);
});

test('claim document queue retains explicit loading, error, empty, paging and background scan refresh states', () => {
  assert.match(panel, /Cargando documentos autorizados/);
  assert.match(panel, /No hay documentos para estos filtros/);
  assert.match(panel, /role', 'alert'/);
  assert.match(panel, /Cargar más/);
  assert.match(panel, /state\.generation/);
  assert.match(panel, /hasCapability\('documents\.read'\)/);
});

test('the authenticated claim document panel revalidates scan state on focus or resume while mounted and idle', () => {
  const windowListeners = new Map();
  const documentListeners = new Map();
  const timers = new Map();
  let nextTimer = 0;
  const windowTarget = { addEventListener: (name, callback) => windowListeners.set(name, callback), removeEventListener: name => windowListeners.delete(name), setInterval: callback => { const id = ++nextTimer; timers.set(id, callback); return id; }, clearInterval: id => timers.delete(id) };
  const documentTarget = { visibilityState: 'visible', addEventListener: (name, callback) => documentListeners.set(name, callback), removeEventListener: name => documentListeners.delete(name) };
  let mounted = false;
  let busy = false;
  let refreshes = 0;const reasons=[];
  const dispose = installStaffClaimDocumentRevalidation({ windowTarget, documentTarget, isMounted: () => mounted, isBusy: () => busy, refresh: ({reason}) => { refreshes += 1;reasons.push(reason); }, intervalMs: 30_000 });
  windowListeners.get('focus')();
  assert.equal(refreshes, 0, 'unmounted claim views do not revalidate');
  assert.equal(timers.size, 0, 'unmounted claim views do not hold a timer');
  mounted = true;
  busy = true;
  windowListeners.get('focus')();
  assert.equal(refreshes, 0, 'in-flight document operations are not interrupted');
  assert.equal(timers.size, 1, 'the mounted panel owns only one timer');
  busy = false;
  windowListeners.get('focus')();
  assert.equal(refreshes, 1, 'the mounted claim panel refreshes when the app regains focus');
  [...timers.values()][0]();
  assert.equal(refreshes, 2, 'periodic revalidation refreshes scanner results while the claim remains open');
  documentTarget.visibilityState = 'hidden';
  documentListeners.get('visibilitychange')();
  assert.equal(refreshes, 2, 'hidden tabs do not revalidate');
  assert.equal(timers.size, 0, 'hidden tabs cancel the timer');
  documentTarget.visibilityState = 'visible';
  documentListeners.get('visibilitychange')();
  assert.deepEqual(reasons,['focus','interval','visibility']);
  assert.equal(refreshes, 3, 'resuming the visible claim view refreshes scan and publication state');
  dispose();
  assert.equal(windowListeners.size + documentListeners.size, 0, 'disposing removes the event listeners');
  assert.equal(timers.size, 0, 'disposing clears the periodic timer');
  assert.match(panel, /installStaffClaimDocumentRevalidation\(\{[\s\S]*?isMounted: \(\) => Boolean\(container\?\.isConnected && state\.capabilityLoaded && hasCapability\('documents\.read'\)\)[\s\S]*?isBusy: \(\) => familyBusy\(\) \|\| intakeBusy\(\) \|\| artifactBusy\(\) \|\| metadataBusy\(\) \|\| Boolean\(versions\?\.view\(\)\.loading\|\|versions\?\.view\(\)\.download.busy\) \|\| Boolean\(state\.pending\) \|\| state\.busy \|\| state\.loading \|\| state\.capabilityLoading[\s\S]*?refresh: \(\{reason\}=\{\}\) => consent\?\.view\(\)\.selected\?consent\.revalidate\(\):family\?\.view\(\)\.selected\?family\.revalidate\(\):reason==='interval'&&versions\?\.view\(\)\.selection\?versions\.revalidate\(\):refreshPermissions\(\)/);
  assert.match(panel, /function dispose\(\) \{[\s\S]*?removeRevalidationListeners\?\.\(\)/);
});

test('document downloads are abortable, discard stale bytes, redact denied access, and revoke temporary object URLs', () => {
  assert.match(panel, /let downloadGeneration = 0/);
  assert.match(panel, /async function downloadDocument\(item\)[\s\S]*?new AbortController\(\)[\s\S]*?client\.downloadClaimDocument\(claimId, item, \{ signal: controller\.signal \}\)/);
  assert.match(panel, /if \(disposed \|\| generation !== downloadGeneration \|\| !hasCapability\('documents\.read'\)\) return/);
  assert.match(panel, /if \(error\.status === 403\) \{ redactDocumentReadState\(error\.message \|\| 'El permiso para descargar documentos/);
  assert.match(panel, /function cancelPendingDownload\(\)[\s\S]*?downloadAbortController\?\.abort\(\)[\s\S]*?URL\.revokeObjectURL\(downloadObjectUrl\)/);
  assert.match(panel, /function redactDocumentReadState\(message\) \{\s*clearStaffClaimDocumentFilters\(state\);filterForm=null;\s*sourceGeneration\+\+; state\.source = null; state\.sourceLoading = false; state\.sourceError = '';\s*cancelPendingDownload\(\); state\.busy = false/);
  assert.match(panel, /async function refreshPermissions\(\) \{\s*if\(familyBusy\(\)\|\|intakeBusy\(\)\|\|artifactBusy\(\)\)return false;\s*if \(state\.busy \|\| state\.pending\) return;\s*cancelPendingDownload\(\)/);
  assert.match(panel, /function dispose\(\)[\s\S]*?cancelPendingDownload\(\)/);
});

test('applying document filters supersedes an in-flight page and loads with the current filter snapshot', () => {
  assert.match(panel, /filterForm=renderStaffClaimDocumentFilters\(\{draft:state\.filterDraft[\s\S]*?onApply:filters=>\{state\.filterDraft=\{\.\.\.filters\};state\.query=filters\.query;state\.status=filters\.status;state\.classification=filters\.classification;state\.page=null;void load\(null,\{force:true\}\)/);
  assert.match(panel, /const generation = \+\+state\.generation; const prior = cursor \? state\.page : null; state\.loading = true/);
  assert.match(panel, /if \(generation !== state\.generation\) return;\s*state\.page = cursor \? \{ items: \[\.\.\.prior\.items, \.\.\.page\.items\]/);
});

test('document event history is permission-gated, document-scoped, paginated and minimized', () => {
  assert.match(panel, /hasCapability\('activity\.read'\)/);
  assert.match(panel, /client\.readActivity\(claimId, cursor, \{ documentId: item\.id \}\)/);
  assert.match(panel, /event\.objectType === 'document' && event\.objectId === item\.id/);
  assert.match(panel, /event\.eventType\.replaceAll\('\.', ' · '\)/);
  assert.match(panel, /marcador de versión registrado, sin payloads ni versiones previas de los bytes/);
  assert.match(panel, /event\.documentVersion\).*v\$\{event\.documentVersion\}/);
  assert.match(panel, /Cargar eventos anteriores/);
  assert.match(panel, /function redactDeniedActivityRead\(message\)[\s\S]*?state\.history = Object\.create\(null\); state\.historyErrors = Object\.create\(null\); state\.historyLoading = ''[\s\S]*?capability !== 'activity\.read'/);
  assert.match(panel, /if \(error\.status === 403\) redactDeniedActivityRead\(error\.message \|\| 'El permiso para consultar el historial/);
  assert.match(panel, /function redactDeniedActivityRead\(message\)[\s\S]*?state\.capabilities = state\.capabilities\.filter\(capability => capability !== 'activity\.read'\)/);
});

test('document upload retries preserve metadata idempotency and make cancellation semantics explicit', () => {
  assert.doesNotMatch(panel, /metadataAttempt/);
  assert.match(panel, /createStaffDocumentCreationFlow/);
  assert.match(panel, /renderStaffDocumentCreation/);
  assert.match(panel, /file\.files\?\.\[0\] \|\| state\.pending\?\.file \|\| state\.selectedFile/);
  assert.match(panel, /Dejar carga para después/);
  assert.match(panel, /Los metadatos del servidor no se eliminan/);
});

test('confirmed document writes report committed changes; parent invalidation remains bound to current scope',()=>{
  for(const [name,operation] of [['changePublication','publication'],['upload','content-upload'],['updateMetadata','metadata-update']]){
    const start=panel.indexOf(`async function ${name}(`);const next=panel.indexOf('\n  async function ',start+1);const body=panel.slice(start,next===-1?undefined:next);
    assert.ok(body.includes('onDocumentsChanged('),`${name} reports its committed document change`);
    const confirm=operation==='metadata-update'?body.indexOf('await client.updateClaimDocument'):body.indexOf('await client.');
    const invalidate=body.indexOf('onDocumentsChanged(',confirm);
    assert.ok(confirm>=0&&invalidate>confirm,`${name} invalidates only after the API confirms the write`);
    if(name==='upload'){
      assert.equal((body.match(/onDocumentsChanged\(/g)||[]).length,1,'content upload invalidates once; creation flow owns metadata confirmation');
      const contentWrite=body.indexOf('await client.uploadClaimDocumentContent(');assert.ok(body.indexOf('onDocumentsChanged(',contentWrite)>contentWrite);
      assert.ok(body.includes('await client.readClaimDocument('),'current record precedes sending bytes');
    }
    if(name==='changePublication')assert.ok(invalidate<body.indexOf('if (disposed) return'), 'publication invalidates before a disposed panel exits');
  }
  assert.match(core,/onDocumentsChanged:\(\)=>\{if\(current\(\)\)invalidateDocuments\(context,scope\)/);
  assert.match(core,/onClaimUpdated:claim=>\{if\(!current\(\)[^\n]*return;invalidateDocuments\(context,scope\)/);
});

test('claim document extraction is manual, clean-source gated, independently reviewed, and separately applied by explicit action', () => {
  for (const label of ['Preparar propuesta manual', 'Crear propuesta manual', 'Enviar a revisión', 'Revisar propuesta', 'Aprobar campos seleccionados', 'Rechazar propuesta']) assert.ok(panel.includes(label));
  assert.match(panel, /esta demo no usa IA ni envía archivos a servicios externos/);
  assert.match(panel, /item.status === 'available_internal' && item.scanStatus === 'clean'/);
  assert.match(panel, /client.createClaimDocumentExtractionDraft/);
  assert.match(panel, /client.updateClaimDocumentExtractionDraft/);
  assert.match(panel, /client.submitClaimDocumentExtractionDraft/);
  assert.match(panel, /client.reviewClaimDocumentExtractionDraft/);
  assert.match(panel, /la aprobación no actualiza el claim/i);
  assert.match(panel, /client.applyClaimDocumentExtractionDraft/);
  assert.match(panel, /Aplicar campos aprobados al claim/);
  assert.match(panel, /claims\.write/);
  assert.match(panel, /documents\.review_extraction/);
});

test('claim extraction controls require the full runtime read scope before loading or mutating drafts', () => {
  assert.match(panel, /const canReadExtraction = \(\) => hasCapability\('claims\.read'\) && hasCapability\('documents\.read'\)/);
  assert.match(panel, /const canProposeExtraction = \(\) => canReadExtraction\(\) && hasCapability\('documents\.extract'\)/);
  assert.match(panel, /const canReviewExtraction = \(\) => canReadExtraction\(\) && hasCapability\('documents\.review_extraction'\)/);
  assert.match(panel, /if \(!canReadExtraction\(\) \|\| !hasExtractionAction\(\) \|\| state\.extractionLoading\) return/);
  assert.match(panel, /canReadExtraction\(\) && hasExtractionAction\(\) \? loadExtractionDrafts\(\)/);
  assert.match(panel, /este rol también necesita claims\.read y documents\.read/);
  assert.match(panel, /if \(!canProposeExtraction\(\)\) \{ state\.error = 'Tu rol no puede crear ni editar propuestas de extracción\.'/);
  assert.match(panel, /if \(!canReviewExtraction\(\)\) \{ state\.error = 'Tu rol no puede revisar propuestas de extracción\.'/);
});

test('claim document refresh rechecks live role capabilities and clears stale role-scoped data first', () => {
  assert.match(panel, /refresh\.addEventListener\('click', \(\) => void refreshPermissions\(\)\)/);
  assert.match(panel, /async function refreshPermissions\(\) \{\s*if\(familyBusy\(\)\|\|intakeBusy\(\)\|\|artifactBusy\(\)\)return false;\s*if \(state\.busy \|\| state\.pending\) return;\s*cancelPendingDownload\(\);\s*sourceGeneration\+\+; state\.source = null; state\.sourceLoading = false; state\.sourceError = '';\s*capabilityGeneration\+\+; policyholderGeneration\+\+; extractionGeneration\+\+; state\.historyGeneration\+\+; state\.generation\+\+;\s*state\.page = null;/);
  assert.match(panel, /state\.history = Object\.create\(null\); state\.historyErrors = Object\.create\(null\); state\.historyLoading = ''/);
  assert.match(panel, /state\.extractionDrafts = \[\];[\s\S]*?state\.policyholders = \[\];/);
  assert.match(panel, /state\.capabilityLoaded = false;\s*await mount\(container\);/);
  assert.match(panel, /state\.selectedFile = null; state\.pending = null; state\.editing = null/);
  assert.match(panel, /const capabilities = await client\.capabilities\(\); if \(generation !== capabilityGeneration\) return; state\.capabilities = capabilities; state\.capabilityLoaded = true;/);
});

test('permission refresh fences late list, policyholder, extraction, and capability responses', () => {
  for (const name of ['capabilityGeneration', 'policyholderGeneration', 'extractionGeneration']) assert.match(panel, new RegExp(`let ${name} = 0`));
  assert.match(panel, /if \(generation !== extractionGeneration\) return/);
  assert.match(panel, /if \(generation !== policyholderGeneration\) return/);
  assert.match(panel, /if \(generation !== capabilityGeneration\) return/);
  assert.match(panel, /refresh\.disabled = state\.loading \|\| state\.busy \|\| Boolean\(state\.pending\) \|\| state\.capabilityLoading/);
});

test('denied document list reads redact every cached document-derived projection, including paginated rows', () => {
  assert.match(panel, /if \(error\.status === 403\) redactDocumentReadState\(error\.message \|\| 'El permiso documental cambió; se ocultaron los datos del expediente\.'\)/);
  assert.match(panel, /function redactDocumentReadState\(message\)[\s\S]*?state\.generation\+\+; state\.page = null; state\.loading = false/);
  assert.match(panel, /state\.history = Object\.create\(null\); state\.historyErrors = Object\.create\(null\); state\.historyLoading = ''/);
  assert.match(panel, /state\.extractionDrafts = \[\]; state\.extractionLoading = false/);
  assert.match(panel, /state\.policyholders = \[\]; state\.policyholdersLoaded = false/);
  assert.match(panel, /'documents\.read', 'documents\.extract', 'documents\.review_extraction', 'activity\.read'/);
});

test('unauthorized document reads redact cached claim-document state before session revalidation', () => {
  assert.match(panel, /function handleUnauthorized\(error\)[\s\S]*?redactDocumentReadState\(error\?\.message[\s\S]*?render\(\)[\s\S]*?onAuthError\(error\)/);
  assert.match(panel, /if \(error\.status === 401\) handleUnauthorized\(error\)/);
  assert.match(core,/onAuthError:async error=>\{if\(!current\(\)\)return;[\s\S]*?context\.redactStaffDocumentsAfterDeniedRead\(error\.message\);return\}context\.staffCapabilitiesVerified=false;await redactStaffClaimScopeAfterDeniedRead/);
});

test('stale extraction, policyholder, and capability 401 responses cannot redact the current panel', () => {
  assert.match(panel, /catch \(error\) \{ if \(generation !== extractionGeneration\) return; if \(error\.status === 401\) handleUnauthorized\(error\)/);
  assert.match(panel, /catch \(error\) \{ if \(generation !== policyholderGeneration\) return; if \(error\.status === 401\) handleUnauthorized\(error\)/);
  assert.match(panel, /catch \(error\) \{ if \(generation !== capabilityGeneration\) return; if \(error\.status === 401 \|\| error\.status === 403 && \(error\.claimReadDenied === true \|\| error\.documentsReadDenied === true\)\) \{ handleUnauthorized\(error\); return; \}/);
});

test('document redaction fences capability refreshes and offers a recovery action', () => {
  assert.match(panel, /function redactDocumentReadState\(message\)[\s\S]*?capabilityGeneration\+\+; state\.capabilityLoaded = false; state\.capabilityLoading = false/);
  assert.match(panel, /if \(!hasCapability\('documents\.read'\)\) \{ root\.append\(el\('p',[\s\S]*?if \(state\.capabilityLoading\) \{ const checking = el\('p', 'staff-claim-doc-note', 'Verificando permisos…'\); checking\.setAttribute\('role', 'status'\)/);
  assert.match(panel, /const retry = el\('button', 'btn sm', 'Volver a verificar permisos'\); retry\.type = 'button';retry\.dataset\.documentVersionFocus='reverify'; retry\.disabled = state\.capabilityLoading \|\| state\.busy;[\s\S]*?retry\.addEventListener\('click', \(\) => void refreshPermissions\(\)\)/);
  assert.match(panel, /state\.capabilityLoading = true;\s*render\(\);\s*mountReady = \(async \(\) => \{\s*try \{ const capabilities = await client\.capabilities\(\)/);
});

test('denied extraction and policyholder reads redact their scoped cached values and fence late pages', () => {
  assert.match(panel, /error\.status === 403\) redactDeniedExtractionRead\(/);
  assert.match(panel, /function redactDeniedExtractionRead\(message\)[\s\S]*?state\.extractionDrafts = \[\];[\s\S]*?state\.capabilities = state\.capabilities\.filter\(capability => !\['documents\.extract', 'documents\.review_extraction'\]/);
  assert.match(panel, /error\.status === 403\) redactDeniedPolicyholderRead\(/);
  assert.match(panel, /function redactDeniedPolicyholderRead\(message\)[\s\S]*?state\.policyholders = \[\];[\s\S]*?!\['clients\.read', 'documents\.publish'\]\.includes\(capability\)/);
  assert.match(panel, /if \(generation !== policyholderGeneration \|\| !hasCapability\('clients\.read'\) \|\| !hasCapability\('documents\.publish'\)\) return/);
  assert.match(panel, /function redactDeniedPublication\(message\)[\s\S]*?capability !== 'documents\.publish'/);
  assert.match(panel, /error\.status === 403\) await handleDeniedPublication\(error\.message\)/);
});

test('extraction review and application denials remove mutation capabilities without discarding authorized reads', () => {
  assert.match(panel, /function redactDeniedExtractionReview\(message, \{ claimsWrite = false \} = \{\}\)[\s\S]*?state\.extractionReview = ''; state\.extractionApply = ''/);
  assert.match(panel, /state\.capabilities = state\.capabilities\.filter\(capability => capability !== 'documents\.review_extraction' && \(!claimsWrite \|\| capability !== 'claims\.write'\)\)/);
  assert.match(panel, /error\.status === 403\) await handleDeniedExtractionReview\(error\.message\)/);
  assert.match(panel, /error\.status === 403\) await handleDeniedExtractionReview\(error\.message, \{ claimsWrite: true \}\)/);
  assert.match(panel, /const currentClaim = await client\.read\(claimId, clientId\);\s*if \(!canApplyExtraction\(\)\) throw Object\.assign\(new Error\('El permiso para aplicar campos/);
});

test('exact document source labels actions and nullable byte-size are localized without changing file names',()=>{for(const[es,en]of[['Documento fuente','Source document'],['Actualizar documento fuente','Refresh source document'],['Editar metadatos','Edit metadata'],['Adjuntar archivo','Attach file'],['Historial de eventos del documento','Document event history'],['Cargar historial','Load history'],['tamaño desconocido','unknown size']]){assert.equal(translateStaffClaimDocumentText(es,()=> 'en'),en);assert.equal(translateStaffClaimDocumentText(en,()=> 'es'),es)}});
