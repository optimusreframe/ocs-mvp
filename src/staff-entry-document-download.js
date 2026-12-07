import { downloadLocalBlob } from './local-blob-download.js';

const allowedTypes = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const available = record => record.status === 'available_internal' && record.scanStatus === 'clean'
  && record.visibility === 'internal' && allowedTypes.has(record.mediaType);

export function mountStaffEntryDocumentDownload({target, client, row, claimId, clientId, role, current, t,
  refresh, onSessionExpired, download = downloadLocalBlob}) {
  if (!available(row)) return;
  const doc = target.ownerDocument;
  const button = doc.createElement('button');
  const message = doc.createElement('span');
  message.setAttribute('role', 'status');
  button.type = 'button';
  button.textContent = t('Descargar archivo', 'Download file');
  target.append(button, message);
  const controller = new AbortController();
  const active = () => current() && !controller.signal.aborted;
  async function verify() {
    const policy = await client.readCapabilitiesSnapshot();
    if (!active() || policy.role !== role || !['claims.read','documents.read'].every(key => policy.capabilities.includes(key))
      || (row.classification === 'restricted' && policy.accessPolicy.documentAccess !== 'all')) throw Error('Scope changed');
    const claim = await client.readClaimDocumentContext(claimId, clientId);
    if (!active() || claim.claimId !== claimId || claim.clientId !== clientId) throw Error('Claim changed');
    const record = await client.readClaimDocument(claimId, row.id);
    if (!active() || record.claimId !== claimId || record.id !== row.id || !available(record)
      || record.version !== row.version || record.visibilityRevision !== row.visibilityRevision
      || record.classification !== row.classification || record.fileName !== row.fileName
      || record.mediaType !== row.mediaType || record.byteSize !== row.byteSize) throw Error('File changed');
    return record;
  }
  button.addEventListener('click', async () => {
    if (!active() || button.disabled) return;
    button.disabled = true;
    message.textContent = t('Verificando archivo…', 'Checking file…');
    try {
      const record = await verify();
      if (!active()) return;
      const blob = await client.downloadClaimDocument(claimId, record, {signal:controller.signal});
      if (!active()) return;
      await verify();
      if (!active()) return;
      download(blob, record.fileName.replace(/[\\/\u0000-\u001f\u007f]/g, '_'), {documentRef:doc});
      message.textContent = t('Descarga iniciada.', 'Download started.');
    } catch (error) {
      if (!active()) return;
      if (error?.status === 401) onSessionExpired();
      else if ([403,404].includes(error?.status)) await refresh();
      else message.textContent = t('No se pudo verificar la descarga. Actualiza los documentos.', 'Download could not be verified. Refresh the documents.');
    } finally { if (active()) button.disabled = false; }
  });
  return {dispose() {controller.abort(); button.remove(); message.remove();}};
}
