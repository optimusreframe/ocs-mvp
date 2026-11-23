const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
const STATUSES = [['', 'Todos'], ['metadata_only', 'Solo metadatos'], ['quarantined', 'En cuarentena'], ['available_internal', 'Disponible interno'], ['archived', 'Archivado']];
const CLASSIFICATIONS = [['', 'Todas'], ['internal', 'Interno'], ['customer_shareable', 'Compartible con cliente'], ['restricted', 'Restringido']];

export function createStaffDocumentLibrary({ client, onAuthError = () => {}, onOpenClaim = () => {}, getContext = () => '' } = {}) {
  if (!client || typeof client.readDocuments !== 'function' || typeof client.capabilities !== 'function') throw new TypeError('The authenticated document workspace is required.');
  const state = { capabilities: [], query: '', status: '', classification: '', page: null, loading: false, error: '', notice: '', generation: 0, contextKey: null };
  let container;

  function currentContext() { try { return getContext() ?? ''; } catch { return ''; } }
  function discardForContextChange(message = 'Cambió la agencia, el rol o la sesión; se descartaron los documentos anteriores.') {
    state.generation++; state.contextKey = currentContext(); state.capabilities = []; state.query = ''; state.status = ''; state.classification = ''; state.page = null; state.loading = false; state.error = ''; state.notice = message;
  }

  function redactDeniedDocumentRead(message = 'El permiso para consultar documentos ya no está disponible; se ocultaron los metadatos cargados.') {
    state.generation++; state.capabilities = state.capabilities.filter(capability => capability !== 'documents.read');
    state.page = null; state.loading = false; state.error = message; state.notice = '';
  }

  function render() {
    if (!container) return;
    if (state.contextKey !== null && state.contextKey !== currentContext()) discardForContextChange();
    container.replaceChildren();
    
    const root = el('section', 'staff-document-library'); root.setAttribute('aria-label', 'Biblioteca autenticada de documentos');
    root.append(el('p', 'staff-document-note', 'Metadatos de documentos de la agencia con permisos del servidor. Esta vista no descarga archivos ni cambia clasificación o visibilidad.'));
    if (state.notice) { const notice = el('p', 'staff-document-status', state.notice); notice.setAttribute('role', 'status'); root.append(notice); }
    if (state.error) { const error = el('p', 'staff-document-error', state.error); error.setAttribute('role', 'alert'); root.append(error); }
    if (!state.capabilities.includes('documents.read')) {
      root.append(el('p', 'staff-document-note', 'Tu rol no tiene permiso para consultar documentos en esta agencia.'));
      const retry = el('button', 'btn', state.loading ? 'Verificando permisos…' : 'Volver a verificar permisos'); retry.type = 'button'; retry.disabled = state.loading; retry.addEventListener('click', () => void mount(container)); root.append(retry);
      container.append(root); return;
    }
    const filters = el('form', 'staff-document-filters'); filters.setAttribute('role', 'search'); filters.setAttribute('aria-label', 'Buscar y filtrar documentos');
    const qLabel = el('label', 'staff-document-query', 'Buscar documentos'); const query = el('input'); query.type = 'search'; query.name = 'q'; query.maxLength = 100; query.value = state.query; query.setAttribute('aria-label', 'Buscar documentos'); qLabel.append(query); filters.append(qLabel);
    const statusLabel = el('label', '', 'Estado de archivo'); const status = el('select'); status.name = 'status'; status.setAttribute('aria-label', 'Filtrar documentos por estado'); for (const [value, label] of STATUSES) { const option = el('option', '', label); option.value = value; option.selected = value === state.status; status.append(option); } statusLabel.append(status); filters.append(statusLabel);
    const classLabel = el('label', '', 'Clasificación'); const classification = el('select'); classification.name = 'classification'; classification.setAttribute('aria-label', 'Filtrar documentos por clasificación'); for (const [value, label] of CLASSIFICATIONS) { const option = el('option', '', label); option.value = value; option.selected = value === state.classification; classification.append(option); } classLabel.append(classification); filters.append(classLabel);
    const apply = el('button', 'btn primary', 'Aplicar filtros'); apply.type = 'submit'; apply.disabled = state.loading; filters.append(apply);
    filters.addEventListener('submit', event => { event.preventDefault(); state.query = query.value.trim(); state.status = status.value; state.classification = classification.value; state.page = null; state.notice = ''; void load(); }); root.append(filters);
    const list = el('div', 'staff-document-list'); list.setAttribute('aria-live', 'polite'); list.setAttribute('aria-busy', String(state.loading));
    if (state.loading && !state.page) list.append(el('p', 'staff-document-status', 'Cargando metadatos autorizados…'));
    else if (state.error && !state.page) list.append(el('p', 'staff-document-error', state.error));
    else if (!state.page?.items.length) list.append(el('p', 'staff-document-status', state.query || state.status || state.classification ? 'No hay documentos que coincidan con estos filtros.' : 'No hay documentos visibles para este rol.'));
    else for (const item of state.page.items) list.append(renderItem(item));
    root.append(list);
    if (state.page?.nextCursor) { const pager = el('div', 'staff-document-pager'); const more = el('button', 'btn', state.loading ? 'Cargando…' : 'Cargar más documentos'); more.type = 'button'; more.disabled = state.loading; more.addEventListener('click', () => void load(state.page.nextCursor)); pager.append(more); root.append(pager); }
    const refresh = el('button', 'btn', state.loading ? 'Actualizando…' : 'Actualizar documentos'); refresh.type = 'button'; refresh.disabled = state.loading; refresh.addEventListener('click', () => { state.page = null; state.notice = ''; void mount(container); }); root.append(refresh);
    container.append(root);
  }

  function renderItem(item) {
    const row = el('article', 'staff-document-item');
    const identity = el('div', 'staff-document-meta'); identity.append(el('h3', '', item.fileName)); identity.append(el('p', '', `${item.documentType} · ${item.mediaType}${item.byteSize === null ? '' : ` · ${formatBytes(item.byteSize)}`}`));
    if (item.templateSource) identity.append(el('small', '', `Generado desde ${item.templateSource.name} · plantilla v${item.templateSource.version}`));
    const stateMeta = el('div', 'staff-document-meta'); stateMeta.append(el('p', '', `Estado: ${item.status} · escaneo: ${item.scanStatus}`)); stateMeta.append(el('p', '', `Clasificación: ${item.classification} · ${item.visibility === 'customer' ? 'Visible al cliente' : 'Interno'}`)); stateMeta.append(el('small', '', `Versión ${item.version} · ${new Date(item.updatedAt).toLocaleDateString()}`));
    const related = el('div', 'staff-document-meta');
    if (item.claimId && state.capabilities.includes('claims.read')) { const claim = el('button', 'staff-document-ref', `Claim ${item.claimReference || item.claimId.slice(0, 8)}`); claim.type = 'button'; claim.addEventListener('click', () => onOpenClaim(item.claimId)); related.append(claim); }
    else related.append(el('p', '', item.clientReference));
    related.append(el('small', '', `Actualizado ${new Date(item.updatedAt).toLocaleString()}`));
    const actions = el('div', 'staff-document-actions'); const noFile = item.status === 'metadata_only' || item.scanStatus === 'not_uploaded' || item.byteSize === null; const metadata = el('span', 'smalltxt', noFile ? 'Sin archivo recibido · solo metadatos' : 'Vista de metadatos · sin descarga aquí'); metadata.setAttribute('aria-label', noFile ? 'Indicador: sin archivo recibido; solo metadatos; no hay descarga disponible' : 'Indicador: vista de metadatos; esta biblioteca no ofrece descarga'); metadata.dataset.documentLibraryActionIndicator = noFile ? 'no-file' : 'metadata-only'; actions.append(metadata);
    row.append(identity, stateMeta, related, actions); return row;
  }

  function formatBytes(value) { if (value < 1024) return `${value} B`; if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`; return `${(value / 1024 / 1024).toFixed(1)} MB`; }
  async function load(cursor = null) {
    if (state.contextKey !== currentContext()) { discardForContextChange(); render(); return; }
    if (!state.capabilities.includes('documents.read') || state.loading) return;
    const generation = ++state.generation; const requestContext = state.contextKey; const append = Boolean(cursor); const prior = append ? state.page : null;
    state.loading = true; state.error = ''; render();
    try {
      const page = await client.readDocuments({ q: state.query, status: state.status, classification: state.classification, cursor, limit: 25 });
      if (generation !== state.generation) return;
      if (requestContext !== currentContext() || requestContext !== state.contextKey) { discardForContextChange(); render(); return; }
      state.page = append ? { items: [...prior.items, ...page.items], nextCursor: page.nextCursor } : page;
    } catch (error) {
      if (generation !== state.generation) return;
      if (requestContext !== currentContext() || requestContext !== state.contextKey) { discardForContextChange(); render(); return; }
      if (error.status === 401 || error.status === 403) {
        redactDeniedDocumentRead(error.message || 'El permiso para consultar documentos ya no está disponible; se ocultaron los metadatos cargados.');
        render(); if (error.status === 401) onAuthError(error); return;
      }
      state.error = error.message || 'No se pudieron cargar los metadatos de documentos.';
      if (!append) state.page = null;
    } finally { if (generation === state.generation) { state.loading = false; render(); } }
  }

  async function mount(target) {
    if (!target?.append) throw new TypeError('A mount element is required.');
    const nextContext = currentContext();
    if (state.contextKey !== null && state.contextKey !== nextContext) discardForContextChange();
    if (container && container !== target) container.replaceChildren();
    container = target; state.contextKey = nextContext; state.generation++; const mountGeneration = state.generation; state.capabilities = []; state.page = null; state.loading = true; state.error = ''; render();
    try {
      const capabilities = await client.capabilities();
      if (mountGeneration !== state.generation) return;
      if (nextContext !== currentContext() || nextContext !== state.contextKey) { discardForContextChange(); render(); return; }
      state.capabilities = Array.isArray(capabilities) ? capabilities : []; state.loading = false;
      if (!state.capabilities.includes('documents.read')) { state.page = null; render(); return; }
      await load();
    } catch (error) {
      if (mountGeneration !== state.generation) return;
      if (nextContext !== currentContext() || nextContext !== state.contextKey) { discardForContextChange(); render(); return; }
      state.loading = false; state.page = null; state.error = error.message || 'No se pudieron verificar permisos de documentos.'; render(); if (error.status === 401) onAuthError(error);
    }
  }

  return Object.freeze({ mount, refresh() { state.page = null; return container ? mount(container) : Promise.resolve(); }, dispose() { state.generation++; state.capabilities = []; state.page = null; state.loading = false; container?.replaceChildren(); container = null; } });
}
