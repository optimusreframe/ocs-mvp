import { canWriteMortgageSensitiveDocument } from '../packages/ocs-domain/src/mortgage-access.js';
import { assertStaffClaimReadCapability, assertStaffDocumentReadCapability } from './read-access-denied.js';
import { createStaffDocumentCreationFlow } from './staff-document-creation-flow.js';

const types = [
  ['other', 'Otro', 'Other'], ['estimate', 'Estimado', 'Estimate'], ['photo', 'Fotografía', 'Photo'],
  ['invoice', 'Factura', 'Invoice'], ['correspondence', 'Correspondencia', 'Correspondence'],
  ['policy_declaration', 'Declaración de póliza', 'Policy declaration'], ['mortgage_statement', 'Estado hipotecario', 'Mortgage statement'],
];

export function mountStaffEntryDocumentIntake({target, client, claimId, clientId, role, policy, getContext, getStorage, current, t, peerPending=()=>false,
  onSessionExpired, onClaimAccessLost, onReadDenied, onSaved}) {
  const doc = target.ownerDocument;
  let disposed = false;
  let editing = false;
  let selectedType = 'other';
  let selectedClassification = 'internal';
  let receiptType;
  let canWrite = policy.write;
  const live = () => !disposed && current() && target.isConnected;
  const denied = () => Object.assign(Error('Document access changed.'), {status:403});
  async function capabilities() {
    const snapshot = await client.readCapabilitiesSnapshot();
    if (!live() || snapshot.role !== role) throw Object.assign(Error('Staff identity changed.'), {status:401});
    assertStaffClaimReadCapability(snapshot);
    assertStaffDocumentReadCapability(snapshot);
    canWrite = snapshot.capabilities.includes('documents.write');
    for (const type of [editing ? selectedType : null, receiptType]) {
      if (type && !canWriteMortgageSensitiveDocument(role, snapshot.accessPolicy.mortgageVisibility, type)) throw denied();
    }
    return snapshot;
  }
  const flow = createStaffDocumentCreationFlow({
    claimId, clientId, getContext, getStorage, current:live, writeAllowed:()=>live() && canWrite, peerPending,
    client: {
      readCapabilitiesSnapshot:capabilities,
      readClaimDocumentContext: (...args) => client.readClaimDocumentContext(...args),
      async documentCreation(options) {
        const recovery = await client.documentCreation(options);
        return { ...recovery, async readRecord(...args) {
          const record = await recovery.readRecord(...args);
          if (!live()) throw denied();
          receiptType = record.documentType;
          return record;
        } };
      },
      async createClaimDocument(id, payload, key) {
        const snapshot = await capabilities();
        if (!live() || !canWrite || !['internal','customer_shareable'].includes(payload.classification)
          || !canWriteMortgageSensitiveDocument(role, snapshot.accessPolicy.mortgageVisibility, payload.documentType)) throw denied();
        return client.createClaimDocument(id, payload, key);
      },
    },
    onChange:paint,
    onDenied(error) {
      if (error.status === 401) onSessionExpired();
      else if (error.claimReadDenied) onClaimAccessLost();
      else { editing = false; onReadDenied(); }
    },
    onUnavailable:onReadDenied,
    onCommitted: () => { editing = false; selectedType = 'other'; selectedClassification = 'internal'; receiptType = undefined; onSaved(); },
  });

  function paint() {
    if (!live()) return;
    const state = flow.view();
    target.replaceChildren();
    const line = (tag, text) => {
      const node = doc.createElement(tag);
      node.textContent = text;
      target.append(node);
      return node;
    };
    const button = (es, en, key, handler) => {
      const node = line('button', t(es,en));
      node.type = 'button';
      node.dataset.staffDocumentIntake = key;
      node.disabled = state.busy;
      node.addEventListener('click', () => {
        if (live() && node.isConnected && target.contains(node) && !node.disabled) void handler();
      });
    };
    if (state.otherClaim) {
      line('p', t('Hay un registro pendiente en otro expediente.', 'A registration is pending in another claim.'));
      return;
    }
    if (state.storageError) {
      line('p', t('El almacenamiento de sesión es necesario para verificar el registro.', 'Session storage is required to verify the registration.'));
      return;
    }
    if (state.review) {
      const fields = state.review.payload;
      line('h4', t('Revisar registro de metadatos', 'Review metadata registration'));
      const type = types.find(([key])=>key===fields.documentType);
      line('p', fields.fileName + ' · ' + t(type[1],type[2]) + ' · ' + fields.mediaType + ' · ' + fields.byteSize + ' bytes');
      if (fields.classification === 'customer_shareable') {
        line('p', t('Clasificación compartible con el titular. El acceso al portal requiere un escaneo limpio y una publicación posterior.',
          'Classification allows sharing with the policyholder. Portal access requires a clean scan and a separate publication.'));
      } else line('p', t('Clasificación interna.', 'Internal classification.'));
      line('p', t('Se registrarán estos metadatos con visibilidad interna. El archivo permanece en tu dispositivo.',
        'These details will be registered with internal visibility. The file stays on your device.'));
      button('Confirmar registro','Confirm registration','confirm',()=>flow.confirm());
      button('Volver','Back','back',()=>flow.back());
      return;
    }
    if (state.marker) {
      if (state.cancelReview) {
        line('p', t('Se bloqueará un registro futuro con esta clave. Un registro ya confirmado se conservará.',
          'A future registration using this key will be blocked. A completed registration will be preserved.'));
        button('Confirmar cancelación','Confirm cancellation','confirm-cancel',()=>flow.confirmCancel());
        button('Volver','Back','back-cancel',()=>flow.backCancel());
      } else {
        line('p', t('Hay un intento pendiente de verificar.', 'A registration attempt needs verification.'));
        button('Consultar intento original','Check original attempt','recover',()=>flow.recover());
        if (canWrite) button('Revisar cancelación','Review cancellation','cancel',()=>flow.reviewCancel());
      }
      return;
    }
    if (state.message === 'saved') {
      line('p', t('Registro confirmado','Registration confirmed') + ' · ' + state.result.id).setAttribute('role','status');
    } else if (state.message === 'cancelled') {
      line('p', t('Se confirmó la cancelación.', 'Cancellation confirmed.')).setAttribute('role','status');
    } else if (['denied','failed','storage','uncertain'].includes(state.message)) {
      line('p', t('No se pudo verificar el registro.', 'The registration could not be verified.')).setAttribute('role','alert');
    }
    if (!canWrite) return;
    if (!editing) {
      button('Registrar metadatos','Register metadata','open',()=>{ editing = true; paint(); });
      return;
    }
    line('h4', t('Registrar metadatos','Register metadata'));
    const fileLabel = line('label', t('Seleccionar PDF, JPEG o PNG (máximo 10 MiB)', 'Select PDF, JPEG or PNG (up to 10 MiB)'));
    const file = doc.createElement('input');
    file.type = 'file';
    file.accept = 'application/pdf,image/jpeg,image/png';
    file.disabled = state.busy;
    fileLabel.append(file);
    const typeLabel = line('label', t('Tipo de documento','Document type'));
    const select = doc.createElement('select');
    select.disabled = state.busy;
    for (const [value, es, en] of types) {
      if (!canWriteMortgageSensitiveDocument(role, policy.mortgageVisibility, value)) continue;
      const option = doc.createElement('option');
      option.value = value;
      option.textContent = t(es,en);
      select.append(option);
    }
    select.value = selectedType;
    select.id = 'staff-document-type-' + claimId;
    typeLabel.htmlFor = select.id;
    target.append(select);
    const classLabel = line('label', t('Clasificación del documento','Document classification'));
    const classification = doc.createElement('select');
    classification.disabled = state.busy;
    for (const [value,es,en] of [['internal','Uso interno','Internal use'],
      ['customer_shareable','Compartible con el titular','May be shared with the policyholder']]) {
      const option = doc.createElement('option');
      option.value = value;
      option.textContent = t(es,en);
      classification.append(option);
    }
    classification.value = selectedClassification;
    classification.id = 'staff-document-classification-' + claimId;
    classLabel.htmlFor = classification.id;
    target.append(classification);
    button('Revisar metadatos','Review metadata','review',()=>{
      if (!file.files?.length) { file.required = true; file.reportValidity(); return; }
      selectedType = select.value;
      selectedClassification = classification.value;
      return flow.review(file.files[0], selectedType, selectedClassification);
    });
    button('Cerrar registro','Close registration','close',()=>{ editing = false; selectedType = 'other'; selectedClassification = 'internal'; paint(); });
  }
  paint();
  return { get locked() { return flow.view().locked; }, dispose() { disposed = true; flow.dispose(); target.replaceChildren(); } };
}
