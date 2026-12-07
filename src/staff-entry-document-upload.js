import { canWriteMortgageSensitiveDocument } from '../packages/ocs-domain/src/mortgage-access.js';

import { createDocumentContentUploadJournal } from './staff-document-content-upload-journal.js';
import { projectDocumentContentUploadIntent } from './staff-document-content-upload-intent.js';

const mediaTypes = ['application/pdf', 'image/jpeg', 'image/png'];
const maxSize = 10 * 1024 * 1024;
const eligible = row => ['internal','customer_shareable'].includes(row.classification) && row.visibility === 'internal'
  && row.status === 'metadata_only' && row.scanStatus === 'not_uploaded'
  && !['generated_template','policy_source'].includes(row.documentType) && mediaTypes.includes(row.mediaType)
  && (row.byteSize === null || (row.byteSize > 0 && row.byteSize <= maxSize));

export function mountStaffEntryDocumentUpload({target, client, row, claimId, clientId, role, capabilities, mortgageVisibility,
  current, refresh, t, onSessionExpired, getContext, getStorage, peerPending=()=>false}) {
  if (row.claimId !== claimId || !['claims.read','documents.read'].every(key => capabilities?.includes(key))
    || !canWriteMortgageSensitiveDocument(role, mortgageVisibility, row.documentType)) return;
  const writableRow = eligible(row) && capabilities.includes('documents.write');
  const controller = new AbortController();
  const active = () => !controller.signal.aborted && current();
  let journal, savedKey, storageError = false;
  try {
    journal = createDocumentContentUploadJournal({getContext, getStorage, claimId, documentId:row.id, role, current:active});
    savedKey = journal.read();
  } catch { storageError = true; }
  if (!writableRow && !savedKey) return;
  const doc = target.ownerDocument;
  const controls = doc.createElement('div');
  const message = doc.createElement('p');
  message.setAttribute('role','status');
  target.append(controls,message);
  let file, input, busy = false, currentlyWritable = capabilities.includes('documents.write');

  function clear() {
    file = undefined;
    if (input) input.value = '';
    input = undefined;
    controls.replaceChildren();
    delete message.dataset.staffDocumentUploadReceiptState;
  }
  function button(label, action) {
    const node = doc.createElement('button');
    node.type = 'button';
    node.textContent = label;
    controls.append(node);
    node.addEventListener('click', async () => {
      if (!active() || busy || peerPending() || !controls.contains(node)) return;
      busy = true;
      node.disabled = true;
      try { await action(); }
      catch (error) {
        if (!active()) return;
        clear();
        if (error?.status === 401) onSessionExpired();
        else if ([403,404].includes(error?.status)) await refresh();
        else pendingOrUnavailable();
      } finally { busy = false; node.disabled = false; }
    });
    return node;
  }
  function open() {
    if (journal.read()) { pendingOrUnavailable(); return; }
    clear();
    message.textContent = '';
    const label = doc.createElement('label');
    label.textContent = t('Archivo para el registro','File for this record');
    input = doc.createElement('input');
    input.type = 'file';
    input.accept = row.mediaType;
    label.append(input);
    controls.append(label);
    button(t('Revisar archivo','Review file'), review);
    button(t('Cancelar','Cancel'), start);
  }
  function start() {
    clear();
    message.textContent = '';
    button(t('Subir archivo a cuarentena','Upload file to quarantine'), open);
  }
  async function readRecord(write) {
    const snapshot = await client.readCapabilitiesSnapshot();
    if (!active()) throw Error('View closed');
    currentlyWritable = snapshot.capabilities.includes('documents.write');
    if (snapshot.role !== role) throw Object.assign(Error('Membership changed'), {status:401});
    const permissions = write ? ['claims.read','documents.read','documents.write'] : ['claims.read','documents.read'];
    if (!permissions.every(key => snapshot.capabilities.includes(key))
      || !canWriteMortgageSensitiveDocument(role, snapshot.accessPolicy.mortgageVisibility, row.documentType)) {
      throw Object.assign(Error('Document access changed'), {status:403});
    }
    const claim = await client.readClaimDocumentContext(claimId, clientId);
    if (!active()) throw Error('View closed');
    if (claim.claimId !== claimId || claim.clientId !== clientId) throw Object.assign(Error('Claim changed'), {status:404});
    const record = await client.readClaimDocument(claimId, row.id);
    if (!active()) throw Error('View closed');
    if (record.id !== row.id || record.claimId !== claimId) throw Object.assign(Error('Document changed'), {status:404});
    if ((record.classification === 'restricted' && snapshot.accessPolicy.documentAccess !== 'all')
      || !canWriteMortgageSensitiveDocument(role, snapshot.accessPolicy.mortgageVisibility, record.documentType)) {
      throw Object.assign(Error('Document access changed'), {status:403});
    }
    return record;
  }
  function sameMetadata(record) {
    return eligible(record) && ['version','visibilityRevision','documentType','classification','fileName','mediaType','byteSize'].every(key => row[key] === record[key]);
  }
  function matches(candidate) {
    return candidate && candidate.name === row.fileName && candidate.type === row.mediaType
      && Number.isSafeInteger(candidate.size) && candidate.size > 0 && candidate.size <= maxSize
      && (row.byteSize === null || candidate.size === row.byteSize);
  }
  async function review() {
    const selected = input.files?.[0];
    if (!matches(selected)) {
      message.textContent = t('El nombre, tipo y tamaño deben coincidir con el registro. El máximo es 10 MiB.',
        'The file name, type and size must match the record. The limit is 10 MiB.');
      return;
    }
    const record = await readRecord(true);
    if (!sameMetadata(record)) { await refresh(); return; }
    clear();
    file = selected;
    message.textContent = t('Revisar envío a cuarentena privada', 'Review upload to private quarantine') + ' · ' +
      record.fileName + ' · ' + file.type + ' · ' + file.size + ' bytes · ' + (record.classification === 'internal'
        ? t('Uso interno','Internal use') : t('Compartible con el titular','May be shared with the policyholder'));
    button(t('Confirmar envío a cuarentena','Confirm upload to quarantine'), confirm);
    button(t('Cancelar','Cancel'), start);
  }
  async function confirm() {
    const record = await readRecord(true);
    if (!sameMetadata(record) || !matches(file)) { await refresh(); return; }
    const selected = file;
    clear();
    message.textContent = t('Enviando a cuarentena…','Uploading to quarantine…');
    const key = journal.begin();
    let receipt;
    try {
      receipt = await client.uploadClaimDocumentContent(claimId, row.id, selected, key, controller.signal, record);
    } catch (error) {
      if (!active()) return;
      if ([401,403,404].includes(error?.status)) throw error;
      pendingOrUnavailable();
      return;
    }
    if (!active()) return;
    if (receipt.id !== row.id || receipt.claimId !== claimId || receipt.version !== row.version + 1 ||
      receipt.visibilityRevision !== row.visibilityRevision || receipt.fileName !== row.fileName ||
      receipt.mediaType !== selected.type || receipt.byteSize !== selected.size || receipt.documentType !== row.documentType ||
      receipt.classification !== row.classification || receipt.visibility !== 'internal' || receipt.status !== 'quarantined' ||
      receipt.scanStatus !== 'pending') { pendingOrUnavailable(); return; }
    const intent = await resolveReceipt(key);
    if (!active()) return;
    if (intent.state === 'created') {
      journal.finish(key);
      await refresh(t('Envío a cuarentena confirmado.', 'Upload to quarantine confirmed.') + ' · ' + intent.artifactId);
    } else showOutcome(key, intent);
  }
  function unavailable() {
    clear();
    message.textContent = t('No se pudo verificar la referencia local del envío. Vuelve a abrir los documentos.',
      'The local upload reference could not be verified. Reopen the documents.');
  }
  function pendingOrUnavailable() {
    try {
      const key = journal.read();
      if (key) showPending(key);
      else unavailable();
    } catch { unavailable(); }
  }
  function showPending(key) {
    clear();
    message.textContent = t('El envío está pendiente de verificación.', 'The upload is awaiting verification.');
    button(t('Consultar acuse del envío','Check upload receipt'), async () => {
      const intent = await resolveReceipt(key);
      if (active()) showOutcome(key, intent);
    }).dataset.staffDocumentUploadReceiptRead = '';
  }
  async function resolveReceipt(key, cancel = false) {
    await readRecord(cancel);
    journal.requireKey(key);
    const body = cancel
      ? await client.cancelClaimDocumentContentUploadIntent(claimId, row.id, key, controller.signal)
      : await client.readClaimDocumentContentUploadIntent(claimId, row.id, key, controller.signal);
    if (!active()) throw Error('View closed');
    const intent = projectDocumentContentUploadIntent(body, claimId, row.id);
    await readRecord(false);
    journal.requireKey(key);
    return intent;
  }
  function showOutcome(key, intent) {
    if (intent.state === 'unknown') {
      showPending(key);
      message.textContent = t('Aún no hay acuse de este envío.', 'There is no receipt for this upload yet.');
      if (currentlyWritable) button(t('Revisar cancelación del envío','Review upload cancellation'), () => {
        journal.requireKey(key);
        clear();
        message.textContent = t('Cancelar impedirá que este envío llegue más tarde. Si ya se completó, se conservará el archivo.',
          'Cancelling prevents this upload from arriving later. If it already completed, the file will be kept.');
        button(t('Confirmar cancelación del envío','Confirm upload cancellation'), async () => {
          const result = await resolveReceipt(key, true);
          if (active()) showOutcome(key, result);
        });
        button(t('Volver','Back'), () => showPending(key));
      });
    } else {
      journal.finish(key);
      clear();
      message.textContent = intent.state === 'created'
        ? t('Primera carga confirmada', 'First upload confirmed') + ' · ' + intent.artifactId
        : t('Se canceló el envío.', 'The upload was cancelled.');
      if (intent.state === 'cancelled') button(t('Actualizar documento','Refresh document'), () => refresh());
    }
    message.dataset.staffDocumentUploadReceiptState = intent.state;
  }
  if (storageError) unavailable();
  else if (savedKey) showPending(savedKey);
  else start();
  return {get locked() { try { return busy || storageError || Boolean(journal?.read()); } catch { return true; } },
    dispose() { controller.abort(); clear(); controls.remove(); message.remove(); }};
}
