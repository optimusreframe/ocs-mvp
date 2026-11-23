export const OFFLINE_CUSTOMER_TABS = Object.freeze([
  ['profile', 'Perfil'],
  ['claims', 'Claims'],
  ['properties', 'Propiedades'],
  ['policies', 'Pólizas'],
  ['mortgages', 'Hipotecas'],
  ['documents', 'Documentos'],
  ['notes', 'Notas'],
  ['activity', 'Actividad'],
]);

const editableTabs = new Set(['properties', 'policies', 'mortgages', 'documents', 'notes']);
const tabCollections = Object.freeze({
  properties: 'properties',
  policies: 'policies',
  mortgages: 'mortgages',
  documents: 'documents',
  notes: 'customerNotes',
});

export function normalizeOfflineCustomerCollections(state) {
  for (const key of ['properties', 'policies', 'mortgages', 'documents', 'customerNotes']) {
    if (!Array.isArray(state[key])) state[key] = [];
  }
  if (!OFFLINE_CUSTOMER_TABS.some(([key]) => key === state.customer360SelectedTab)) state.customer360SelectedTab = 'profile';
  return state;
}

export function offlineCustomerRecords(state, clientId, tab) {
  normalizeOfflineCustomerCollections(state);
  if (tab === 'profile') return state.clients.filter((item) => item.id === clientId);
  const clientClaims = state.claims.filter((item) => item.clientId === clientId);
  if (tab === 'claims') return clientClaims;
  if (tab === 'properties' || tab === 'policies' || tab === 'mortgages' || tab === 'notes') {
    return state[tabCollections[tab]].filter((item) => item.clientId === clientId);
  }
  if (tab === 'documents') {
    const claimIds = new Set(clientClaims.flatMap((item) => [item.id, item.ocsId]));
    return state.documents.filter((item) => item.clientId === clientId || claimIds.has(item.claimId) || claimIds.has(item.relatedClaim));
  }
  if (tab === 'activity') {
    const itemIds = new Set([clientId, ...clientClaims.flatMap((item) => [item.id, item.ocsId])]);
    return state.activity.filter((item) => item.itemId === clientId || itemIds.has(item.itemId) || item.clientId === clientId);
  }
  return [];
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function makeField(labelText, name, value, type = 'text', required = false) {
  const label = element('label', 'field');
  label.append(document.createTextNode(labelText));
  const input = document.createElement(type === 'textarea' ? 'textarea' : 'input');
  if (type !== 'textarea') input.type = type;
  input.name = name;
  input.value = value || '';
  input.required = required;
  input.dataset.customerDossierField = name;
  label.append(input);
  return label;
}

function editorForm(tab, item = {}) {
  const form = element('form', 'offline-customer-editor');
  form.dataset.customerDossierForm = tab;
  form.dataset.recordId = item.id || '';
  const fields = {
    properties: [
      ['Dirección ficticia', 'addressLine1', 'text', true], ['Ciudad', 'city', 'text', true],
      ['Estado', 'region', 'text', true], ['ZIP', 'postalCode', 'text', true], ['Tipo', 'propertyType', 'text', false],
    ],
    policies: [
      ['Aseguradora de muestra', 'carrierName', 'text', true], ['Número ficticio', 'policyNumber', 'text', true],
      ['Vigencia desde', 'effectiveDate', 'date', true], ['Vigencia hasta', 'expirationDate', 'date', false],
    ],
    mortgages: [
      ['Prestamista de muestra', 'lenderName', 'text', true], ['Referencia ficticia', 'loanReference', 'text', false],
      ['Propiedad relacionada', 'propertyAddress', 'text', false], ['Tipo', 'loanType', 'text', false], ['Estado', 'status', 'text', false],
    ],
    documents: [
      ['Nombre ficticio del archivo', 'fileName', 'text', true], ['Tipo de documento', 'documentType', 'text', true],
      ['Claim relacionado (referencia ficticia)', 'relatedClaim', 'text', false], ['Visibilidad', 'visibility', 'text', false],
    ],
    notes: [
      ['Título', 'title', 'text', true], ['Nota interna demo', 'body', 'textarea', true],
    ],
  }[tab] || [];
  const grid = element('div', 'offline-customer-editor-grid');
  for (const [label, name, type, required] of fields) {
    if (tab === 'documents' && name === 'visibility') {
      const wrapper = element('label', 'field'); wrapper.append(document.createTextNode(label));
      const select = document.createElement('select'); select.name = name; select.dataset.customerDossierField = name;
      for (const [value, optionLabel] of [['internal', 'Solo equipo interno'], ['customer', 'Apto portal · sin publicar']]) { const option = document.createElement('option'); option.value = value; option.textContent = optionLabel; select.append(option); }
      select.value = item[name] || 'internal'; wrapper.append(select); grid.append(wrapper);
    } else grid.append(makeField(label, name, item[name], type, required));
  }
  if (tab === 'notes') {
    const visibility = element('label', 'field');
    visibility.append(document.createTextNode('Visibilidad'));
    const select = document.createElement('select'); select.name = 'visibility'; select.dataset.customerDossierField = 'visibility';
    for (const [value, label] of [['internal', 'Solo equipo interno'], ['customer', 'Apto para portal · no publicado']]) {
      const option = document.createElement('option'); option.value = value; option.textContent = label; select.append(option);
    }
    select.value = item.visibility || 'internal'; visibility.append(select); grid.append(visibility);
  }
  const actions = element('div', 'actions');
  const save = element('button', 'btn sm primary', item.id ? 'Guardar cambios' : 'Crear registro'); save.type = 'submit';
  const cancel = element('button', 'btn sm', 'Cancelar'); cancel.type = 'button'; cancel.dataset.customerDossierCancel = '';
  actions.append(save, cancel); form.append(grid, actions); return form;
}

function recordTitle(tab, item) {
  if (tab === 'properties') return item.addressLine1 || 'Propiedad demo';
  if (tab === 'policies') return item.carrierName || 'Póliza demo';
  if (tab === 'mortgages') return item.lenderName || 'Hipoteca demo';
  if (tab === 'notes') return item.title || 'Nota demo';
  if (tab === 'claims') return item.ocsId || item.claimNumber || 'Claim demo';
  if (tab === 'documents') return item.fileName || item.title || 'Documento demo';
  if (tab === 'activity') return item.label || item.type || 'Actividad demo';
  return item.name || 'Cliente demo';
}

function recordDetail(tab, item) {
  if (tab === 'properties') return `${item.city || ''}${item.city && item.region ? ', ' : ''}${item.region || ''} ${item.postalCode || ''} · ${item.propertyType || 'tipo sin definir'} · ${item.status || 'Activa'}`;
  if (tab === 'policies') return `Póliza ficticia ${item.policyNumber || 'sin referencia'} · ${item.effectiveDate || 'sin inicio'} – ${item.expirationDate || 'sin vencimiento'}`;
  if (tab === 'mortgages') return `${item.loanReference || 'Sin referencia'} · ${item.loanType || 'Hipoteca'} · ${item.status || 'Activa'}`;
  if (tab === 'notes') return `${item.visibility === 'customer' ? 'Apta para portal, sin publicar' : 'Solo equipo interno'} · ${item.body || ''}`;
  if (tab === 'claims') return `${item.lossType || ''} · ${item.stage || item.status || ''} · ${item.address || ''}`;
  if (tab === 'documents') return `${item.documentType || 'Metadata'} · ${item.visibility || 'Interno'} · ${item.status || 'Demo'}`;
  if (tab === 'activity') return `${item.actor || 'Demo'} · ${item.at ? new Date(item.at).toLocaleString() : ''}`;
  return `${item.email || 'Sin email demo'} · ${item.phone || 'Sin teléfono demo'}`;
}

export function renderOfflineCustomerDossier(root, { state, onChange, onRequestDelete, onOpenClaims }) {
  normalizeOfflineCustomerCollections(state);
  
  const panel = element('section', 'card offline-customer-dossier');
  panel.setAttribute('aria-labelledby', 'offline-customer-dossier-title');
  const header = element('div', 'cardhead');
  const titleWrap = element('div');
  const title = element('h2', 'cardtitle', 'Expediente Customer 360'); title.id = 'offline-customer-dossier-title';
  const subtitle = element('p', 'cardsub', 'Datos sintéticos persistidos solo en este navegador · API desconectada.');
  titleWrap.append(title, subtitle);
  header.append(titleWrap, element('span', 'pill blue', 'DEMO · localStorage'));
  panel.append(header);

  const chooser = element('label', 'field offline-customer-picker');
  chooser.append(document.createTextNode('Cliente del expediente'));
  const select = document.createElement('select'); select.dataset.customerDossierClient = '';
  if (!state.clients.length) { const option = document.createElement('option'); option.value = ''; option.textContent = 'Crea un cliente para abrir su expediente'; select.append(option); select.disabled = true; }
  for (const client of state.clients) { const option = document.createElement('option'); option.value = client.id; option.textContent = client.name; select.append(option); }
  const selectedClient = state.clients.find((item) => item.id === state.customer360SelectedClientId) || state.clients[0] || null;
  if (selectedClient) { state.customer360SelectedClientId = selectedClient.id; select.value = selectedClient.id; }
  chooser.append(select); panel.append(chooser);

  if (!selectedClient) {
    const empty = element('div', 'empty-state');
    empty.append(element('strong', '', 'Aún no hay un cliente seleccionado.'), element('p', 'smalltxt', 'Crea un cliente desde el formulario de la página para iniciar su expediente ficticio.'));
    panel.append(empty); root.replaceChildren(panel); return panel;
  }

  const tabs = element('div', 'offline-customer-tabs'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Pestañas Customer 360');
  for (const [key, label] of OFFLINE_CUSTOMER_TABS) {
    const tab = element('button', `btn sm${state.customer360SelectedTab === key ? ' primary' : ''}`, label);
    tab.type = 'button'; tab.dataset.customerDossierTab = key; tab.id = `offline-customer-tab-${key}`;
    tab.setAttribute('role', 'tab'); tab.setAttribute('aria-controls', 'offline-customer-tabpanel');
    tab.setAttribute('aria-selected', String(state.customer360SelectedTab === key)); tab.tabIndex = state.customer360SelectedTab === key ? 0 : -1;
    tabs.append(tab);
  }
  panel.append(tabs);
  const content = element('div', 'offline-customer-content'); content.id = 'offline-customer-tabpanel'; content.setAttribute('role', 'tabpanel'); content.setAttribute('aria-labelledby', `offline-customer-tab-${state.customer360SelectedTab}`); content.tabIndex = 0;
  const tab = state.customer360SelectedTab;
  const records = offlineCustomerRecords(state, selectedClient.id, tab);
  if (tab === 'profile') {
    const summary = element('div', 'offline-customer-summary');
    summary.append(element('strong', '', selectedClient.name), element('span', '', selectedClient.email || 'Sin email ficticio'));
    summary.append(element('span', '', `${offlineCustomerRecords(state, selectedClient.id, 'claims').length} claim(s) asociados`));
    const open = element('button', 'btn sm primary', 'Abrir claims vinculados'); open.type = 'button'; open.dataset.customerDossierOpenClaims = '';
    summary.append(open); content.append(summary);
    const hasRelatedData = ['properties', 'policies', 'mortgages', 'documents', 'notes'].some((key) => offlineCustomerRecords(state, selectedClient.id, key).length);
    if (!hasRelatedData) {
      const sample = element('button', 'btn sm', 'Cargar expediente sintético de ejemplo'); sample.type = 'button'; sample.dataset.customerDossierSample = '';
      content.append(sample);
    }
  }
  if (tab === 'documents') {
    content.append(element('p', 'module-note', 'Google Sheets permanece de solo lectura. Puedes crear y editar solo metadata ficticia; no se carga, descarga ni conserva contenido de archivos.'));
  }
  if (tab === 'notes') content.append(element('p', 'module-note', 'Las notas internas no se publican. “Apta para portal” solo etiqueta metadata local; no la comparte con clientes.'));
  if (!records.length) content.append(element('p', 'smalltxt offline-customer-empty', `Aún no hay elementos en ${OFFLINE_CUSTOMER_TABS.find(([key]) => key === tab)?.[1] || 'esta pestaña'}.`));
  for (const item of records) {
    const row = element('article', 'offline-customer-record');
    const copy = element('div', 'offline-customer-record-copy'); copy.append(element('strong', '', recordTitle(tab, item)), element('span', '', recordDetail(tab, item)));
    if (tab === 'notes') copy.append(element('p', 'smalltxt', item.body || ''));
    row.append(copy);
    if (editableTabs.has(tab)) {
      const actions = element('div', 'actions');
      const edit = element('button', 'btn sm', 'Editar'); edit.type = 'button'; edit.dataset.customerDossierEdit = item.id;
      const remove = element('button', 'btn sm danger', 'Eliminar'); remove.type = 'button'; remove.dataset.customerDossierDelete = item.id;
      actions.append(edit, remove); row.append(actions);
    }
    if (tab === 'claims') {
      const open = element('button', 'btn sm', 'Ver cartera'); open.type = 'button'; open.dataset.customerDossierOpenClaims = '';
      row.append(open);
    }
    content.append(row);
    if (state.customer360Editor?.tab === tab && state.customer360Editor?.id === item.id) content.append(editorForm(tab, item));
  }
  if (editableTabs.has(tab)) {
    const create = element('button', 'btn sm primary mt', `＋ Nuevo registro`); create.type = 'button'; create.dataset.customerDossierNew = tab; content.append(create);
    if (state.customer360Editor?.tab === tab && state.customer360Editor?.id === 'new') content.append(editorForm(tab));
  }
  panel.append(content);

  panel.addEventListener('change', (event) => {
    if (!event.target.matches('[data-customer-dossier-client]')) return;
    state.customer360SelectedClientId = event.target.value; state.customer360Editor = null;
    onChange('customer-selected', selectedClient.id);
  });
  panel.addEventListener('keydown', (event) => {
    const current = event.target.closest('[role="tab"][data-customer-dossier-tab]');
    if (!current || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...tabs.querySelectorAll('[role="tab"]')];
    const index = buttons.indexOf(current);
    const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[nextIndex]?.focus(); buttons[nextIndex]?.click();
  });
  panel.addEventListener('click', (event) => {
    const tabButton = event.target.closest('[data-customer-dossier-tab]');
    if (tabButton) { state.customer360SelectedTab = tabButton.dataset.customerDossierTab; state.customer360Editor = null; onChange('tab-changed', state.customer360SelectedClientId); return; }
    if (event.target.closest('[data-customer-dossier-open-claims]')) { onOpenClaims?.(state.customer360SelectedClientId); return; }
    const create = event.target.closest('[data-customer-dossier-new]');
    if (create) { state.customer360Editor = { tab: create.dataset.customerDossierNew, id: 'new' }; onChange('editor-opened', state.customer360SelectedClientId); return; }
    const sample = event.target.closest('[data-customer-dossier-sample]');
    if (sample) {
      const clientId = state.customer360SelectedClientId; const createdAt = new Date().toISOString(); const makeId = () => `C360-${crypto.randomUUID()}`;
      state.properties.unshift({ id: makeId(), clientId, addressLine1: '101 Demo Harbor Lane', city: 'Orlando', region: 'FL', postalCode: '32801', propertyType: 'Residencia · ficticia', status: 'active', createdAt, updatedAt: createdAt });
      state.policies.unshift({ id: makeId(), clientId, carrierName: 'Demo Coastal Carrier', policyNumber: 'POL-SAMPLE-001', effectiveDate: '2026-01-01', expirationDate: '2027-01-01', status: 'active', createdAt, updatedAt: createdAt });
      state.mortgages.unshift({ id: makeId(), clientId, lenderName: 'Demo Home Lending', loanReference: 'MTG-SAMPLE-001', propertyAddress: '101 Demo Harbor Lane', loanType: 'Fija · demo', status: 'active', createdAt, updatedAt: createdAt });
      state.documents.unshift({ id: makeId(), clientId, fileName: 'Policy sample · metadata solamente', documentType: 'Policy', visibility: 'internal', status: 'Demo · sin archivo', createdAt, updatedAt: createdAt });
      state.customerNotes.unshift({ id: makeId(), clientId, title: 'Nota interna de ejemplo', body: 'Contenido ficticio para recorrer Customer 360.', visibility: 'internal', classification: 'internal', createdAt, updatedAt: createdAt });
      state.activity.unshift({ id: makeId(), type: 'customer360-sample', label: 'Se agregó un expediente sintético de Customer 360', itemId: clientId, clientId, actor: 'Demo', at: createdAt });
      onChange('sample-created', clientId); return;
    }
    const edit = event.target.closest('[data-customer-dossier-edit]');
    if (edit) { state.customer360Editor = { tab, id: edit.dataset.customerDossierEdit }; onChange('editor-opened', state.customer360SelectedClientId); return; }
    const cancel = event.target.closest('[data-customer-dossier-cancel]');
    if (cancel) { state.customer360Editor = null; onChange('editor-cancelled', state.customer360SelectedClientId); return; }
    const remove = event.target.closest('[data-customer-dossier-delete]');
    if (remove) {
      const collection = state[tabCollections[tab]]; const target = collection.find((row) => row.id === remove.dataset.customerDossierDelete);
      if (target) onRequestDelete?.(tab, target, () => { state[tabCollections[tab]] = collection.filter((row) => row.id !== target.id); state.customer360Editor = null; onChange('record-deleted', state.customer360SelectedClientId, target); });
    }
  });
  panel.addEventListener('submit', (event) => {
    const form = event.target.closest('[data-customer-dossier-form]'); if (!form) return;
    event.preventDefault();
    if (!form.reportValidity()) return;
    const collectionKey = tabCollections[tab]; const collection = state[collectionKey];
    const existing = collection.find((item) => item.id === form.dataset.recordId) || null;
    const value = Object.fromEntries(new FormData(form).entries());
    const saved = { ...existing, ...value, id: existing?.id || `C360-${crypto.randomUUID()}`, clientId: state.customer360SelectedClientId, createdAt: existing?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() };
    if (tab === 'notes') saved.classification = 'internal';
    if (existing) collection[collection.indexOf(existing)] = saved; else collection.unshift(saved);
    state.customer360Editor = null; onChange(existing ? 'record-updated' : 'record-created', state.customer360SelectedClientId, saved);
  });
  root.replaceChildren(panel);
  return panel;
}
