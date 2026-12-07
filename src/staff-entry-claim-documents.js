import { mountStaffEntryDocumentUpload } from './staff-entry-document-upload.js';
import { mountStaffEntryDocumentDownload } from './staff-entry-document-download.js';
import { assertStaffClaimReadCapability, assertStaffDocumentReadCapability } from './read-access-denied.js';
import { installStaffClaimDocumentRevalidation } from './staff-claim-document-panel.js';
import { mortgageVisibilityAllows } from '../packages/ocs-domain/src/mortgage-access.js';
import { mountStaffEntryDocumentIntake } from './staff-entry-document-intake.js';
import { mountStaffEntryDocumentPublication } from './staff-entry-document-publication.js';
import { createStaffClaimTemplateArtifacts } from './staff-claim-template-artifacts.js';
import { renderStaffClaimTemplateArtifacts, captureStaffClaimTemplateArtifactFocus } from './staff-claim-template-artifact-view.js';

const statuses = {
  metadata_only: ['Solo metadatos', 'Metadata only'],
  quarantined: ['En cuarentena', 'Quarantined'],
  available_internal: ['Disponible internamente', 'Available internally'],
  archived: ['Archivado', 'Archived'],
};

export function mountStaffEntryClaimDocuments({ target, client, claimId, clientId, role, current, t, onSessionExpired, getContext, getStorage,
  onClaimAccessLost = onSessionExpired }) {
  const doc = target.ownerDocument;
  const root = doc.createElement('section');
  root.dataset.staffClaimDocuments = '';
  const heading = doc.createElement('h3');
  heading.textContent = t('Documentos del expediente', 'Claim documents');
  heading.tabIndex = -1;
  const message = doc.createElement('p');
  message.setAttribute('role', 'status');
  const artifactTarget = doc.createElement('div');
  artifactTarget.dataset.staffClaimTemplateArtifacts = '';
  const openedTarget = doc.createElement('div');
  openedTarget.dataset.staffClaimDocumentOpened = '';
  const body = doc.createElement('div');
  const intakeTarget = doc.createElement('div');
  root.append(heading, message, artifactTarget, openedTarget, body, intakeTarget);
  target.append(root);

  let generation = 0;
  let disposed = false;
  let timer;
  let visiblePage;
  const rowControls = [];
  const uploadControls = [];
  let artifactClaim;
  let artifacts;
  let openedDocument = null;
  let openedGeneration = 0;
  let sourceReturnFocus = null;
  let latestPolicy = null;
  let intake;
  const artifactInteractionBlocked = () => !visiblePage || root.getAttribute('aria-busy') === 'true'
    || Boolean(intake?.locked) || uploadControls.some(control => control?.locked);
  const artifactBusy = () => {
    const view = artifacts?.view();
    return Boolean(artifacts?.current() && view?.locked && !view.otherClaim);
  };
  function renderArtifacts() {
    if (!artifacts || disposed || !artifactTarget.isConnected) return;
    const restore = captureStaffClaimTemplateArtifactFocus(doc,
      () => !disposed && Boolean(artifacts?.current()), () => artifactTarget);
    artifactTarget.replaceChildren(renderStaffClaimTemplateArtifacts({
      doc, model:artifacts.view(), lang:t('ES','EN') === 'EN' ? 'en' : 'es',
      eligible:['claims.read','documents.read','documents.write','documents.templates.manage'].every(capability => latestPolicy?.capabilities?.includes(capability)),
      interactionBlocked:artifactInteractionBlocked(),
      current:() => !disposed && artifacts?.current() === true,
      onAction:artifactAction,
      onOpen:openGeneratedDocument,
    }));
    restore();
  }
  function ensureArtifacts(context) {
    if (typeof getContext !== 'function' || typeof client.documentTemplates !== 'function') return;
    if (artifactClaim?.version === context.version && artifacts?.current()) return;
    artifacts?.dispose();
    openedGeneration++;
    openedDocument = null;
    openedTarget.replaceChildren();
    artifactClaim = Object.freeze({id:claimId,clientId,version:context.version});
    const boundClaim = artifactClaim;
    artifacts = createStaffClaimTemplateArtifacts({
      client, getContext, getClaim:() => artifactClaim,
      current:() => !disposed && current() && root.isConnected && artifactClaim === boundClaim,
      getStorage:getStorage ?? (() => globalThis.sessionStorage),
      peerPending:() => Boolean(root.getAttribute('aria-busy') === 'true' || intake?.locked || uploadControls.some(control => control?.locked)),
      onChange:renderArtifacts,
      onDenied:error => { if (error?.status === 401) onSessionExpired(); },
      onCommitted:async () => { await load([null]); return Boolean(visiblePage); },
    });
    renderArtifacts();
  }
  function artifactAction(action, value) {
    if (!artifacts?.current() || artifactInteractionBlocked()) return false;
    if (action === 'list') return artifacts.list();
    if (action === 'search') return artifacts.list({q:value});
    if (action === 'more') return artifacts.list({more:true});
    if (action.startsWith('select:')) return artifacts.select(action.slice(7));
    if (action.startsWith('recover:')) return artifacts.recover(action.slice(8));
    if (['review','confirm','back','close'].includes(action)) return artifacts[action]();
    return false;
  }
  function renderOpenedDocument() {
    openedTarget.replaceChildren();
    const opened = openedDocument;
    if (!opened) return;
    const section = doc.createElement('section');
    section.className = 'staff-claim-doc-item';
    section.dataset.staffClaimDocumentOpen = opened.id;
    section.setAttribute('aria-label', t('Documento generado', 'Generated document'));
    const title = doc.createElement('h4');
    title.textContent = opened.record?.fileName ?? t('Documento generado', 'Generated document');
    title.tabIndex = -1;
    title.dataset.staffClaimDocumentHeading = '';
    section.append(title);
    const status = doc.createElement('p');
    status.setAttribute('role', opened.error ? 'alert' : 'status');
    if (opened.loading) status.textContent = t('Verificando documento…', 'Verifying document…');
    else if (opened.error) status.textContent = opened.error;
    else {
      const row = opened.record;
      const scan = row.scanStatus === 'clean' ? t('Escaneo limpio', 'Scan clean')
        : row.scanStatus === 'rejected' ? t('Escaneo rechazado', 'Scan rejected') : t('Escaneo pendiente', 'Scan pending');
      const state = row.status === 'quarantined' ? t('En cuarentena', 'Quarantined')
        : row.status === 'available_internal' ? t('Disponible internamente', 'Available internally') : t(row.status);
      status.textContent = row.id + ' · ' + state + ' · ' + scan + ' · ' + row.byteSize + ' bytes';
    }
    section.append(status);
    if (opened.record) {
      const actions = doc.createElement('div');
      actions.className = 'staff-claim-doc-item-actions';
      section.append(actions);
      const options = {target:actions, client, row:opened.record, claimId, clientId, role,
        current:() => !disposed && current() && openedDocument === opened && section.isConnected,
        refresh:() => load([null]), t, onSessionExpired};
      const control = mountStaffEntryDocumentDownload(options);
      if (control) rowControls.push(control);
    }
    const close = doc.createElement('button');
    close.type = 'button';
    close.textContent = t('Volver a documentos', 'Back to documents');
    close.dataset.staffClaimDocumentClose = '';
    close.addEventListener('click', () => {
      if (disposed || openedDocument !== opened) return;
      openedDocument = null;
      openedTarget.replaceChildren();
      if (sourceReturnFocus?.isConnected) sourceReturnFocus.focus();
      sourceReturnFocus = null;
    });
    section.append(close);
    openedTarget.append(section);
    if (opened.record && !opened.loading && !opened.error) title.focus();
  }
  async function openGeneratedDocument(id) {
    if (!artifacts?.current() || !/^[0-9a-f-]{36}$/i.test(id || '')) return false;
    const result = artifacts.view().result;
    if (!result || result.id !== id || result.claimId !== claimId || result.documentType !== 'generated_template'
      || result.visibility !== 'internal' || result.classification !== 'internal') return false;
    const opened = {id,record:null,loading:true,error:''};
    openedDocument = opened;
    sourceReturnFocus = doc.activeElement;
    const token = ++openedGeneration;
    renderOpenedDocument();
    try {
      const before = await permission();
      if (!artifacts?.current() || token !== openedGeneration || openedDocument !== opened) return false;
      if (!['claims.read','documents.read'].every(capability => before.capabilities.includes(capability))) throw Object.assign(Error('Document access changed.'),{status:403});
      const claimBefore = await claimContext();
      if (!artifacts?.current() || token !== openedGeneration || openedDocument !== opened) return false;
      const record = await client.readClaimDocument(claimId, id);
      if (!artifacts?.current() || token !== openedGeneration || openedDocument !== opened) return false;
      const claimAfter = await claimContext();
      if (!artifacts?.current() || token !== openedGeneration || openedDocument !== opened) return false;
      const after = await permission();
      if (!artifacts?.current() || token !== openedGeneration || openedDocument !== opened) return false;
      const sameSource = record?.templateSource && result.templateSource
        && ['draftId','version','claimVersion','name'].every(key => record.templateSource[key] === result.templateSource[key]);
      if (claimBefore.version !== claimAfter.version || claimBefore.version !== artifactClaim.version
        || !samePolicy(before, after) || record?.id !== id || record.claimId !== claimId || record.documentType !== 'generated_template'
        || record.classification !== 'internal' || record.visibility !== 'internal' || !sameSource
        || record.visibilityRevision !== result.visibilityRevision || record.version < result.version || record.fileName !== result.fileName
        || record.mediaType !== 'application/pdf' || !['quarantined','available_internal','archived'].includes(record.status)
        || !['pending','clean','rejected'].includes(record.scanStatus)) throw Object.assign(Error('The generated document changed.'),{status:409});
      opened.record = record;
      latestPolicy = after;
    } catch (error) {
      if (!artifacts?.current() || token !== openedGeneration || openedDocument !== opened) return false;
      if (error?.status === 401) { openedDocument = null; openedTarget.replaceChildren(); onSessionExpired(); return false; }
      if (error?.claimReadDenied || [403,404].includes(error?.status)) { openedDocument = null; openedTarget.replaceChildren(); await load([null]); return false; }
      opened.error = t('No se pudo verificar este documento. Actualiza los documentos.', 'This document could not be verified. Refresh the documents.');
    } finally {
      if (artifacts?.current() && token === openedGeneration && openedDocument === opened) {
        opened.loading = false;
        renderOpenedDocument();
      }
    }
    return Boolean(opened.record);
  }
  function clearRows() {
    for (const publication of rowControls.splice(0)) publication?.dispose?.();
    uploadControls.splice(0);
    body.replaceChildren();
  }
  let intakePolicy;
  function retireIntake() {
    intake?.dispose();
    intake = undefined;
    intakePolicy = undefined;
  }
  function syncIntake(policy) {
    if (typeof getContext !== 'function') return;
    if (intake && samePolicy(intakePolicy, policy) && intakePolicy.write === policy.write) return;
    retireIntake();
    intakePolicy = policy;
    intake = mountStaffEntryDocumentIntake({target:intakeTarget, client, claimId, clientId, role, policy, peerPending:artifactBusy,
      current:()=>!disposed && current() && intakePolicy === policy, getContext, getStorage, t, onSessionExpired, onClaimAccessLost,
      onReadDenied:()=>{ retireIntake(); void load([null]); }, onSaved:()=>void load([null])});
  }
  const active = token => !disposed && generation === token && current() && root.isConnected;
  function action(label, handler, token) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', () => {
      if (!active(token) || !body.contains(button)) return;
      heading.focus();
      handler();
    });
    body.append(button);
  }

  async function permission() {
    const snapshot = await client.readCapabilitiesSnapshot();
    if (snapshot.role !== role) throw Object.assign(Error('Staff role changed.'), { status: 401 });
    assertStaffClaimReadCapability(snapshot);
    assertStaffDocumentReadCapability(snapshot);
    const { claimScope, documentAccess, mortgageVisibility } = snapshot.accessPolicy;
    const result = { claimScope, documentAccess, mortgageVisibility, version: snapshot.accessPolicyVersion, capabilities:snapshot.capabilities,
      write:snapshot.capabilities.includes('documents.write') };
    latestPolicy = result;
    return result;
  }
  async function claimContext() {
    try {
      const record = await client.readClaimDocumentContext(claimId, clientId);
      if (record.claimId !== claimId || record.clientId !== clientId) throw Object.assign(Error('Claim changed.'), { status: 404 });
      return record;
    } catch (error) {
      if ([403, 404].includes(error?.status)) throw Object.assign(Error('Claim access changed.'), { claimReadDenied: true });
      throw error;
    }
  }
  function samePolicy(left, right) {
    return left.claimScope === right.claimScope && left.documentAccess === right.documentAccess
      && left.mortgageVisibility === right.mortgageVisibility && left.version === right.version
      && left.capabilities.length === right.capabilities.length && left.capabilities.every(capability => right.capabilities.includes(capability));
  }
  function failure(token, error) {
    visiblePage = undefined;
    retireIntake();
    clearRows();
    openedGeneration++;
    openedDocument = null;
    openedTarget.replaceChildren();
    sourceReturnFocus = null;
    if (error?.documentsReadDenied) {
      artifacts?.dispose();
      artifacts = undefined;
      artifactClaim = undefined;
      artifactTarget.replaceChildren();
    }
    root.removeAttribute('aria-busy');
    message.textContent = t('No se pudo verificar la lista de documentos.', 'The document list could not be verified.');
    renderArtifacts();
    action(t('Volver a consultar', 'Check again'), () => load([null]), token);
  }
  async function load(cursors, previousPolicy, revalidate = false, notice = '') {
    const token = revalidate ? generation : ++generation;
    if (!active(token)) return;
    if (!revalidate) {
      visiblePage = undefined;
      clearRows();
      openedGeneration++;
      openedDocument = null;
      openedTarget.replaceChildren();
      sourceReturnFocus = null;
      message.textContent = t('Consultando documentos…', 'Loading documents…');
    }
    root.setAttribute('aria-busy', 'true');
    renderArtifacts();
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (active(token)) failure(++generation);
    }, 15000);
    try {
      const before = await permission();
      if (!active(token)) return;
      if (previousPolicy && !samePolicy(before, previousPolicy)) throw Error('Pagination policy changed.');
      const claimBefore = await claimContext();
      if (!active(token)) return;
      ensureArtifacts(claimBefore);
      const page = await client.readClaimDocuments(claimId, cursors.at(-1), { limit: 25 });
      if (!active(token)) return;
      const claimAfter = await claimContext();
      if (!active(token)) return;
      const after = await permission();
      if (!active(token)) return;
      if (claimBefore.version !== claimAfter.version || !samePolicy(before, after) || page.items.length > 25
        || page.items.some(row => row.claimId !== claimId || (row.classification === 'restricted' && after.documentAccess !== 'all')
          || (['mortgage_statement', 'policy_source'].includes(row.documentType) && !mortgageVisibilityAllows(role, after.mortgageVisibility)))
        || (page.nextCursor && (!page.items.length || cursors.includes(page.nextCursor)))) {
        throw Error('Document page scope changed.');
      }
      root.removeAttribute('aria-busy');
      syncIntake(after);
      const signature = JSON.stringify([claimAfter.version, page.nextCursor, page.items]);
      if (revalidate && visiblePage?.signature === signature) { renderArtifacts(); return; }
      if (revalidate && openedDocument) {
        openedGeneration++;
        openedDocument = null;
        openedTarget.replaceChildren();
        sourceReturnFocus = null;
      }
      visiblePage = { cursors, policy: after, signature };
      clearRows();
      message.textContent = page.items.length
        ? t('Página ' + cursors.length, 'Page ' + cursors.length)
        : t('No hay documentos para este expediente.', 'There are no documents for this claim.');
      if (notice) message.textContent += ' · ' + notice;
      if (page.items.length) {
        const list = doc.createElement('ul');
        body.append(list);
        for (const row of page.items) {
          const item = doc.createElement('li');
          item.dataset.staffClaimDocumentRow = row.id;
          const status = row.status === 'quarantined' && row.scanStatus === 'rejected'
            ? t('Rechazado por el escáner', 'Rejected by the scanner') : t(...statuses[row.status]);
          item.textContent = row.fileName + ' · ' + status;
          list.append(item);
          const options = {target:item, client, row, claimId, clientId, role, capabilities:after.capabilities,
            current:()=>active(token) && body.contains(item), refresh:()=>load([null]), t, onSessionExpired};
          const upload = mountStaffEntryDocumentUpload({...options, getContext, getStorage, mortgageVisibility:after.mortgageVisibility,
            peerPending:artifactBusy, refresh:notice=>load(cursors, after, false, notice)});
          if (upload) uploadControls.push(upload);
          rowControls.push(upload, mountStaffEntryDocumentDownload({...options,current:()=>options.current()&&!artifactBusy()}), mountStaffEntryDocumentPublication(options));
        }
      }
      if (cursors.length > 1) action(t('Página anterior', 'Previous page'), () => load(cursors.slice(0, -1), after), token);
      if (page.nextCursor) action(t('Página siguiente', 'Next page'), () => load([...cursors, page.nextCursor], after), token);
      action(t('Actualizar documentos', 'Refresh documents'), () => load([null]), token);
      renderArtifacts();
    } catch (error) {
      if (!active(token)) return;
      if (error?.status === 401 || error?.claimReadDenied) {
        dispose();
        if (error.status === 401) onSessionExpired();
        else onClaimAccessLost();
      } else failure(token, error);
    } finally {
      if (generation === token) clearTimeout(timer);
    }
  }
  function dispose() {
    disposed = true;
    ++generation;
    visiblePage = undefined;
    retireIntake();
    artifacts?.dispose();
    artifacts = undefined;
    artifactClaim = undefined;
    openedGeneration++;
    openedDocument = null;
    openedTarget.replaceChildren();
    stopRevalidation();
    clearTimeout(timer);
    clearRows();
    root.replaceChildren();
    root.remove();
  }
  const stopRevalidation = installStaffClaimDocumentRevalidation({
    windowTarget: doc.defaultView,
    documentTarget: doc,
    isMounted: () => !disposed && current() && root.isConnected,
    isBusy: () => !visiblePage || root.getAttribute('aria-busy') === 'true',
    refresh: () => load(visiblePage.cursors, visiblePage.policy, true),
  });
  void load([null]);
  return { dispose };
}
