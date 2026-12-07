// Publication changes portal visibility for one linked policyholder. It never sends a message.
function operation(record) {
  if (record.documentType === 'generated_template') return null;
  if (record.visibility === 'customer' && record.policyholderId) return 'internal';
  if (record.visibility === 'internal' && !record.policyholderId && record.classification === 'customer_shareable'
    && record.scanStatus === 'clean' && record.status === 'available_internal') return 'customer';
  return null;
}

const required = ['claims.read', 'documents.read', 'documents.publish', 'clients.read'];
export function mountStaffEntryDocumentPublication({ target, client, row, claimId, clientId, role, capabilities,
  current, refresh, t, onSessionExpired }) {
  const visibility = operation(row);
  if (!visibility || !required.every(key => capabilities?.includes(key))) return;
  const doc = target.ownerDocument;
  const controls = doc.createElement('div');
  const message = doc.createElement('span');
  message.setAttribute('role', 'status');
  target.append(controls, message);
  let disposed = false;
  let busy = false;
  const active = () => !disposed && current();
  function button(parent, label, handler) {
    const node = doc.createElement('button');
    node.type = 'button';
    node.textContent = label;
    parent.append(node);
    node.addEventListener('click', async () => {
      if (busy || !active() || !controls.contains(node)) return;
      busy = true;
      node.disabled = true;
      try { await handler(); }
      catch (error) {
        if (!active()) return;
        controls.replaceChildren();
        if (error?.status === 401) { onSessionExpired(); return; }
        message.textContent = t('Consulta el estado actual del documento antes de continuar.', 'Check the current document status before continuing.');
        button(controls, t('Consultar documento', 'Check document'), refresh);
      } finally { busy = false; node.disabled = false; }
    });
    return node;
  }
  async function scope() {
    const policy = await client.readCapabilitiesSnapshot();
    if (!active() || policy.role !== role || !required.every(key => policy.capabilities.includes(key))) throw Error('Scope changed');
    const claim = await client.readClaimDocumentContext(claimId, clientId);
    if (!active() || claim.claimId !== claimId || claim.clientId !== clientId) throw Error('Claim changed');
    return claim;
  }
  async function verifiedDocument() {
    const record = await client.readClaimDocument(claimId, row.id);
    if (!active() || record.claimId !== claimId || record.id !== row.id || record.version !== row.version
      || record.visibilityRevision !== row.visibilityRevision || record.policyholderId !== row.policyholderId
      || operation(record) !== visibility) throw Error('Document changed');
    return record;
  }
  function start() {
    controls.replaceChildren();
    message.textContent = '';
    button(controls, visibility === 'customer' ? t('Configurar acceso al portal', 'Manage portal access')
      : t('Quitar acceso al portal', 'Remove portal access'), open);
  }
  async function open() {
    const claim = await scope();
    await verifiedDocument();
    controls.replaceChildren();
    const recipients = new Set();
    const pages = new Set();
    const select = doc.createElement('select');
    select.setAttribute('aria-label', t('Titular del expediente', 'Claim policyholder'));
    async function holders(cursor) {
      if (pages.has(cursor)) throw Error('Repeated page');
      pages.add(cursor);
      const page = await client.readPolicyholders(clientId, {status:'active', cursor, limit:100});
      const latest = await scope();
      if (latest.version !== claim.version) throw Error('Claim changed');
      for (const person of page.items) {
        if (person.status !== 'active' || !latest.policyholderIds.includes(person.id) || recipients.has(person.id)) continue;
        recipients.add(person.id);
        const option = doc.createElement('option');
        option.textContent = person.displayName;
        option.value = person.id;
        select.append(option);
      }
      if (page.nextCursor && recipients.size < latest.policyholderIds.length) {
        const more = button(controls, t('Más titulares', 'More policyholders'), async () => { more.remove(); await holders(page.nextCursor); });
      }
      message.textContent = recipients.size ? '' : t('Sin titulares activos vinculados en las páginas consultadas.', 'No active linked policyholders on the pages checked.');
    }
    if (visibility === 'customer') {
      const placeholder = doc.createElement('option');
      placeholder.textContent = t('Selecciona un titular', 'Select a policyholder');
      placeholder.value = '';
      select.append(placeholder);
      controls.append(select);
      await holders(null);
    }
    if (!active()) return;
    button(controls, visibility === 'customer' ? t('Confirmar acceso del titular', 'Confirm policyholder access')
      : t('Confirmar retirada de acceso', 'Confirm access removal'), async () => {
      const person = visibility === 'customer' ? select.value : row.policyholderId;
      if (visibility === 'customer' && !recipients.has(person)) {
        message.textContent = t('Selecciona un titular activo.', 'Select an active policyholder.');
        return;
      }
      const latest = await scope();
      if (latest.version !== claim.version || (visibility === 'customer' && !latest.policyholderIds.includes(person))) throw Error('Recipient changed');
      const record = await verifiedDocument();
      if (!active()) return;
      await client.setClaimDocumentPublication(claimId, record, {visibility, policyholderId:person, confirmed:true});
      if (active()) await refresh();
    });
    button(controls, t('Cancelar', 'Cancel'), start);
  }
  start();
  return {dispose() { disposed = true; controls.remove(); message.remove(); }};
}
