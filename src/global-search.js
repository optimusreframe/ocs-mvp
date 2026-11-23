export const normalizeGlobalSearchQuery = (value) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, 100);

export function globalSearchContextKey({ actor = '', agencyId = '', role = '', clientRead = '', claimRead = '', documentRead = '' } = {}) {
  return [actor, agencyId, role, clientRead, claimRead, documentRead].join('|');
}

const safeClient = (item) => item && typeof item.id === 'string' && typeof item.displayName === 'string'
  ? { id: item.id, displayName: item.displayName, status: item.status === 'archived' ? 'archived' : 'active' }
  : null;

const safeClaim = (item) => item && typeof item.id === 'string' && typeof item.clientId === 'string'
  ? {
    id: item.id,
    clientId: item.clientId,
    clientName: String(item.clientName ?? ''),
    claimNumber: String(item.claimNumber ?? ''),
    propertyId: item.propertyId ?? null,
    policyId: item.policyId ?? null,
    policyholderIds: Array.isArray(item.policyholderIds) ? item.policyholderIds.filter((id) => typeof id === 'string') : [],
    lossType: String(item.lossType ?? ''),
    lossDate: String(item.lossDate ?? ''),
    region: String(item.region ?? ''),
    stage: String(item.stage ?? ''),
    status: item.status === 'closed' ? 'closed' : 'open',
    assigneeMembershipId: item.assigneeMembershipId ?? null,
    version: Number.isInteger(item.version) ? item.version : 1,
    createdAt: String(item.createdAt ?? ''),
  }
  : null;

const safeDocument = (item) => item && typeof item.id === 'string' && typeof item.fileName === 'string'
  ? {
    id: item.id,
    claimId: typeof item.claimId === 'string' ? item.claimId : '',
    claimReference: String(item.claimReference ?? ''),
    clientReference: String(item.clientReference ?? ''),
    fileName: item.fileName,
    documentType: String(item.documentType ?? ''),
    classification: String(item.classification ?? ''),
    status: String(item.status ?? ''),
  }
  : null;

function createElement(documentRef, tag, className, text) {
  const element = documentRef.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function createGlobalSearchController({
  input,
  panel,
  documentRef = globalThis.document,
  search,
  getContext,
  onSelect,
  language = () => 'es',
  debounceMs = 180,
  setTimer = globalThis.setTimeout,
  clearTimer = globalThis.clearTimeout,
} = {}) {
  if (!input || !panel || !documentRef || typeof search !== 'function' || typeof getContext !== 'function' || typeof onSelect !== 'function') {
    throw new TypeError('Global search requires input, panel, document, search, context and selection adapters.');
  }

  let requestSequence = 0;
  let timer = null;
  let currentResults = [];
  const isEnglish = () => String(language()).toLowerCase().startsWith('en');
  const text = (spanish, english) => isEnglish() ? english : spanish;

  input.setAttribute('aria-controls', panel.id || 'globalSearchResults');
  input.setAttribute('aria-expanded', 'false');
  panel.setAttribute('role', 'region');
  panel.setAttribute('aria-label', text('Resultados de búsqueda global · demo local', 'Global search results · local demo'));
  panel.setAttribute('aria-live', 'polite');
  panel.hidden = true;

  const close = ({ invalidate = true } = {}) => {
    if (timer !== null) clearTimer(timer);
    timer = null;
    if (invalidate) requestSequence += 1;
    currentResults = [];
    panel.hidden = true;
    panel.replaceChildren();
    input.setAttribute('aria-expanded', 'false');
  };
  const isCurrentResponse = (sequence, context, query) => {
    if (sequence !== requestSequence) return false;
    if (context !== getContext()) { close(); return false; }
    return query === normalizeGlobalSearchQuery(input.value);
  };

  const status = (message, role = 'status') => {
    panel.replaceChildren();
    const note = createElement(documentRef, 'p', `global-search-status${role === 'alert' ? ' is-error' : ''}`, message);
    note.setAttribute('role', role);
    panel.append(note);
    panel.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  };

  const render = ({ query, clients = [], claims = [], documents = [], notice = '' }) => {
    panel.replaceChildren();
    currentResults = [];
    for (const [kind, label, records] of [
      ['client', text('Clientes', 'Clients'), clients.map(safeClient).filter(Boolean).slice(0, 3)],
      ['claim', text('Claims', 'Claims'), claims.map(safeClaim).filter(Boolean).slice(0, 3)],
      ['document', text('Documentos', 'Documents'), documents.map(safeDocument).filter(Boolean).slice(0, 3)],
    ]) {
      if (!records.length) continue;
      const group = createElement(documentRef, 'div', 'global-search-group');
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', label);
      const heading = createElement(documentRef, 'h2', 'global-search-group-title', label);
      heading.setAttribute('role', 'presentation');
      group.append(heading);
      for (const record of records) {
        const option = createElement(documentRef, 'button', 'global-search-result');
        option.type = 'button';
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', 'false');
        option.dataset.globalSearchKind = kind;
        option.dataset.globalSearchId = record.id;
        const primaryText = kind === 'client'
          ? record.displayName
          : kind === 'claim'
            ? `${record.claimNumber || 'Claim'} · ${record.clientName || text('Cliente', 'Client')}`
            : record.fileName;
        const detailText = kind === 'client'
          ? `${text('Perfil de cliente', 'Client profile')} · ${record.status === 'archived' ? text('Archivado', 'Archived') : text('Activo', 'Active')}`
          : kind === 'claim'
            ? `${record.lossType} · ${record.region} · ${record.stage}`
            : `${record.claimReference || record.clientReference} · ${record.documentType} · ${record.status}`;
        const primary = createElement(documentRef, 'strong', 'global-search-result-title', primaryText);
        const detail = createElement(documentRef, 'span', 'global-search-result-detail', detailText);
        const source = createElement(documentRef, 'span', 'global-search-result-source', 'API local · DEMO');
        option.append(primary, detail, source);
        group.append(option);
        currentResults.push({ kind, record });
      }
      panel.append(group);
    }
    if (notice) {
      const note = createElement(documentRef, 'p', 'global-search-status', notice);
      note.setAttribute('role', 'status');
      panel.append(note);
    }
    if (!currentResults.length && !notice) {
      const note = createElement(documentRef, 'p', 'global-search-status', `${text('Sin resultados para', 'No results for')} “${query}”.`);
      note.setAttribute('role', 'status');
      panel.append(note);
    }
    panel.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  };

  const searchNow = async () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
    const query = normalizeGlobalSearchQuery(input.value);
    if (query.length < 2) { close(); return; }
    const sequence = ++requestSequence;
    const context = getContext();
    status(text('Buscando clientes y claims con permisos actuales…', 'Searching clients and claims with current permissions…'));
    try {
      const result = await search(query, context);
      if (!isCurrentResponse(sequence, context, query)) return;
      render({ query, ...result });
    } catch {
      if (!isCurrentResponse(sequence, context, query)) return;
      currentResults = [];
      status(text('No se pudo completar la búsqueda. Verifica el acceso y vuelve a intentar.', 'Search could not be completed. Check access and try again.'), 'alert');
    }
  };

  const onInput = () => {
    if (timer !== null) clearTimer(timer);
    const query = normalizeGlobalSearchQuery(input.value);
    if (query.length < 2) { close(); return; }
    status(text('Preparando búsqueda…', 'Preparing search…'));
    timer = setTimer(() => { timer = null; void searchNow(); }, debounceMs);
  };
  const selectResult = (result) => {
    if (!result) return;
    close();
    onSelect(result.kind, result.record);
  };
  const onKeydown = (event) => {
    if (event.key === 'Escape' && !panel.hidden) { event.preventDefault(); event.stopImmediatePropagation?.(); close(); input.focus?.(); return; }
    if (['ArrowDown', 'ArrowUp'].includes(event.key) && !panel.hidden) {
      event.preventDefault();
      const options = [...(panel.querySelectorAll?.('.global-search-result') || [])];
      if (!options.length) return;
      const current = event.target?.closest?.('.global-search-result');
      const index = options.indexOf(current);
      const next = index < 0
        ? (event.key === 'ArrowDown' ? 0 : options.length - 1)
        : Math.max(0, Math.min(options.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
      options[next]?.focus();
      return;
    }
    if (event.key === 'Enter' && !panel.hidden && currentResults.length) {
      event.preventDefault(); event.stopImmediatePropagation?.();
      const focusedOption = event.target?.closest?.('.global-search-result');
      const focusedResult = focusedOption
        ? currentResults.find((item) => item.kind === focusedOption.dataset.globalSearchKind && item.record.id === focusedOption.dataset.globalSearchId)
        : null;
      selectResult(focusedResult || currentResults[0]);
      return;
    }
    if (event.key === 'Enter' && normalizeGlobalSearchQuery(input.value).length >= 2) {
      event.preventDefault(); event.stopImmediatePropagation?.();
      void searchNow().then(() => { if (!panel.hidden && currentResults.length) selectResult(currentResults[0]); });
    }
  };
  const onPanelClick = (event) => {
    const target = event.target?.closest?.('[data-global-search-kind][data-global-search-id]');
    if (!target) return;
    const result = currentResults.find((item) => item.kind === target.dataset.globalSearchKind && item.record.id === target.dataset.globalSearchId);
    if (result) { event.preventDefault(); selectResult(result); }
  };
  const onDocumentClick = (event) => {
    if (panel.hidden || panel.contains?.(event.target) || input === event.target || input.contains?.(event.target)) return;
    close();
  };
  input.addEventListener('input', onInput);
  input.addEventListener('keydown', onKeydown, true);
  panel.addEventListener('keydown', onKeydown);
  panel.addEventListener('click', onPanelClick);
  documentRef.addEventListener('click', onDocumentClick, true);

  return {
    close,
    invalidate: () => close(),
    searchNow,
    dispose() {
      close();
      input.removeEventListener('input', onInput);
      input.removeEventListener('keydown', onKeydown, true);
      panel.removeEventListener('keydown', onKeydown);
      panel.removeEventListener('click', onPanelClick);
      documentRef.removeEventListener('click', onDocumentClick, true);
    },
  };
}
