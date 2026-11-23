import {createStaffDocumentFamilyConsentPanel} from './staff-document-family-consent-panel.js';
import {renderFamilyConsent,captureFamilyConsentFocus} from './staff-document-family-consent-view.js';
import {familyConsentCopy} from './staff-document-family-consent-copy.js';
import {createStaffDocumentFamilyReviewPanel} from './staff-document-family-review-panel.js';
import {renderFamilyReview,captureFamilyReviewFocus} from './staff-document-family-review-view.js';
import {familyReviewCopy} from './staff-document-family-review-copy.js';
import{createStaffDocumentVersionFlow,eligibleStaffDocumentVersion}from'./staff-document-version-flow.js';
import{renderStaffDocumentVersion,captureStaffDocumentVersionFocus}from'./staff-document-version-view.js';
import{createStaffDocumentHistoryView,captureStaffDocumentHistoryFocus}from'./staff-document-history-view.js';
import{createStaffDocumentCreationFlow}from'./staff-document-creation-flow.js';
import{renderStaffDocumentCreation,captureStaffDocumentCreationFocus}from'./staff-document-creation-view.js';
import{createStaffClaimTemplateArtifacts}from'./staff-claim-template-artifacts.js';
import{renderStaffClaimTemplateArtifacts,captureStaffClaimTemplateArtifactFocus}from'./staff-claim-template-artifact-view.js';
import{captureReplacementFocus}from'./task-mutation-focus.js';
import{emptyStaffClaimDocumentFilters,clearStaffClaimDocumentFilters,renderStaffClaimDocumentFilters}from'./staff-claim-document-filters.js';
import{assertStaffDocumentReadCapability}from'./read-access-denied.js';
import { translateStaffClaimDocumentText } from './staff-claim-document-i18n.js';

const el = (tag, cls, text) => { const node = document.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = text; return node; };
const TYPES = [['policy_declaration', 'Póliza / declarations'], ['estimate', 'Estimado'], ['photo', 'Fotografía'], ['invoice', 'Factura'], ['correspondence', 'Correspondencia'], ['mortgage_statement', 'Estado hipotecario'], ['other', 'Otro']];
const CLASSIFICATIONS = [['internal', 'Interno'], ['customer_shareable', 'Compartible con cliente'], ['restricted', 'Restringido']];
const EXTRACTION_FIELDS = Object.freeze({
  policy_declaration: { policy: { carrierName: 'Aseguradora', policyNumber: 'Número de póliza', effectiveDate: 'Inicio de vigencia', expirationDate: 'Fin de vigencia' }, property: { addressLine1: 'Dirección', city: 'Ciudad', region: 'Estado de la propiedad', postalCode: 'ZIP' } },
  estimate: { claim: { lossType: 'Tipo de pérdida', lossDate: 'Fecha de pérdida', damageDescription: 'Descripción del daño' }, property: { addressLine1: 'Dirección', city: 'Ciudad', region: 'Estado de la propiedad', postalCode: 'ZIP' } },
  invoice: { claim: { lossType: 'Tipo de pérdida', lossDate: 'Fecha de pérdida', damageDescription: 'Descripción del daño' }, property: { addressLine1: 'Dirección', city: 'Ciudad', region: 'Estado de la propiedad', postalCode: 'ZIP' } },
  correspondence: { claim: { lossType: 'Tipo de pérdida', lossDate: 'Fecha de pérdida', damageDescription: 'Descripción del daño' } },
  mortgage_statement: { mortgage: { lenderName: 'Prestamista', loanStatus: 'Estado del préstamo', escrowStatus: 'Estado de escrow' }, property: { addressLine1: 'Dirección', city: 'Ciudad', region: 'Estado de la propiedad', postalCode: 'ZIP' } },
  other: { claim: { lossType: 'Tipo de pérdida', lossDate: 'Fecha de pérdida', damageDescription: 'Descripción del daño' } },
});

export function installStaffClaimDocumentRevalidation({ windowTarget = globalThis.window, documentTarget = globalThis.document, isMounted, isBusy, refresh, intervalMs = 30_000 } = {}) {
  if (!windowTarget?.addEventListener || !documentTarget?.addEventListener || typeof isMounted !== 'function' || typeof isBusy !== 'function' || typeof refresh !== 'function') return () => {};
  let disposed = false;
  let interval = null;
  const eligible = () => !disposed && documentTarget.visibilityState !== 'hidden' && isMounted() === true;
  const stop = () => { if (interval !== null) windowTarget.clearInterval?.(interval); interval = null; };
  const revalidate = (reason = 'interval') => {
    if (!eligible() || isBusy() === true) return;
    void refresh({reason});
  };
  const sync = () => {
    if (!eligible()) { stop(); return; }
    if (interval === null && typeof windowTarget.setInterval === 'function') interval = windowTarget.setInterval(revalidate, intervalMs);
  };
  const onFocus = () => { sync(); revalidate('focus'); };
  const onVisibility = () => { sync(); revalidate('visibility'); };
  windowTarget.addEventListener('focus', onFocus);
  documentTarget.addEventListener('visibilitychange', onVisibility);
  sync();
  const dispose = () => {
    disposed = true;
    stop();
    windowTarget.removeEventListener?.('focus', onFocus);
    documentTarget.removeEventListener?.('visibilitychange', onVisibility);
  };
  dispose.sync = sync;
  return dispose;
}

export function createStaffClaimDocumentPanel({ client, claimId, clientId, policyholderIds, onAuthError = () => {}, onClaimUpdated = () => {}, onDocumentsChanged = () => {}, translate = value => value, language = () => 'es', writeCapabilityAllowed = () => true, artifactContext = null } = {}) {
  if (!client || !/^[0-9a-f-]{36}$/i.test(claimId || '') || !/^[0-9a-f-]{36}$/i.test(clientId || '') || typeof client.readClaimDocuments !== 'function'
    || !Array.isArray(policyholderIds) || policyholderIds.length > 10 || policyholderIds.some(id => !/^[0-9a-f-]{36}$/i.test(id)) || new Set(policyholderIds).size !== policyholderIds.length) throw new TypeError('An authenticated claim document panel is required.');
  const linkedPolicyholderIds = new Set(policyholderIds);
  const state = { filterDraft:emptyStaffClaimDocumentFilters(),capabilities: [], capabilityLoaded: false, capabilityLoading: false, policyholders: [], policyholdersLoaded: false, policyholderCursor: null, policyholderLoading: false, page: null, loading: false, busy: false, error: '', message: '', selectedFile: null, pending: null, formDocumentType: 'policy_declaration', formClassification: 'internal', publicationDocument: '', query: '', status: '', classification: '', editing: null, extractionDocument: '', extractionDrafts: [], extractionLoading: false, extractionEditor: null, extractionReview: '', extractionApply: '', history: Object.create(null), historyErrors: Object.create(null), historyLoading: '', historyGeneration: 0, generation: 0 };
  let container,filterForm=null;
  let mountReady = Promise.resolve(), sourceGeneration = 0;
  Object.assign(state, { sourceId: null, source: null, sourceLoading: false, sourceError: '' });
  let capabilityGeneration = 0;
  let policyholderGeneration = 0;
  let extractionGeneration = 0;
  let downloadGeneration = 0;
  let disposed = false;
  let uploadAbortController = null;
  let downloadAbortController = null;
  let downloadObjectUrl = '';
  let downloadRevokeTimer = null;
  let removeRevalidationListeners = null;

  const versions=typeof client.documentHistory==='function'?createStaffDocumentHistoryView({client,claimId,current:()=>!disposed&&hasCapability('documents.read')&&(!artifactContext||artifactContext.current()===true),language,onChange:()=>render(),onDenied:error=>{if(error.status===401)handleUnauthorized(error);else{redactDocumentReadState(t('El acceso documental cambió. Verifica los permisos.'));render();}}}):null;
  let family=null,consent=null,lastFamilyLock=false,lastConsentLock=false;
  const familyCurrent=()=>!disposed&&Boolean(artifactContext?.current())&&artifactContext.getContext()?.selectedAgency?.role==='agency_admin'&&hasCapability('agency.access.manage')&&hasCapability('documents.read');
  const reviewBusy=()=>Boolean(family?.current()&&family.blocked());
  const consentBusy=()=>Boolean(consent?.current()&&consent.blocked());
  const familyBusy=()=>reviewBusy()||consentBusy();
  let intake=null;
  const intakeBusy=()=>Boolean(intake?.current()&&intake.view().locked);
  let creation=null,lastCreationLock=false;
  const metadataBusy=()=>Boolean(creation?.current()&&creation.view().locked);
  let artifacts=null,lastArtifactLock=false;
  const artifactBusy=()=>{const view=artifacts?.view();return Boolean(artifacts?.current()&&view?.locked&&!view.otherClaim)};
  if(artifactContext&&typeof client.documentTemplates==='function')artifacts=createStaffClaimTemplateArtifacts({client,getContext:artifactContext.getContext,getClaim:artifactContext.getClaim,current:artifactContext.current,getStorage:artifactContext.getStorage,peerPending:()=>Boolean(state.busy||state.loading||state.capabilityLoading||state.sourceLoading||state.pending||familyBusy()||metadataBusy()||intakeBusy()||state.extractionEditor||artifactContext.peerPending?.()),
    onChange:()=>{const locked=artifactBusy(),changed=locked!==lastArtifactLock;lastArtifactLock=locked;render();if(changed)artifactContext.onStateChanged?.()},
    onDenied:error=>{if(error.status===401||error.claimReadDenied||error.documentsReadDenied)handleUnauthorized(error)},
    onCommitted:async()=>{onDocumentsChanged();await load(null,{force:true,artifactCommit:true});return !state.error}
  });
  if(artifactContext&&typeof client.documentCreation==='function')creation=createStaffDocumentCreationFlow({client,claimId,clientId,getContext:artifactContext.getContext,current:artifactContext.current,getStorage:artifactContext.getStorage,
    writeAllowed:()=>hasCapability('documents.write'),peerPending:()=>Boolean(familyBusy()||artifactBusy()||intakeBusy()||state.busy||state.pending||state.editing||state.extractionEditor||artifactContext.creationPeerPending?.()),
    onChange:()=>{render();},
    onDenied:error=>{if(error.status===401||error.documentsReadDenied||error.claimReadDenied)handleUnauthorized(error);else void handleDeniedDocumentWrite('El permiso documental cambió. Se conservó el intento guardado.');},
    onCancelled:()=>{state.selectedFile=null;state.pending=null;},
    onUnavailable:()=>{redactDocumentReadState('No se pudo verificar el resultado documental. Se ocultaron los datos hasta volver a comprobar el acceso.');render();},
    onCommitted:async(record,{file,writeAllowed})=>{if(disposed)return;onDocumentsChanged({claimId,clientId,documentId:record.id,operation:'metadata-create',document:record});state.sourceId=record.id;state.source=record;state.selectedFile=null;
      if(record.status==='metadata_only'&&record.scanStatus==='not_uploaded'&&record.visibility==='internal'){if(!writeAllowed||!hasCapability('documents.write')){if(!writeAllowed)state.capabilities=state.capabilities.filter(v=>v!=='documents.write');state.pending=null;state.message='Metadatos confirmados. La carga de contenido requiere permiso documental vigente.';await load(null,{force:true});return;}state.pending={document:record,file,contentKey:globalThis.crypto.randomUUID()};state.formDocumentType=record.documentType;state.formClassification=record.classification;if(file)await upload(file,record.documentType,record.classification,{metadataCommit:true});else{state.message='Metadatos confirmados. Selecciona el archivo para cargar contenido en este mismo registro.';await load(null,{force:true});}}
      else{state.pending=null;state.message='El registro ya tiene contenido o cambió de estado. Se releyó sin enviar bytes.';await load(null,{force:true});}}
  });
  if(artifactContext&&typeof client.documentVersions==='function')intake=createStaffDocumentVersionFlow({client,claimId,getContext:artifactContext.getContext,current:artifactContext.current,getStorage:artifactContext.getStorage,
    writeAllowed:()=>hasCapability('documents.write'),peerPending:()=>Boolean(familyBusy()||artifactBusy()||metadataBusy()||state.busy||state.pending||state.editing||state.extractionEditor||state.loading||state.capabilityLoading||artifactContext.creationPeerPending?.()),
    onChange:()=>render(),onDenied:error=>{if(error.status===401||error.documentsReadDenied)handleUnauthorized(error);else if(error.status===404){state.page=null;state.source=null;state.sourceId=null;render();}else void handleDeniedDocumentWrite('El permiso documental cambió. Se conservó el intento guardado.');},
    onCommitted:async(record)=>{versions?.reset();onDocumentsChanged({claimId,clientId,documentId:record.id,operation:'version-receive',document:record});await load(null,{force:true,intakeCommit:true});return !state.error;}
  });
  if(artifactContext&&typeof client.documentFamilyReviews==='function')family=createStaffDocumentFamilyReviewPanel({client,claimId,getContext:artifactContext.getContext,getStorage:artifactContext.getStorage,current:familyCurrent,peerPending:()=>Boolean(consentBusy()||artifactBusy()||metadataBusy()||intakeBusy()||state.busy||state.loading||state.capabilityLoading||state.sourceLoading||state.pending||state.editing||state.extractionEditor||artifactContext.familyPeerPending?.()),onChange:()=>{const locked=familyBusy(),changed=locked!==lastFamilyLock;lastFamilyLock=locked;render();if(changed)artifactContext.onStateChanged?.();},onDenied:error=>{if(error.status===401)handleUnauthorized(error);else{redactDocumentReadState(t('El acceso documental cambió. Verifica los permisos.'));render();}}});
  if(artifactContext&&typeof client.documentFamilyConsents==='function')consent=createStaffDocumentFamilyConsentPanel({client,claimId,getContext:artifactContext.getContext,getStorage:artifactContext.getStorage,current:familyCurrent,peerPending:()=>Boolean(reviewBusy()||artifactBusy()||metadataBusy()||intakeBusy()||state.busy||state.loading||state.capabilityLoading||state.sourceLoading||state.pending||state.editing||state.extractionEditor||artifactContext.familyPeerPending?.()),onChange:()=>{const locked=consentBusy(),changed=locked!==lastConsentLock;lastConsentLock=locked;render();if(changed)artifactContext.onStateChanged?.();},onDenied:error=>{if(error.status===401)handleUnauthorized(error);else{redactDocumentReadState(t('El acceso documental cambió. Verifica los permisos.'));render();}}});
  const intakeAction=async(action,value)=>{if(!intake?.current())return false;if(action==='open'){const marker=intake.view().marker;if(!marker)return false;const record=await client.read(marker.claimId);if(intake.current()&&record.id===marker.claimId)await artifactContext.openCreationClaim?.(record.id,record.clientId);return true;}return intake[action]?.(value);};
  const creationAction=async action=>{if(!creation?.current())return false;if(action==='open'){const marker=creation.view().marker;if(!marker)return false;const record=await client.read(marker.claimId);if(creation.current()&&record.id===marker.claimId)await artifactContext.openCreationClaim?.(record.id,record.clientId);return true;}return creation[action]?.();};
  const artifactAction=(action,value)=>{if(!artifacts?.current())return false;if(action==='list')return artifacts.list();if(action==='search')return artifacts.list({q:value});if(action==='more')return artifacts.list({more:true});if(action.startsWith('select:'))return artifacts.select(action.slice(7));if(action.startsWith('recover:'))return artifacts.recover(action.slice(8));if(['review','confirm','back','close'].includes(action))return artifacts[action]();return false};
  function cancelPendingDownload() {
    downloadGeneration++;
    downloadAbortController?.abort(); downloadAbortController = null;
    if (downloadRevokeTimer !== null) clearTimeout(downloadRevokeTimer);
    downloadRevokeTimer = null;
    if (downloadObjectUrl) URL.revokeObjectURL(downloadObjectUrl);
    downloadObjectUrl = '';
  }

  function abortPendingUpload() { uploadAbortController?.abort(); }

  const isEnglish = () => String(language()).toLowerCase().startsWith('en');
  const t = value => translateStaffClaimDocumentText(value, language, translate);
  const documentTypeLabel = type => t(TYPES.find(([value]) => value === type)?.[1] || type);
  const documentClassificationLabel = classification => t(CLASSIFICATIONS.find(([value]) => value === classification)?.[1] || classification);
  const documentStatusLabel = status => ({ metadata_only: isEnglish() ? 'Metadata only' : 'Solo metadatos', quarantined: isEnglish() ? 'Quarantined' : 'En cuarentena', available_internal: isEnglish() ? 'Available internally' : 'Disponible internamente', archived: isEnglish() ? 'Archived' : 'Archivado' })[status] || t(status);
  const documentScanStatusLabel = status => ({ not_uploaded: isEnglish() ? 'Not uploaded' : 'Sin cargar', pending: isEnglish() ? 'Pending' : 'Pendiente', clean: isEnglish() ? 'Clean' : 'Limpio', rejected: isEnglish() ? 'Rejected' : 'Rechazado' })[status] || t(status);
  const extractionStatusLabel = status => ({ draft: isEnglish() ? 'Draft' : 'Borrador', pending_review: isEnglish() ? 'Pending review' : 'Pendiente de revisión', approved: isEnglish() ? 'Approved' : 'Aprobado', rejected: isEnglish() ? 'Rejected' : 'Rechazado' })[status] || t(status);

  function localizeRenderedTree(root) {
    const walker = document.createTreeWalker(root, 4);
    let node;
    while ((node = walker.nextNode())) {
      if (!node.parentElement?.closest('[data-ocs-locale-preserve]')) node.nodeValue = t(node.nodeValue);
    }
    for (const element of root.querySelectorAll('*')) {
      if (element.closest('[data-ocs-locale-preserve]')) continue;
      for (const attribute of ['aria-label', 'aria-description', 'placeholder', 'title']) {
        if (element.hasAttribute(attribute)) element.setAttribute(attribute, t(element.getAttribute(attribute)));
      }
    }
    if (!root.matches('[data-ocs-locale-preserve]')) {
      for (const attribute of ['aria-label', 'aria-description', 'placeholder', 'title']) {
        if (root.hasAttribute(attribute)) root.setAttribute(attribute, t(root.getAttribute(attribute)));
      }
    }
  }

  function preserveLocaleContent(node) { node.setAttribute('data-ocs-locale-preserve', ''); return node; }

  function redactDocumentReadState(message) {
    clearStaffClaimDocumentFilters(state);filterForm=null;
    sourceGeneration++; state.source = null; state.sourceLoading = false; state.sourceError = '';
    cancelPendingDownload(); state.busy = false;versions?.reset();family?.reset();consent?.reset();
    capabilityGeneration++; state.capabilityLoaded = false; state.capabilityLoading = false;
    state.generation++; state.page = null; state.loading = false;
    extractionGeneration++; state.extractionDrafts = []; state.extractionLoading = false; state.extractionDocument = ''; state.extractionEditor = null; state.extractionReview = '';
    policyholderGeneration++; state.policyholders = []; state.policyholdersLoaded = false; state.policyholderCursor = null; state.policyholderLoading = false; state.publicationDocument = '';
    state.historyGeneration++; state.history = Object.create(null); state.historyErrors = Object.create(null); state.historyLoading = '';
    state.capabilities = state.capabilities.filter(capability => !['documents.read', 'documents.extract', 'documents.review_extraction', 'activity.read'].includes(capability));
    state.selectedFile = null; state.pending = null; state.editing = null; state.error = message;
  }

  function handleUnauthorized(error) {
    abortPendingUpload();
    redactDocumentReadState(error?.message || 'La sesión dejó de autorizar este expediente; los datos documentales se ocultaron mientras se verifica el acceso.');
    render();
    onAuthError(error);
  }

  function redactDeniedExtractionRead(message) {
    extractionGeneration++; state.extractionDrafts = []; state.extractionLoading = false; state.extractionDocument = ''; state.extractionEditor = null; state.extractionReview = '';
    state.capabilities = state.capabilities.filter(capability => !['documents.extract', 'documents.review_extraction'].includes(capability)); state.error = message;
  }

  function redactDeniedActivityRead(message) {
    state.historyGeneration++; state.history = Object.create(null); state.historyErrors = Object.create(null); state.historyLoading = '';
    state.capabilities = state.capabilities.filter(capability => capability !== 'activity.read');
    state.error = message || 'El permiso para consultar el historial ya no está disponible; se conserva la lectura documental autorizada.';
    render();
  }

  function redactDeniedExtractionReview(message, { claimsWrite = false } = {}) {
    extractionGeneration++; state.extractionLoading = false; state.extractionReview = ''; state.extractionApply = '';
    state.capabilities = state.capabilities.filter(capability => capability !== 'documents.review_extraction' && (!claimsWrite || capability !== 'claims.write'));
    state.error = message;
  }

  async function handleDeniedExtractionReview(message, options = {}) {
    const safeMessage = message || (options.claimsWrite
      ? 'El permiso para aplicar campos ya no está disponible; se conserva la vista autorizada.'
      : 'El permiso para revisar borradores ya no está disponible; se conserva la vista autorizada.');
    redactDeniedExtractionReview(safeMessage, options);
    if (canReadExtraction() && hasExtractionAction()) {
      await loadExtractionDrafts();
      if (canReadExtraction()) state.error = safeMessage;
    }
    if (!disposed) render();
  }

  function redactDeniedPolicyholderRead(message) {
    policyholderGeneration++; state.policyholders = []; state.policyholdersLoaded = false; state.policyholderCursor = null; state.policyholderLoading = false; state.publicationDocument = '';
    state.capabilities = state.capabilities.filter(capability => !['clients.read', 'documents.publish'].includes(capability)); state.error = message;
  }

  function redactDeniedPublication(message) {
    policyholderGeneration++; state.policyholders = []; state.policyholdersLoaded = false; state.policyholderCursor = null; state.policyholderLoading = false; state.publicationDocument = '';
    state.capabilities = state.capabilities.filter(capability => capability !== 'documents.publish');
    state.error = message || 'El permiso para publicar documentos ya no está disponible; se conserva la vista interna autorizada.';
  }

  async function handleDeniedPublication(message) {
    const safeMessage = message || 'El permiso para publicar documentos ya no está disponible; se conserva la vista interna autorizada.';
    redactDeniedPublication(safeMessage);
    if (hasCapability('documents.read')) {
      await load(null, { force: true });
      if (hasCapability('documents.read')) state.error = safeMessage;
    }
    if (!disposed) render();
  }

  function redactDeniedDocumentWrite(message) {
    abortPendingUpload();
    state.capabilities = state.capabilities.filter(capability => capability !== 'documents.write');
    state.selectedFile = null; state.pending = null; state.editing = null;
    state.error = message || 'El permiso para modificar documentos ya no está disponible; los documentos legibles permanecen en modo de solo lectura.';
  }

  async function handleDeniedDocumentWrite(message) {
    const safeMessage = message || 'El permiso para modificar documentos ya no está disponible; los documentos legibles permanecen en modo de solo lectura.';
    redactDeniedDocumentWrite(safeMessage);
    if (hasCapability('documents.read')) {
      await load(null, { force: true });
      if (hasCapability('documents.read')) state.error = safeMessage;
    }
    if (!disposed) render();
  }

  const hasCapability = capability => state.capabilities.includes(capability) && writeCapabilityAllowed(capability) === true;
  const canReadExtraction = () => hasCapability('claims.read') && hasCapability('documents.read');
  const canProposeExtraction = () => canReadExtraction() && hasCapability('documents.extract');
  const canReviewExtraction = () => canReadExtraction() && hasCapability('documents.review_extraction');
  const canApplyExtraction = () => canReviewExtraction() && hasCapability('claims.write') && typeof client.applyClaimDocumentExtractionDraft === 'function';
  const hasExtractionAction = () => hasCapability('documents.extract') || hasCapability('documents.review_extraction');

  function render() {
    if (!container) return;
    removeRevalidationListeners?.sync?.();
    const focusedSource = container.contains(document.activeElement) && document.activeElement?.dataset?.documentSourceHeading !== undefined ? document.activeElement.dataset.documentSourceId : null;
    const restoreSourceFocus = () => { if (!focusedSource || !container?.isConnected) return; const heading = [...container.querySelectorAll('[data-document-source-heading]')].find(n => n.dataset.documentSourceId === focusedSource); heading?.focus(); };
    const artifactOrigin=document.activeElement,artifactKey=artifactOrigin?.dataset?.claimTemplateFocus;
    const artifactFocus=artifactKey&&document.addEventListener?captureReplacementFocus(document,artifactOrigin,()=>!disposed&&Boolean(container?.isConnected),()=>{const nodes=[...container.querySelectorAll('[data-claim-template-focus]')];return nodes.find(n=>n.dataset.claimTemplateFocus===artifactKey&&!n.disabled)||nodes.find(n=>n.dataset.claimTemplateFocus==='heading')}):null;
    const restoreArtifactFocus=()=>{artifactFocus?.restore();artifactFocus?.dispose()};
    const restoreVersionFocus=captureStaffDocumentHistoryFocus(document,()=>!disposed&&Boolean(container?.isConnected)&&(!artifactContext||artifactContext.current()===true),()=>container);
    const restoreIntakeFocus=captureStaffDocumentVersionFocus(document,()=>!disposed&&Boolean(intake?.current()),()=>container);
    const restoreCreationFocus=captureStaffDocumentCreationFocus(document,()=>!disposed&&Boolean(creation?.current()),()=>container);
    const restoreFamilyFocus=captureFamilyReviewFocus(document,()=>Boolean(family?.current()),()=>container);
    const restoreConsentFocus=captureFamilyConsentFocus(document,()=>Boolean(consent?.current()),()=>container,consent);
    filterForm=null;container.replaceChildren();
    
    const root = el('section', 'staff-claim-documents'); root.setAttribute('aria-label', 'Documentos del claim');root.tabIndex=-1;root.dataset.documentVersionFocus='panel-heading';
    if (state.sourceId) {
      const source = el('section', 'staff-claim-doc-source'); source.dataset.documentSourceId = state.sourceId;
      const title = state.source && hasCapability('documents.read') ? state.source.fileName : t('Documento fuente');
      const heading = preserveLocaleContent(el('h4', '', title)); heading.dataset.documentSourceHeading = ''; heading.dataset.documentSourceId = state.sourceId; heading.tabIndex = -1; source.append(heading);
      if (state.sourceLoading) { const message = el('p', '', t('Leyendo documento fuente…')); message.setAttribute('role', 'status'); source.append(message); }
      if (state.sourceError) { const message = el('p', '', state.sourceError); message.setAttribute('role', 'alert'); source.append(message); }
      if (state.source && hasCapability('documents.read')) source.append(renderDocument(state.source,'source'));
      const retry = el('button', 'btn sm', t('Actualizar documento fuente')); retry.type = 'button'; retry.disabled = state.sourceLoading || state.busy || state.capabilityLoading; retry.addEventListener('click', () => { if (!disposed && container?.contains(retry)) void openSource(state.sourceId); }); source.append(retry);
      root.append(source);
    }
    root.append(el('p', 'staff-claim-doc-note', 'En este entorno, el archivo se envía solo al API OCS de esta misma instancia. Usa documentos sintéticos; cada carga queda interna y en cuarentena hasta que el worker local la analice. No se envía a proveedores externos ni se publica automáticamente. Compartir requiere documento limpio, permiso específico y confirmación humana.'));
    if (state.message) { const message = el('p', 'staff-claim-doc-message', state.message); message.setAttribute('role', 'status'); root.append(message); }
    if (state.error) { const error = el('p', 'staff-claim-doc-error', state.error); error.setAttribute('role', 'alert'); root.append(error); }
    if (!hasCapability('documents.read')) { root.append(el('p', 'staff-claim-doc-note', 'El acceso documental no está disponible. Verifica los permisos para volver a cargar este panel.')); if (state.capabilityLoading) { const checking = el('p', 'staff-claim-doc-note', 'Verificando permisos…'); checking.setAttribute('role', 'status'); root.append(checking); } const retry = el('button', 'btn sm', 'Volver a verificar permisos'); retry.type = 'button';retry.dataset.documentVersionFocus='reverify'; retry.disabled = state.capabilityLoading || state.busy; retry.addEventListener('click', () => void refreshPermissions()); root.append(retry); container.append(root); restoreSourceFocus(); restoreArtifactFocus(); restoreCreationFocus(); restoreVersionFocus(); restoreIntakeFocus(); return; }

    if(artifacts)root.append(renderStaffClaimTemplateArtifacts({doc:document,model:artifacts.view(),lang:isEnglish()?'en':'es',eligible:['claims.read','documents.read','documents.write','documents.templates.manage'].every(hasCapability),current:()=>!disposed&&artifacts.current(),onAction:artifactAction,onOpen:id=>openSource(id)}));
    if(creation)root.append(renderStaffDocumentCreation({doc:document,model:creation.view(),lang:isEnglish()?'en':'es',canWrite:hasCapability('documents.write'),current:()=>!disposed&&creation.current(),onAction:creationAction}));
    if(intake&&(intake.view().locked||intake.view().message||intake.view().result))root.append(renderStaffDocumentVersion({doc:document,model:intake.view(),lang:isEnglish()?'en':'es',canWrite:hasCapability('documents.write'),current:()=>!disposed&&intake.current(),onAction:intakeAction}));
    if(family?.current()){const region=renderFamilyReview({doc:document,model:family.view(),lang:isEnglish()?'en':'es',membershipId:artifactContext.getContext().selectedAgency.membershipId.toLowerCase(),current:()=>family.current(),onAction:(action,value)=>family.action(action,value)});if(region)root.append(region);}
    if(consent?.current()){const region=renderFamilyConsent({doc:document,model:consent.view(),lang:isEnglish()?'en':'es',membershipId:artifactContext.getContext().selectedAgency.membershipId.toLowerCase(),current:()=>consent.current(),onAction:(action,value)=>consent.action(action,value)});if(region)root.append(region);}
    if (hasCapability('documents.write')&&!familyBusy()&&!metadataBusy()&&!intakeBusy()) root.append(renderUploadForm());
    if (hasCapability('documents.publish') && !hasCapability('clients.read')) root.append(el('p', 'staff-claim-doc-note', 'Publicar un archivo requiere también clients.read para elegir un titular vinculado. El servidor sigue aplicando la autorización.'));
    filterForm=renderStaffClaimDocumentFilters({draft:state.filterDraft,loading:state.loading,classifications:CLASSIFICATIONS,current:form=>!disposed&&filterForm===form&&container?.contains(form)&&hasCapability('documents.read'),onDraft:draft=>{state.filterDraft=draft},onApply:filters=>{state.filterDraft={...filters};state.query=filters.query;state.status=filters.status;state.classification=filters.classification;state.page=null;void load(null,{force:true})}});root.append(filterForm);

    const list = el('div', 'staff-claim-doc-list'); list.setAttribute('aria-live', 'polite'); list.setAttribute('aria-busy', String(state.loading));
    if (state.loading && !state.page) list.append(el('p', 'staff-claim-doc-message', 'Cargando documentos autorizados…'));
    else if (!state.page?.items.length) list.append(el('p', 'staff-claim-doc-message', 'No hay documentos para estos filtros.'));
    else for (const item of state.page.items) if (item.id !== state.source?.id) list.append(renderDocument(item));
    root.append(list);
    if (hasExtractionAction() && canReadExtraction()) root.append(renderExtractionSection());
    else if (hasExtractionAction()) root.append(el('p', 'staff-claim-doc-note', 'Para revisar propuestas de extracción, este rol también necesita claims.read y documents.read.'));
    if (state.page?.nextCursor) { const pager = el('div', 'staff-claim-doc-pager'); const more = el('button', 'btn', state.loading ? 'Cargando…' : 'Cargar más'); more.type = 'button'; more.disabled = state.loading; more.addEventListener('click', () => void load(state.page.nextCursor)); pager.append(more); root.append(pager); }
    const refresh = el('button', 'btn', state.loading || state.capabilityLoading ? 'Actualizando…' : 'Actualizar estado del escaneo'); refresh.type = 'button'; refresh.disabled = state.loading || state.busy || Boolean(state.pending) || state.capabilityLoading; refresh.addEventListener('click', () => void refreshPermissions()); root.append(refresh);
    localizeRenderedTree(root);
    if(intakeBusy())for(const tag of ['button','input','select','textarea'])for(const n of root.querySelectorAll(tag))if(!n.closest('[data-document-intake]'))n.disabled=true;
    if(metadataBusy())for(const tag of ['button','input','select','textarea'])for(const n of root.querySelectorAll(tag))if(!n.closest('[data-document-creation]'))n.disabled=true;
    if(artifactBusy())for(const tag of ['button','input','select','textarea'])for(const n of root.querySelectorAll(tag))if(!n.closest('[data-claim-template-artifact]'))n.disabled=true;
    if(reviewBusy())for(const tag of ['button','input','select','textarea'])for(const n of root.querySelectorAll(tag))if(!n.closest('[data-document-family-review]'))n.disabled=true;
    if(consentBusy())for(const tag of ['button','input','select','textarea'])for(const n of root.querySelectorAll(tag))if(!n.closest('[data-document-family-consent]'))n.disabled=true;
    container.append(root);restoreConsentFocus();restoreFamilyFocus(); restoreSourceFocus(); restoreArtifactFocus(); restoreCreationFocus(); restoreVersionFocus(); restoreIntakeFocus();
    const creationLocked=Boolean(familyBusy()||metadataBusy()||intakeBusy()||state.busy||state.pending);if(creationLocked!==lastCreationLock){lastCreationLock=creationLocked;artifactContext?.onStateChanged?.();}
  }

  function renderUploadForm() {
    const form = el('form', 'staff-claim-doc-form'); form.setAttribute('aria-label', 'Subir documento sintético al claim');
    const fileLabel = el('label', 'staff-claim-doc-file', 'Archivo PDF, JPEG o PNG · máximo 10 MiB'); const file = el('input'); file.type = 'file'; file.dataset.documentCreationFocus='file'; file.accept = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png'; file.required = !state.pending && !state.selectedFile;
    file.addEventListener('change', () => { state.selectedFile = file.files?.[0] || null; }); fileLabel.append(file); form.append(fileLabel);
    const typeLabel = el('label', '', 'Tipo de documento'); const type = el('select'); for (const [value, label] of TYPES) { const option = el('option', '', label); option.value = value; option.selected = value === state.formDocumentType; type.append(option); } if(state.pending&&!TYPES.some(([v])=>v===state.formDocumentType)){const option=el('option','',state.formDocumentType);option.value=state.formDocumentType;option.selected=true;type.append(option);}type.addEventListener('change', () => { state.formDocumentType = type.value; }); type.dataset.documentCreationFocus='type';type.disabled=Boolean(state.pending);typeLabel.append(type); form.append(typeLabel);
    const classLabel = el('label', '', 'Clasificación inicial'); const classification = el('select'); for (const [value, label] of CLASSIFICATIONS) { const option = el('option', '', label); option.value = value; option.selected = value === state.formClassification; classification.append(option); } classification.addEventListener('change', () => { state.formClassification = classification.value; }); classification.dataset.documentCreationFocus='classification';classification.disabled=Boolean(state.pending);classLabel.append(classification); form.append(classLabel);
    const submit = el('button', 'btn primary', state.busy ? 'Guardando en cuarentena…' : state.pending ? 'Subir contenido al registro confirmado' : 'Revisar carga de documento'); submit.type = 'submit'; submit.dataset.documentCreationFocus='start'; submit.disabled = state.busy || state.loading; form.append(submit);
    if(state.pending){const check=el('button','btn','Consultar estado del registro confirmado');check.type='button';check.dataset.documentCreationFocus='content-state';check.disabled=state.busy;check.addEventListener('click',()=>{if(!disposed&&!state.busy&&container?.contains(check))void checkPendingContent();});form.append(check);}
    if (state.pending) { const cancel = el('button', 'btn', 'Dejar carga para después'); cancel.type = 'button'; cancel.dataset.documentCreationFocus='defer'; cancel.disabled = state.busy; cancel.addEventListener('click', () => { if(disposed||state.busy||!container?.contains(cancel))return;if (!globalThis.confirm?.(t('Dejar para después no cancela peticiones de bytes que ya se hayan enviado. El registro y su contenido pueden cambiar; revisa la lista antes de iniciar otra carga. ¿Dejarlo para después?'))) return; state.pending = null; state.selectedFile = null; state.message = 'Se dejó la carga para después. Los metadatos del servidor no se eliminan.'; state.error = ''; render(); }); form.append(cancel); }
    form.addEventListener('submit', event => { event.preventDefault(); if (disposed||state.busy||!container?.contains(form)) return; void upload(file.files?.[0] || state.pending?.file || state.selectedFile, type.value, classification.value); });
    return form;
  }

  async function loadDocumentHistory(item, cursor = null) {
    if (!hasCapability('activity.read') || state.historyLoading) return;
    const generation = ++state.historyGeneration;
    const prior = cursor ? state.history[item.id] : null;
    state.historyLoading = item.id; state.historyErrors[item.id] = ''; render();
    try {
      const page = await client.readActivity(claimId, cursor, { documentId: item.id });
      if (generation !== state.historyGeneration) return;
      if (!page.items.every(event => event.objectType === 'document' && event.objectId === item.id)) throw new Error('El historial recibido no corresponde a este documento.');
      state.history[item.id] = cursor && prior ? { claimId, items: [...prior.items, ...page.items], nextCursor: page.nextCursor } : page;
    } catch (error) {
      if (generation !== state.historyGeneration) return;
      if (error.status === 403) redactDeniedActivityRead(error.message || 'El permiso para consultar el historial ya no está disponible; se conserva la lectura documental autorizada.');
      else { state.historyErrors[item.id] = error.message || 'No se pudo cargar el historial.'; if (error.status === 404) delete state.history[item.id]; }
      if (error.status === 401) handleUnauthorized(error);
    } finally {
      if (generation === state.historyGeneration) { state.historyLoading = ''; render(); }
    }
  }

  function renderDocumentHistory(item) {
    if (!hasCapability('activity.read')) return null;
    const details = el('details', 'staff-claim-doc-history');
    details.open = Boolean(state.history[item.id] || state.historyErrors[item.id] || state.historyLoading === item.id);
    const summary = el('summary', '', 'Historial de eventos del documento'); details.append(summary);
      const note = el('p', 'staff-claim-doc-note', 'Auditoría minimizada: muestra el marcador de versión registrado, sin payloads ni versiones previas de los bytes.'); details.append(note);
    const history = state.history[item.id];
    if (state.historyLoading === item.id) { const loading = el('p', 'staff-claim-doc-message', 'Cargando eventos autorizados…'); loading.setAttribute('role', 'status'); details.append(loading); }
    else if (state.historyErrors[item.id]) { const error = el('p', 'staff-claim-doc-error', state.historyErrors[item.id]); error.setAttribute('role', 'alert'); details.append(error); const retry = el('button', 'btn sm', 'Reintentar historial'); retry.type = 'button'; retry.addEventListener('click', () => void loadDocumentHistory(item)); details.append(retry); }
    else if (!history) { const loadButton = el('button', 'btn sm', 'Cargar historial'); loadButton.type = 'button'; loadButton.addEventListener('click', () => void loadDocumentHistory(item)); details.append(loadButton); }
    else if (!history.items.length) details.append(el('p', 'staff-claim-doc-note', 'No hay eventos visibles para este documento.'));
    else {
      const list = el('ol', 'staff-claim-doc-history-list');
      for (const event of history.items) { const row = document.createElement('li'); row.textContent = `${event.eventType.replaceAll('.', ' · ')} · ${event.result}${Number.isSafeInteger(event.documentVersion)?` · v${event.documentVersion}`:''} · ${new Date(event.occurredAt).toLocaleString()}`; list.append(row); }
      details.append(list);
      if (history.nextCursor) { const more = el('button', 'btn sm', 'Cargar eventos anteriores'); more.type = 'button'; more.addEventListener('click', () => void loadDocumentHistory(item, history.nextCursor)); details.append(more); }
    }
    return details;
  }

  function renderDocument(item,slot='list') {
    const card = el('article', 'staff-claim-doc-item');
    const identity = el('div', 'staff-claim-doc-meta'); identity.append(preserveLocaleContent(el('h5', '', item.fileName))); identity.append(el('p', '', `${documentTypeLabel(item.documentType)} · ${item.mediaType} · ${t(formatBytes(item.byteSize))}`));
    const status = el('div', 'staff-claim-doc-meta'); status.append(el('span', 'staff-claim-doc-status', `${documentStatusLabel(item.status)} · ${t('Escaneo')} ${documentScanStatusLabel(item.scanStatus)}`)); status.append(el('p', '', `${documentClassificationLabel(item.classification)} · ${t(item.visibility === 'customer' ? 'Visible al cliente' : 'Interno')} · v${item.version}.${item.visibilityRevision}`));
    const actions = el('div', 'staff-claim-doc-item-actions');
    if(hasCapability('documents.write')&&item.status==='metadata_only'&&item.scanStatus==='not_uploaded'&&item.visibility==='internal'&&!['policy_source','generated_template'].includes(item.documentType)){
      const resume=el('button','btn sm',t('Cargar contenido en este registro'));resume.type='button';resume.disabled=Boolean(state.pending)||state.busy||intakeBusy()||metadataBusy()||artifactBusy();resume.dataset.documentResume=item.id;resume.dataset.documentCreationFocus='resume:'+item.id;resume.addEventListener('click',()=>{if(!disposed&&container?.contains(resume))void resumeContent(item.id);});actions.append(resume);
    }
    if(intake&&hasCapability('documents.write')&&eligibleStaffDocumentVersion(item)){const next=el('button','btn sm',isEnglish()?'Receive new version':'Recibir nueva versión');next.type='button';next.dataset.documentIntakeFocus='select:'+item.id;next.dataset.documentIntakeSelect=item.id;next.disabled=state.busy||state.loading||intakeBusy()||metadataBusy()||artifactBusy();next.addEventListener('click',()=>{if(!disposed&&container?.contains(next)&&!next.disabled)void intake.select(item.id);});actions.append(next);}
    const editableMetadata = item.scanStatus === 'not_uploaded' && ['metadata_only', 'archived'].includes(item.status);
    const archivableCleanFile = item.scanStatus === 'clean' && ['available_internal', 'archived'].includes(item.status) && item.byteSize > 0;
    if (hasCapability('documents.write') && item.visibility === 'internal' && (editableMetadata || archivableCleanFile)) {
      if (state.editing?.id === item.id) actions.append(renderEditForm(item));
      else {
        if (editableMetadata) { const edit = el('button', 'btn sm', 'Editar metadatos'); edit.type = 'button'; edit.disabled = state.busy; edit.addEventListener('click', () => { state.editing = item; render(); }); actions.append(edit); }
        const archive = el('button', 'btn sm', item.status === 'archived' ? 'Restaurar' : 'Archivar'); archive.type = 'button'; archive.disabled = state.busy; archive.addEventListener('click', () => void archiveMetadata(item)); actions.append(archive);
      }
    }

    if (canProposeExtraction() && item.status === 'available_internal' && item.scanStatus === 'clean'
      && item.visibility === 'internal' && item.classification === 'internal' && EXTRACTION_FIELDS[item.documentType]) {
      const existing = state.extractionDrafts.find(draft => draft.documentId === item.id && ['draft', 'pending_review'].includes(draft.status));
      const start = el('button', 'btn sm', state.extractionDocument === item.id ? 'Cerrar propuesta' : existing ? 'Abrir propuesta' : 'Preparar propuesta manual'); start.type = 'button'; start.disabled = state.busy;
      start.addEventListener('click', () => { state.extractionDocument = state.extractionDocument === item.id ? '' : item.id; state.extractionEditor = null; render(); }); actions.append(start);
      if (state.extractionDocument === item.id) actions.append(renderExtractionForm(item, existing));
    }
    if (hasCapability('documents.read') && item.status === 'available_internal' && item.scanStatus === 'clean' && item.visibility === 'internal'
      && ['application/pdf', 'image/jpeg', 'image/png'].includes(item.mediaType)) {
      const download = el('button', 'btn sm', 'Descargar archivo'); download.type = 'button'; download.disabled = state.busy; download.addEventListener('click', () => void downloadDocument(item)); actions.append(download);
    }
    if (hasCapability('documents.publish') && hasCapability('clients.read') && item.documentType !== 'generated_template') {
      if (item.visibility === 'customer' && item.policyholderId) {
        const revoke = el('button', 'btn sm', 'Quitar acceso del portal'); revoke.type = 'button'; revoke.disabled = state.busy;
        revoke.addEventListener('click', () => void changePublication(item, 'internal', item.policyholderId)); actions.append(revoke);
      } else if (item.classification === 'customer_shareable' && item.status === 'available_internal' && item.scanStatus === 'clean') {
        if (state.publicationDocument === item.id) actions.append(renderPublicationForm(item));
        else { const publish = el('button', 'btn sm', 'Configurar acceso del portal'); publish.type = 'button'; publish.disabled = state.busy || state.policyholderLoading || state.policyholdersLoaded && !state.policyholders.length && !state.policyholderCursor; publish.addEventListener('click', () => { state.publicationDocument = item.id; if (!state.policyholdersLoaded && !state.policyholderLoading) void loadPolicyholders(); render(); }); actions.append(publish); }
      }
    }
    if(family?.current()){const b=el('button','btn sm',familyReviewCopy[isEnglish()?'en':'es'].open);b.type='button';b.dataset.familyReviewOpen=item.id;b.dataset.familyReviewFocus='open:'+item.id;b.setAttribute('data-ocs-locale-preserve','');b.setAttribute('aria-label',b.textContent+' · '+item.fileName);b.setAttribute('aria-expanded',String(family.view().selected?.id===item.id));if(family.view().selected?.id===item.id)b.setAttribute('aria-controls','ocs-family-review');b.disabled=familyBusy()||state.busy||state.loading||metadataBusy()||intakeBusy()||artifactBusy();b.addEventListener('click',()=>{if(family.current()&&container?.contains(b)&&!b.disabled)void family.open(item.id);});actions.append(b);}
    if(consent?.current()){const b=el('button','btn sm',familyConsentCopy[isEnglish()?'en':'es'].open);b.type='button';b.dataset.familyConsentOpen=item.id;b.dataset.familyConsentFocus='open:'+item.id;b.setAttribute('data-ocs-locale-preserve','');b.setAttribute('aria-label',b.textContent+' · '+item.fileName);b.setAttribute('aria-expanded',String(consent.view().selected?.id===item.id));if(consent.view().selected?.id===item.id)b.setAttribute('aria-controls','ocs-family-consent');b.disabled=familyBusy()||state.busy||state.loading||metadataBusy()||intakeBusy()||artifactBusy();b.addEventListener('click',()=>{if(consent.current()&&container?.contains(b)&&!b.disabled)void consent.open(item.id);});actions.append(b);}
    const versionView=hasCapability('documents.read')?versions?.render(document,item.id,slot,item.fileName):null;if(versionView)actions.append(versionView.button);
    if (!actions.childElementCount) actions.append(el('span', 'staff-claim-doc-note', 'Sin acciones disponibles para este estado y rol.'));
    card.append(identity, status, actions);if(versionView?.region)card.append(versionView.region);
    const history = renderDocumentHistory(item); if (history) card.append(history);
    return card;
  }

  function renderExtractionSection() {
    const section = el('section', 'staff-claim-extraction-list'); section.setAttribute('aria-label', 'Propuestas de extracción documental');
    section.append(el('h4', '', 'Revisión de campos del documento'));
    section.append(el('p', 'staff-claim-doc-note', 'Propuesta manual asistida: esta demo no usa IA ni envía archivos a servicios externos. Requiere documento interno y escaneo limpio. La aprobación solo registra campos aceptados; no modifica el claim.'));
    if (state.extractionLoading) { section.append(el('p', 'staff-claim-doc-message', 'Cargando propuestas…')); return section; }
    const drafts = state.extractionDrafts;
    if (!drafts.length) section.append(el('p', 'staff-claim-doc-message', 'Todavía no hay propuestas para este claim.'));
    for (const draft of drafts) {
      const card = el('article', 'staff-claim-extraction-item'); const documentItem = state.page?.items.find(item => item.id === draft.documentId);
      const heading = el('div'); heading.append(documentItem?.fileName ? preserveLocaleContent(el('h5', '', documentItem.fileName)) : el('h5', '', `Documento ${draft.documentId.slice(0, 8)}`)); heading.append(el('p', '', `${documentTypeLabel(draft.documentType)} · ${extractionStatusLabel(draft.status)} · v${draft.version}`));
      const summary = el('div'); summary.append(el('p', '', `${Object.values(draft.candidates).reduce((n, group) => n + Object.keys(group).length, 0)} campos propuestos · ${draft.acceptedFields.length} aceptados`));
      const actions = el('div', 'staff-claim-extraction-actions');
      if (draft.status === 'draft' && canProposeExtraction()) {
        const edit = el('button', 'btn sm', 'Editar propuesta'); edit.type = 'button'; edit.addEventListener('click', () => { state.extractionDocument = draft.documentId; state.extractionEditor = draft; render(); }); actions.append(edit);
        const submit = el('button', 'btn sm primary', 'Enviar a revisión'); submit.type = 'button'; submit.disabled = state.busy; submit.addEventListener('click', () => void submitExtraction(draft)); actions.append(submit);
      }
      if (draft.status === 'pending_review' && canReviewExtraction()) {
        const review = el('button', 'btn sm primary', 'Revisar propuesta'); review.type = 'button'; review.addEventListener('click', () => { state.extractionReview = state.extractionReview === draft.id ? '' : draft.id; render(); }); actions.append(review);
        if (state.extractionReview === draft.id) actions.append(renderReviewForm(draft));
      }
      if (draft.status === 'approved' && !draft.appliedAt && canApplyExtraction() && draft.acceptedFields.some(field => ['claim.lossType', 'claim.lossDate'].includes(field))) {
        const apply = el('button', 'btn sm primary', 'Aplicar campos aprobados al claim'); apply.type = 'button'; apply.disabled = state.busy; apply.addEventListener('click', () => { state.extractionApply = state.extractionApply === draft.id ? '' : draft.id; render(); }); actions.append(apply);
        if (state.extractionApply === draft.id) actions.append(renderApplyForm(draft));
      }
      if (draft.appliedAt) summary.append(el('p', 'staff-claim-doc-note', `Aplicado localmente: ${draft.appliedFields.join(', ')}`));
      card.append(heading, summary, actions); section.append(card);
    }
    return section;
  }

  function renderExtractionForm(item, draft = null) {
    const form = el('form', 'staff-claim-extraction-form'); form.setAttribute('aria-label', `${draft ? 'Editar' : 'Crear'} propuesta manual para ${item.fileName}`);
    const candidates = draft?.candidates || {};
    for (const [group, fields] of Object.entries(EXTRACTION_FIELDS[item.documentType] || {})) {
      for (const [name, labelText] of Object.entries(fields)) {
        const label = el('label', '', `${labelText} · página ${candidates[group]?.[name]?.sourcePage || 1}`);
        let input;
        if (name === 'lossType' || name === 'loanStatus' || name === 'escrowStatus' || name === 'region') {
          input = el('select'); input.required = name !== 'region';
          const values = name === 'lossType' ? [['', 'Selecciona'], ...['water','mold','wind','hurricane','fire','other'].map(value => [value,value])] : name === 'loanStatus' ? [['', 'Selecciona'], ...['active','paid_off','unknown'].map(value => [value,value])] : name === 'escrowStatus' ? [['', 'Selecciona'], ...['escrowed','not_escrowed','unknown'].map(value => [value,value])] : [['', 'Selecciona'], ...'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC'.split(' ').map(value => [value,value])];
          for (const [value, text] of values) { const option = el('option', '', text); option.value = value; option.selected = (candidates[group]?.[name]?.value || '') === value; input.append(option); }
        } else { input = el('input'); input.type = ['lossDate','effectiveDate','expirationDate'].includes(name) ? 'date' : 'text'; input.maxLength = name === 'damageDescription' ? 500 : 200; input.value = candidates[group]?.[name]?.value || ''; input.required = false; }
        input.dataset.group = group; input.dataset.field = name; input.setAttribute('aria-label', labelText); label.append(input); form.append(label);
      }
    }
    const pageLabel = el('label', '', 'Página fuente de todos los campos'); const page = el('input'); page.type = 'number'; page.min = '1'; page.max = '10000'; page.value = '1'; page.required = true; page.dataset.sourcePage = 'true'; pageLabel.append(page); form.append(pageLabel);
    const save = el('button', 'btn primary', state.busy ? 'Guardando…' : draft ? 'Guardar cambios' : 'Crear propuesta manual'); save.type = 'submit'; save.disabled = state.busy; form.append(save);
    const cancel = el('button', 'btn', 'Cancelar'); cancel.type = 'button'; cancel.addEventListener('click', () => { state.extractionDocument = ''; state.extractionEditor = null; render(); }); form.append(cancel);
    form.addEventListener('submit', event => { event.preventDefault(); if (state.busy || !form.reportValidity()) return; const result = {};
      for (const input of form.querySelectorAll('[data-group]')) { if (!input.value.trim()) continue; const group = input.dataset.group; result[group] ||= {}; result[group][input.dataset.field] = { value: input.value.trim(), confidence: 0.8, sourcePage: Number(page.value) }; }
      if (!Object.keys(result).length) { state.error = 'Añade al menos un campo leído del documento.'; render(); return; }
      void saveExtraction(item, draft, result);
    });
    return form;
  }

  function renderReviewForm(draft) {
    const form = el('form', 'staff-claim-extraction-form staff-claim-extraction-review'); form.setAttribute('aria-label', 'Revisión independiente de campos propuestos');
    form.append(el('p', 'staff-claim-doc-note', 'Confirma los campos según el documento antes de aprobar. El creador de la propuesta no puede aprobarla.'));
    for (const [group, fields] of Object.entries(draft.candidates)) for (const [name, candidate] of Object.entries(fields)) {
      const label = el('label', 'staff-claim-extraction-candidate'); const checkbox = el('input'); checkbox.type = 'checkbox'; checkbox.value = `${group}.${name}`; checkbox.checked = true;
      const fieldLabel = EXTRACTION_FIELDS[draft.documentType]?.[group]?.[name] || `${group}.${name}`;
      label.append(checkbox, document.createTextNode(` ${t(fieldLabel)}: `));
      label.append(preserveLocaleContent(el('span', '', candidate.value)), document.createTextNode(` · ${Math.round(candidate.confidence * 100)}% · ${t('Página')} ${candidate.sourcePage}`)); form.append(label);
    }
    const noteLabel = el('label', '', 'Nota de revisión'); const note = el('textarea'); note.maxLength = 500; note.rows = 2; noteLabel.append(note); form.append(noteLabel);
    const approve = el('button', 'btn primary', 'Aprobar campos seleccionados'); approve.type = 'submit'; approve.disabled = state.busy; form.append(approve);
    const reject = el('button', 'btn', 'Rechazar propuesta'); reject.type = 'button'; reject.disabled = state.busy; reject.addEventListener('click', () => void reviewExtraction(draft, 'reject', [], note.value)); form.append(reject);
    form.addEventListener('submit', event => { event.preventDefault(); if (!form.reportValidity()) return; const accepted = [...form.querySelectorAll('input[type="checkbox"]:checked')].map(input => input.value); void reviewExtraction(draft, 'approve', accepted, note.value); });
    return form;
  }

  function renderApplyForm(draft) {
    const available = draft.acceptedFields.filter(field => ['claim.lossType', 'claim.lossDate'].includes(field) && !draft.appliedFields.includes(field));
    const form = el('form', 'staff-claim-extraction-form staff-claim-extraction-review'); form.setAttribute('aria-label', 'Aplicar campos aprobados al claim');
    form.append(el('p', 'staff-claim-doc-note', 'Solo se actualizarán el tipo y la fecha de pérdida seleccionados. La fuente debe seguir limpia y el claim abierto; se comprobará su versión actual antes de guardar.'));
    for (const field of available) {
      const group = field.split('.')[0]; const name = field.split('.')[1];
      const candidate = draft.candidates[group]?.[name]; if (!candidate) continue;
      const label = el('label', 'staff-claim-extraction-candidate'); const checkbox = el('input'); checkbox.type = 'checkbox'; checkbox.value = field; checkbox.checked = true;
      label.append(checkbox, document.createTextNode(` ${t(EXTRACTION_FIELDS[draft.documentType]?.[group]?.[name] || field)}: `), preserveLocaleContent(el('span', '', candidate.value))); form.append(label);
    }
    const confirmLabel = el('label', 'staff-claim-extraction-candidate'); const confirmation = el('input'); confirmation.type = 'checkbox'; confirmation.required = true; confirmLabel.append(confirmation, document.createTextNode(' Confirmo que revisé estos valores y quiero actualizarlos en este claim.')); form.append(confirmLabel);
    const submit = el('button', 'btn primary', state.busy ? 'Aplicando…' : 'Confirmar aplicación'); submit.type = 'submit'; submit.disabled = state.busy || !available.length; form.append(submit);
    const cancel = el('button', 'btn', 'Cancelar'); cancel.type = 'button'; cancel.disabled = state.busy; cancel.addEventListener('click', () => { state.extractionApply = ''; render(); }); form.append(cancel);
    form.addEventListener('submit', event => { event.preventDefault(); if (state.busy || !form.reportValidity()) return; const fields = [...form.querySelectorAll('input[type="checkbox"][value]:checked')].map(input => input.value); if (!fields.length) { state.error = 'Selecciona al menos un campo aprobado.'; render(); return; } void applyExtraction(draft, fields); });
    return form;
  }

  function renderEditForm(item) {
    const form = el('form', 'staff-claim-doc-edit'); form.setAttribute('aria-label', `Editar metadatos de ${item.fileName}`);
    const fileNameLabel = el('label', '', 'Nombre del archivo'); const fileName = el('input'); fileName.name = 'fileName'; fileName.maxLength = 255; fileName.required = true; fileName.value = item.fileName; fileNameLabel.append(fileName); form.append(fileNameLabel);
    const typeLabel = el('label', '', 'Tipo de documento'); const type = el('select'); for (const [value, label] of TYPES) { const option = el('option', '', label); option.value = value; option.selected = item.documentType === value; type.append(option); } if (!TYPES.some(([value]) => value === item.documentType)) { const option = el('option', '', item.documentType); option.value = item.documentType; option.selected = true; type.append(option); } typeLabel.append(type); form.append(typeLabel);
    const classLabel = el('label', '', 'Clasificación'); const classification = el('select'); for (const [value, label] of CLASSIFICATIONS) { const option = el('option', '', label); option.value = value; option.selected = value === item.classification; classification.append(option); } classLabel.append(classification); form.append(classLabel);
    const save = el('button', 'btn sm primary', state.busy ? 'Guardando…' : 'Guardar'); save.type = 'submit'; save.disabled = state.busy; form.append(save);
    const cancel = el('button', 'btn sm', 'Cancelar'); cancel.type = 'button'; cancel.disabled = state.busy; cancel.addEventListener('click', () => { state.editing = null; render(); }); form.append(cancel);
    form.addEventListener('submit', event => { event.preventDefault(); if (!form.reportValidity()) return; void updateMetadata(item, { fileName: fileName.value.trim(), documentType: type.value, classification: classification.value }); });
    return form;
  }

  function renderPublicationForm(item) {
    const form = el('form', 'staff-claim-doc-edit'); form.setAttribute('aria-label', `Configurar publicación para ${item.fileName}`);
    const label = el('label', '', 'Titular vinculado al claim'); const select = el('select'); select.name = 'policyholderId'; select.required = true; select.setAttribute('aria-label', 'Elegir titular para el portal');
    const placeholder = el('option', '', state.policyholderLoading ? 'Cargando titulares…' : state.policyholdersLoaded && !state.policyholders.length && !state.policyholderCursor ? 'No hay titulares activos vinculados' : 'Selecciona un titular'); placeholder.value = ''; select.append(placeholder); select.disabled = state.policyholderLoading || state.policyholdersLoaded && !state.policyholders.length && !state.policyholderCursor;
    for (const person of state.policyholders) { const option = preserveLocaleContent(el('option', '', person.displayName)); option.value = person.id; select.append(option); }
    label.append(select); form.append(label);
    if (state.policyholderCursor) { const more = el('button', 'btn sm', state.policyholderLoading ? 'Cargando titulares…' : 'Cargar más titulares'); more.type = 'button'; more.disabled = state.policyholderLoading || state.busy; more.addEventListener('click', () => void loadPolicyholders(state.policyholderCursor)); form.append(more); }
    const confirmLabel = el('label', '', 'Confirmación requerida'); const check = el('input'); check.type = 'checkbox'; check.required = true; confirmLabel.append(check, document.createTextNode(' Confirmo que este archivo se mostrará en el portal del titular seleccionado.')); form.append(confirmLabel);
    const submit = el('button', 'btn sm primary', state.busy ? 'Actualizando…' : 'Compartir con titular'); submit.type = 'submit'; submit.disabled = state.busy || state.policyholderLoading; form.append(submit);
    const cancel = el('button', 'btn sm', 'Cancelar'); cancel.type = 'button'; cancel.disabled = state.busy; cancel.addEventListener('click', () => { state.publicationDocument = ''; render(); }); form.append(cancel);
    form.addEventListener('submit', event => { event.preventDefault(); if (!form.reportValidity()) return; void changePublication(item, 'customer', select.value); });
    return form;
  }

  async function load(cursor = null, { force = false, artifactCommit = false, intakeCommit = false } = {}) {
    if(intakeBusy()&&!intakeCommit||artifactBusy()&&!artifactCommit)return;
    if(!intakeCommit)intake?.reset();
    if (!hasCapability('documents.read') || state.loading && !force) return;
    versions?.reset();
    const generation = ++state.generation; const prior = cursor ? state.page : null; state.loading = true; state.error = ''; render();
    try {
      const page = await client.readClaimDocuments(claimId, cursor, { q: state.query, status: state.status, classification: state.classification, limit: 25 });
      if (generation !== state.generation) return;
      state.page = cursor ? { items: [...prior.items, ...page.items], nextCursor: page.nextCursor } : page;
      if (state.sourceId && !state.sourceLoading) await readSource(state.sourceId);
    } catch (error) { if (generation === state.generation) { if (error.status === 403) redactDocumentReadState(error.message || 'El permiso documental cambió; se ocultaron los datos del expediente.'); else { state.error = error.message || 'No se pudieron cargar documentos del claim.'; if (!cursor) state.page = null; } if (error.status === 401) handleUnauthorized(error); } }
    finally { if (generation === state.generation) { state.loading = false; render(); } }
  }

  async function loadExtractionDrafts() {
    if (!canReadExtraction() || !hasExtractionAction() || state.extractionLoading) return;
    const generation = ++extractionGeneration;
    state.extractionLoading = true; state.error = ''; render();
    try { const page = await client.readClaimDocumentExtractionDrafts(claimId, { limit: 100 }); if (generation !== extractionGeneration) return; state.extractionDrafts = page.items; }
    catch (error) { if (generation !== extractionGeneration) return; if (error.status === 401) handleUnauthorized(error); if (error.status === 403) redactDeniedExtractionRead(error.message || 'No se pudo autorizar la lectura de propuestas; se ocultaron los borradores.'); else state.error = error.message || 'No se pudieron cargar las propuestas de extracción.'; }
    finally { if (generation === extractionGeneration) { state.extractionLoading = false; render(); } }
  }

  async function saveExtraction(item, draft, candidates) {
    if(intakeBusy()||familyBusy()||artifactBusy()||metadataBusy())return false;
    if (!canProposeExtraction()) { state.error = 'Tu rol no puede crear ni editar propuestas de extracción.'; render(); return; }
    if (state.busy) return; state.busy = true; state.error = ''; state.message = ''; render();
    try {
      if (draft) await client.updateClaimDocumentExtractionDraft(claimId, draft, candidates);
      else await client.createClaimDocumentExtractionDraft(claimId, item, candidates);
      state.extractionDocument = ''; state.extractionEditor = null; state.message = 'Propuesta manual guardada localmente en el expediente para revisión humana.';
      await loadExtractionDrafts();
    } catch (error) { state.error = error.message || 'No se pudo guardar la propuesta manual.'; if (error.status === 401) handleUnauthorized(error); }
    finally { state.busy = false; render(); }
  }

  async function submitExtraction(draft) {
    if(intakeBusy()||familyBusy()||artifactBusy()||metadataBusy())return false;
    if (!canProposeExtraction()) { state.error = 'Tu rol no puede enviar propuestas de extracción a revisión.'; render(); return; }
    if (state.busy) return; state.busy = true; state.error = ''; render();
    try { await client.submitClaimDocumentExtractionDraft(claimId, draft); state.message = 'Propuesta enviada a revisión independiente.'; await loadExtractionDrafts(); }
    catch (error) { state.error = error.message || 'No se pudo enviar la propuesta a revisión.'; if (error.status === 401) handleUnauthorized(error); }
    finally { state.busy = false; render(); }
  }

  async function reviewExtraction(draft, decision, acceptedFields, reviewNote) {
    if(intakeBusy()||familyBusy()||artifactBusy()||metadataBusy())return false;
    if (!canReviewExtraction()) { state.error = 'Tu rol no puede revisar propuestas de extracción.'; render(); return; }
    if (state.busy) return;
    if (!globalThis.confirm?.(t(decision === 'approve' ? 'Registrar los campos seleccionados como aprobados? La aprobación no actualiza el claim.' : 'Rechazar esta propuesta?'))) return;
    state.busy = true; state.error = ''; render();
    try { await client.reviewClaimDocumentExtractionDraft(claimId, draft, { decision, acceptedFields, reviewNote }); state.extractionReview = ''; state.message = decision === 'approve' ? 'Campos aprobados; requieren una acción separada para actualizar el claim.' : 'Propuesta rechazada.'; await loadExtractionDrafts(); }
    catch (error) { if (error.status === 403) await handleDeniedExtractionReview(error.message); else { state.error = error.message || 'No se pudo registrar la revisión.'; if (error.status === 401) handleUnauthorized(error); } }
    finally { state.busy = false; render(); }
  }

  async function applyExtraction(draft, appliedFields) {
    if(intakeBusy()||familyBusy()||artifactBusy()||metadataBusy())return false;
    if (!canApplyExtraction()) { state.error = 'Tu rol no puede aplicar campos aprobados al claim.'; render(); return; }
    if (state.busy) return;
    if (!globalThis.confirm?.(t('Aplicar los campos seleccionados al claim abierto? Esta acción actualizará el expediente y quedará auditada.'))) return;
    state.busy = true; state.error = ''; state.message = ''; render();
    try {
      const currentClaim = await client.read(claimId, clientId);
      if (!canApplyExtraction()) throw Object.assign(new Error('El permiso para aplicar campos ya no está disponible; se conserva la vista autorizada.'), { status: 403 });
      if (currentClaim.status !== 'open') throw new Error('El claim está cerrado y no puede recibir estos campos.');
      const result = await client.applyClaimDocumentExtractionDraft(claimId, draft, { claimVersion: currentClaim.version, appliedFields });
      state.extractionApply = ''; state.message = 'Los campos aprobados se aplicaron al claim y quedaron registrados en auditoría.';
      onClaimUpdated(result.claim); await loadExtractionDrafts();
    } catch (error) { if (error.status === 403) await handleDeniedExtractionReview(error.message, { claimsWrite: true }); else { state.error = error.message || 'No se pudieron aplicar los campos aprobados.'; if (error.status === 401) handleUnauthorized(error); } }
    finally { state.busy = false; render(); }
  }

  async function loadPolicyholders(cursor = null) {
    if (!hasCapability('clients.read') || !hasCapability('documents.publish') || state.policyholderLoading) return;
    const generation = ++policyholderGeneration;
    state.policyholderLoading = true; state.error = ''; render();
    try {
      const page = await client.readPolicyholders(clientId, { status: 'active', cursor, limit: 100 });
      if (generation !== policyholderGeneration || !hasCapability('clients.read') || !hasCapability('documents.publish')) return;
      const linkedPage = page.items.filter(person => linkedPolicyholderIds.has(person.id));
      state.policyholders = cursor ? [...state.policyholders, ...linkedPage] : linkedPage; state.policyholdersLoaded = true;
      state.policyholderCursor = page.nextCursor;
    } catch (error) { if (generation !== policyholderGeneration) return; if (error.status === 401) handleUnauthorized(error); if (error.status === 403) redactDeniedPolicyholderRead(error.message || 'No se pudo autorizar la lectura de titulares; se ocultaron las opciones de publicación.'); else state.error = error.message || 'No se pudieron cargar titulares activos.'; }
    finally { if (generation === policyholderGeneration) { state.policyholderLoading = false; render(); } }
  }

  async function changePublication(item, visibility, policyholderId) {
    if(intakeBusy()||familyBusy()||artifactBusy()||metadataBusy())return false;
    if (!hasCapability('documents.publish') || state.busy) return;
    const action = visibility === 'customer' ? 'Compartir este documento con el titular seleccionado y mostrarlo en su portal' : 'Quitar el acceso del portal a este documento';
    if (!globalThis.confirm?.(`${t(action)}: ${item.fileName}?`)) return;
    state.busy = true; state.error = ''; render();
    try {
      const result = await client.setClaimDocumentPublication(claimId, item, { visibility, policyholderId, confirmed: true });
      onDocumentsChanged({ claimId, clientId, documentId: item.id, operation: 'publication', result });
      if (disposed) return;
      if (!hasCapability('documents.publish')) { await load(null, { force: true }); return; }
      state.publicationDocument = ''; state.message = visibility === 'customer' ? 'El documento fue compartido con el titular seleccionado.' : 'Se quitó el acceso al documento desde el portal.';
      await load(null, { force: true });
    } catch (error) { if (error.status === 403) await handleDeniedPublication(error.message); else { state.error = error.message || 'No se pudo actualizar el acceso al portal.'; if (error.status === 401) handleUnauthorized(error); } }
    finally { state.busy = false; render(); }
  }

  async function checkPendingContent(){
    const pending=state.pending;if(disposed||state.busy||!pending||intakeBusy()||metadataBusy()||artifactBusy())return false;
    state.busy=true;state.error='';render();try{const row=await client.readClaimDocument(claimId,pending.document.id);if(disposed||state.pending!==pending)return false;state.sourceId=row.id;state.source=row;pending.document=row;
      if(row.status!=='metadata_only'||row.scanStatus!=='not_uploaded'||row.visibility!=='internal'){state.pending=null;state.selectedFile=null;state.message='El registro ya tiene contenido o cambió de estado. Se releyó sin enviar bytes.';}else state.message='El registro sigue sin contenido confirmado. Esta consulta no cancela una petición de bytes que aún pueda llegar.';await load(null,{force:true});return true;
    }catch(e){if(disposed)return false;if([401,403,404].includes(e.status)){redactDocumentReadState('No se pudo verificar el resultado documental. Se ocultaron los datos hasta volver a comprobar el acceso.');if(e.status===401)handleUnauthorized(e);}else state.error='No se pudo confirmar el estado actual. No se reenviaron bytes.';return false;}finally{state.busy=false;render();}
  }

  async function resumeContent(documentId){
    if(disposed||state.busy||state.pending||intakeBusy()||metadataBusy()||artifactBusy()||!hasCapability('documents.write'))return false;
    state.busy=true;state.error='';render();try{const row=await client.readClaimDocument(claimId,documentId);if(disposed)return false;if(row.id!==documentId||row.status!=='metadata_only'||row.scanStatus!=='not_uploaded'||row.visibility!=='internal'||['policy_source','generated_template'].includes(row.documentType))throw Error('Document state changed.');state.pending={document:row,file:null,contentKey:globalThis.crypto.randomUUID()};state.selectedFile=null;state.formDocumentType=row.documentType;state.formClassification=row.classification;state.message='Metadatos confirmados. Selecciona el archivo para cargar contenido en este mismo registro.';return true;}catch(e){state.error='No se pudo verificar el registro para cargar contenido.';if(e.status===401)handleUnauthorized(e);return false;}finally{state.busy=false;render();}
  }

  async function upload(file, documentType, classification, {metadataCommit=false}={}) {
    if(intakeBusy()||familyBusy()||artifactBusy()||metadataBusy()&&!metadataCommit||disposed||state.busy)return false;
    if(!hasCapability('documents.write')||!file){state.error='Selecciona un archivo de prueba y confirma permisos de carga.';render();return false;}
    if(!state.pending){if(!creation){state.error='No se pudo verificar el contexto de recuperación documental. Vuelve a abrir el expediente.';render();return false;}return creation.review(file,documentType,classification);}
    const uploadController=new AbortController();uploadAbortController=uploadController;state.busy=true;state.error='';state.message='';render();
    try{
      const capabilities=await client.capabilities();if(disposed||uploadController.signal.aborted)return false;if(!capabilities.includes('documents.write'))throw Object.assign(Error('Document write access changed.'),{status:403});
      const current=await client.readClaimDocument(claimId,state.pending.document.id);if(disposed||uploadController.signal.aborted)return false;
      if(current.status!=='metadata_only'||current.scanStatus!=='not_uploaded'||current.visibility!=='internal'){state.pending=null;state.selectedFile=null;state.message='El registro ya tiene contenido o cambió de estado. Se releyó sin enviar bytes.';await load(null,{force:true});return false;}
      if(current.fileName!==file.name.trim()||current.mediaType!==file.type||(current.byteSize!==null&&current.byteSize!==file.size)||current.documentType!==documentType||current.classification!==classification)throw Error('El archivo y sus metadatos deben coincidir con el registro confirmado.');
      state.pending.document=current;const result=await client.uploadClaimDocumentContent(claimId,current.id,file,state.pending.contentKey,uploadController.signal);if(disposed||uploadController.signal.aborted)return false;
      onDocumentsChanged({claimId,clientId,documentId:current.id,operation:'content-upload',document:result});state.pending=null;state.selectedFile=null;state.formDocumentType='policy_declaration';state.formClassification='internal';state.query='';state.status='';state.classification='';state.message='Archivo recibido en cuarentena privada. Un worker de escaneo habilitado por el operador decidirá si queda limpio o rechazado; todavía no puede descargarse ni compartirse.';await load(null,{force:true});return true;
    }catch(error){if(disposed||uploadController.signal.aborted)return false;if(error.status===403)await handleDeniedDocumentWrite('El permiso para modificar documentos cambió. No se iniciará otra alta.');else{state.error='No se pudo confirmar la carga. Actualiza el estado del registro antes de continuar.';if(error.status===401)handleUnauthorized(error);}return false;}
    finally{if(uploadAbortController===uploadController)uploadAbortController=null;state.busy=false;render();}
  }

  async function updateMetadata(item, fields) {
    if(intakeBusy()||familyBusy()||artifactBusy()||metadataBusy())return false;
    if (!hasCapability('documents.write') || state.busy) return;
    state.busy = true; state.error = ''; render();
    try { const document = await client.updateClaimDocument(claimId, item, fields); onDocumentsChanged({ claimId, clientId, documentId: item.id, operation: 'metadata-update', document }); state.editing = null; state.message = 'Metadatos actualizados con control de versión.'; await load(null, { force: true }); }
    catch (error) { if (error.status === 403) await handleDeniedDocumentWrite(error.message); else { state.error = error.message; if (error.status === 401) handleUnauthorized(error); } }
    finally { state.busy = false; render(); }
  }

  async function archiveMetadata(item) {
    if(intakeBusy()||familyBusy()||artifactBusy()||metadataBusy())return false;
    const restoring = item.status === 'archived';
    const nextStatus = restoring && item.scanStatus === 'clean' ? 'available_internal' : restoring ? 'metadata_only' : 'archived';
    const prompt = item.scanStatus === 'clean' && !restoring
      ? `Archivar ${item.fileName}? Dejará de estar disponible para descarga y portal hasta restaurarlo.`
      : `${restoring ? 'Restaurar' : 'Archivar'} el registro ${item.fileName}?`;
    if (!globalThis.confirm?.(t(prompt))) return;
    await updateMetadata(item, { status: nextStatus });
  }

  async function downloadDocument(item) {
    if(intakeBusy()||familyBusy()||artifactBusy()||metadataBusy())return false;
    if (state.busy || disposed || !hasCapability('documents.read')) return;
    const generation = ++downloadGeneration; const controller = new AbortController(); downloadAbortController = controller;
    state.busy = true; state.error = ''; render();
    try {
      const blob = await client.downloadClaimDocument(claimId, item, { signal: controller.signal });
      if (disposed || generation !== downloadGeneration || !hasCapability('documents.read')) return;
      const url = URL.createObjectURL(blob); downloadObjectUrl = url;
      const link = document.createElement('a'); link.href = url; link.download = item.fileName; link.rel = 'noopener';
      try { document.body.append(link); link.click(); state.message = 'Descarga local iniciada.'; }
      finally { link.remove(); downloadRevokeTimer = setTimeout(() => { if (downloadObjectUrl === url) { URL.revokeObjectURL(url); downloadObjectUrl = ''; } downloadRevokeTimer = null; }, 1000); }
    } catch (error) {
      if (disposed || generation !== downloadGeneration) return;
      if (error.status === 403) { redactDocumentReadState(error.message || 'El permiso para descargar documentos ya no está disponible; se ocultó la vista documental.'); render(); }
      else { state.error = error.message || 'No se pudo descargar el archivo.'; if (error.status === 401) handleUnauthorized(error); }
    } finally { if (generation === downloadGeneration) { downloadAbortController = null; state.busy = false; render(); } }
  }

  function formatBytes(value) { if (value === null || value === undefined) return 'tamaño desconocido'; if (value < 1024) return `${value} B`; if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`; return `${(value / 1024 / 1024).toFixed(1)} MB`; }

  async function mount(target) {
    if (disposed) return;
    if (!target?.append) throw new TypeError('A mount element is required.'); container = target; render();
    if (!removeRevalidationListeners) removeRevalidationListeners = installStaffClaimDocumentRevalidation({
      isMounted: () => Boolean(container?.isConnected && state.capabilityLoaded && hasCapability('documents.read')),
      isBusy: () => familyBusy() || intakeBusy() || artifactBusy() || metadataBusy() || Boolean(versions?.view().loading||versions?.view().download.busy) || Boolean(state.pending) || state.busy || state.loading || state.capabilityLoading || state.sourceLoading,
      refresh: ({reason}={}) => consent?.view().selected?consent.revalidate():family?.view().selected?family.revalidate():reason==='interval'&&versions?.view().selection?versions.revalidate():refreshPermissions(),
    });
    if (state.capabilityLoading) return mountReady;
    if (state.capabilityLoaded) return;
    const generation = ++capabilityGeneration;
    state.capabilityLoading = true;
    render();
    mountReady = (async () => {
    try { const capabilities = await client.capabilities(); if (generation !== capabilityGeneration) return; state.capabilities = capabilities; state.capabilityLoaded = true; assertStaffDocumentReadCapability({capabilities}); await Promise.all([load(), hasCapability('documents.publish') && hasCapability('clients.read') ? loadPolicyholders() : Promise.resolve(), canReadExtraction() && hasExtractionAction() ? loadExtractionDrafts() : Promise.resolve()]); }
    catch (error) { if (generation !== capabilityGeneration) return; if (error.status === 401 || error.status === 403 && (error.claimReadDenied === true || error.documentsReadDenied === true)) { handleUnauthorized(error); return; } if([403,404].includes(error.status)){clearStaffClaimDocumentFilters(state);filterForm=null;} state.error = error.message || 'No se pudieron verificar permisos documentales.'; render(); }
    finally { if (generation === capabilityGeneration) { state.capabilityLoading = false; render(); } }
    })();
    return mountReady;
  }

  async function readSource(documentId) {
    const generation = ++sourceGeneration; state.sourceId = documentId; state.source = null; state.sourceLoading = true; state.sourceError = ''; render();
    try { const record = await client.readClaimDocument(claimId, documentId); if (disposed || generation !== sourceGeneration || !hasCapability('documents.read')) return false; state.source = record; return true; }
    catch (error) { if (disposed || generation !== sourceGeneration) return false; if (error.status === 401) handleUnauthorized(error); else if (error.status === 403) { redactDocumentReadState(t('El acceso documental cambió. Verifica los permisos.')); render(); } else state.sourceError = t(error.status === 404 ? 'El documento fuente ya no está disponible.' : 'No se pudo leer el documento fuente. Reintenta.'); return false; }
    finally { if (!disposed && generation === sourceGeneration) { state.sourceLoading = false; render(); } }
  }
  async function openSource(documentId) {
    if(familyBusy()||intakeBusy()||artifactBusy())return false;
    if (disposed) return false;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(documentId || '') || typeof client.readClaimDocument !== 'function') throw new TypeError('A readable source document is required.');
    const generation = ++sourceGeneration; state.sourceId = documentId; state.source = null; state.sourceLoading = true; state.sourceError = ''; render();
    await mount(container); if (disposed || generation !== sourceGeneration) return false;
    if (!hasCapability('documents.read')) { state.sourceLoading = false; state.sourceError = t('El acceso documental cambió. Verifica los permisos.'); render(); return false; }
    return readSource(documentId);
  }

  async function refreshPermissions() {
    if(familyBusy()||intakeBusy()||artifactBusy())return false;
    if (state.busy || state.pending) return;
    cancelPendingDownload();
    sourceGeneration++; state.source = null; state.sourceLoading = false; state.sourceError = '';
    capabilityGeneration++; policyholderGeneration++; extractionGeneration++; state.historyGeneration++; state.generation++;
    state.page = null;versions?.reset();
    state.history = Object.create(null); state.historyErrors = Object.create(null); state.historyLoading = '';
    state.capabilities = [];
    state.selectedFile = null; state.pending = null; state.editing = null;
    state.extractionDrafts = [];
    state.extractionDocument = ''; state.extractionEditor = null; state.extractionReview = '';
    state.policyholders = [];
    state.policyholdersLoaded = false; state.policyholderCursor = null; state.policyholderLoading = false; state.extractionLoading = false; state.loading = false; state.capabilityLoading = false;
    state.publicationDocument = '';
    state.capabilityLoaded = false;
    await mount(container);

  }

  function dispose() {
    if (disposed) return;clearStaffClaimDocumentFilters(state);filterForm=null;
    versions?.dispose();family?.dispose();consent?.dispose();intake?.dispose();creation?.dispose();artifacts?.dispose();disposed = true; sourceGeneration++; state.sourceId = null; state.source = null; state.sourceLoading = false;
    removeRevalidationListeners?.(); removeRevalidationListeners = null;
    abortPendingUpload(); uploadAbortController = null;
    cancelPendingDownload();
    capabilityGeneration++; policyholderGeneration++; extractionGeneration++; state.historyGeneration++; state.generation++;
    state.capabilities = []; state.page = null; state.extractionDrafts = []; state.policyholders = [];
    state.selectedFile = null; state.pending = null; state.editing = null;
    state.extractionEditor = null; state.extractionReview = ''; state.publicationDocument = '';
    container?.replaceChildren(); container = null;
  }

  return Object.freeze({ mount, openSource, refresh: refreshPermissions, dispose, beginArtifactRender:()=>{const a=captureStaffClaimTemplateArtifactFocus(document,()=>!disposed&&Boolean(artifacts?.current()),()=>container),b=captureStaffDocumentCreationFocus(document,()=>!disposed&&Boolean(creation?.current()),()=>container);const c=captureStaffDocumentVersionFocus(document,()=>!disposed&&Boolean(intake?.current()),()=>container),d=captureFamilyReviewFocus(document,()=>Boolean(family?.current()),()=>container);const e=captureFamilyConsentFocus(document,()=>Boolean(consent?.current()),()=>container,consent);return()=>e()||d()||c()||b()||a()},get familyReviewBlocked(){return familyBusy()},get familyConsentBlocked(){return consentBusy()},get metadataBlocked(){return Boolean(intakeBusy()||creation?.current()&&(metadataBusy()||state.busy||state.pending))},get artifactBlocked(){return artifactBusy()},get blocked(){return Boolean(familyBusy()||intakeBusy()||artifactBusy()||state.busy||state.pending||metadataBusy()||state.extractionEditor)} });
}
