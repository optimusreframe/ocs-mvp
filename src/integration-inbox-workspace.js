import { integrationInboxContextKey } from './integration-inbox-context.js';
export { integrationInboxContextKey } from './integration-inbox-context.js';

const PROVIDERS = Object.freeze([
  ['gmail', 'Gmail'], ['google_sheets', 'Google Sheets'], ['vonage', 'Vonage'], ['whatsapp', 'WhatsApp'],
]);
const PROVIDER_EVENTS = Object.freeze({
  gmail: ['gmail.message.received'],
  google_sheets: ['google_sheets.snapshot.available'],
  vonage: ['vonage.call.recorded', 'vonage.message.received'],
  whatsapp: ['whatsapp.message.received'],
});
const UNMATCHED_EMAIL_FIXTURES = Object.freeze([
  'email-demo-citizens-maria', 'email-demo-robert-diaz', 'email-demo-tower-hill-david', 'email-demo-new-lead-form',
]);
// Metadata-only synthetic fixtures. No entry contains file bytes.
const EMAIL_ATTACHMENT_FIXTURES = Object.freeze({
  'email-demo-citizens-maria': Object.freeze({ category: 'policy_documents', fileName: 'policy-demo.pdf', mediaType: 'application/pdf', sizeBytes: 184320 }),
  'email-demo-robert-diaz': Object.freeze({ category: 'estimates', fileName: 'estimate-demo.pdf', mediaType: 'application/pdf', sizeBytes: 256000 }),
  'email-demo-tower-hill-david': Object.freeze({ category: 'photos', fileName: 'photo-demo.jpg', mediaType: 'image/jpeg', sizeBytes: 512000 }),
  'email-demo-new-lead-form': Object.freeze({ category: 'correspondence', fileName: 'correspondence-demo.pdf', mediaType: 'application/pdf', sizeBytes: 65536 }),
});
const STATUSES = Object.freeze([
  ['all', 'Todos los estados'], ['received', 'Recibido'], ['needs_review', 'Revisión pendiente'],
  ['associated', 'Asociado'], ['drafted', 'Borrador creado'], ['ignored', 'Ignorado'],
]);
const STATUS_LABELS = Object.freeze(Object.fromEntries(STATUSES.filter(([key]) => key !== 'all')));
const EVENT_LABELS = Object.freeze({
  'gmail.message.received': 'Email recibido',
  'google_sheets.snapshot.available': 'Instantánea de Sheets disponible',
  'vonage.call.recorded': 'Registro de llamada',
  'vonage.message.received': 'Mensaje de Vonage recibido',
  'whatsapp.message.received': 'Mensaje de WhatsApp recibido',
});

export function integrationInboxProviderLabel(provider) {
  return PROVIDERS.find(([key]) => key === provider)?.[1] || 'Proveedor desconocido';
}

export function integrationInboxStatusLabel(status) {
  return STATUS_LABELS[status] || 'Estado desconocido';
}

export function integrationInboxEventLabel(eventType) {
  return EVENT_LABELS[eventType] || 'Evento sintético';
}

export function unmatchedEmailNextStep(event) {
  if (!event) return 'receive';
  if (event.status === 'received') return 'triage';
  if (event.status === 'needs_review' && (event.candidateClaimIds || []).length === 0) return 'draft';
  if (event.status === 'drafted') return 'complete';
  return 'skip';
}

export function integrationInboxQuery({ status = 'all', provider = 'all', demoSourceMessageId = null, cursor = null, limit = 25 } = {}) {
  const query = new URLSearchParams({ limit: String(limit) });
  if (status !== 'all') query.set('status', status);
  if (provider !== 'all') query.set('provider', provider);
  if (demoSourceMessageId) query.set('demoSourceMessageId', demoSourceMessageId);
  if (cursor) query.set('cursor', cursor);
  return query.toString();
}

export function integrationInboxClaimSearchQuery({ query, cursor = null, limit = 25 } = {}) {
  const normalized = String(query || '').trim();
  if (normalized.length < 2 || normalized.length > 100) throw new TypeError('Claim search requires 2 to 100 characters.');
  const params = new URLSearchParams({ q: normalized, sort: 'client_asc', limit: String(Math.max(1, Math.min(25, Number(limit) || 25))) });
  if (cursor) params.set('cursor', cursor);
  return params.toString();
}

export function mergeIntegrationInboxClaimSearchResults(existing = [], incoming = [], append = false) {
  const items = append ? [...existing] : [];
  const seen = new Set(items.map(item => item?.id).filter(Boolean));
  for (const item of incoming) if (item?.id && !seen.has(item.id)) { items.push(item); seen.add(item.id); }
  return items;
}

export function integrationInboxClaimSearchIsCurrent({ request, activeRequest, query, activeQuery, actor, activeActor, stateActor, canManage, canReview, accessDenied, hasEvent } = {}) {
  return request === activeRequest && String(query || '').trim() === String(activeQuery || '').trim()
    && actor === activeActor && stateActor === activeActor && canManage === true && canReview === true
    && accessDenied !== true && hasEvent === true;
}

export function clearIntegrationInboxRecords(state, nextActor = '') {
  state.request++; state.draftRequest++; state.mutationRequest++;
  state.actor = nextActor;
  state.query = '';
  state.connections = []; state.events = []; state.drafts = []; state.claims = []; state.cursor = null; state.draftCursor = null;
  state.reviewCandidates.clear(); state.resolveClaims.clear(); state.claimSearches?.clear(); state.error = ''; state.message = ''; state.loaded = false;
  state.preparedEmailApprovals?.clear();
  state.loading = false; state.eventsMoreLoading = false; state.draftsMoreLoading = false; state.claimsLoading = false; state.busy = '';
  state.accessDenied = false;
  state.readErrors = {};
}

export function integrationInboxAccessDenied(error) {
  return [401, 403, 404].includes(error?.status);
}

export function integrationInboxReadFailure(error) {
  return integrationInboxAccessDenied(error)
    ? Object.freeze({ kind: 'access_denied', message: 'El servidor negó el acceso; se borraron los datos de esta vista.' })
    : Object.freeze({ kind: 'retryable', message: 'No se pudo cargar este panel. Los demás paneles disponibles siguen utilizables; vuelve a intentar la carga.' });
}

export function reconcileIntegrationInboxReadResults({ current = {}, results, append = false, refreshDrafts = true } = {}) {
  const names = ['connections', 'events', 'drafts', 'claims'];
  if (!Array.isArray(results) || results.length !== names.length || results.some(result => !result || !['fulfilled', 'rejected'].includes(result.status))) {
    throw new TypeError('Integration inbox read results are invalid.');
  }
  const denied = results.find(result => result.status === 'rejected' && integrationInboxReadFailure(result.reason).kind === 'access_denied');
  if (denied) return Object.freeze({ accessDenied: true, error: integrationInboxReadFailure(denied.reason).message });
  const next = {
    accessDenied: false,
    connections: current.connections || [],
    events: current.events || [],
    drafts: current.drafts || [],
    claims: current.claims || [],
    cursor: current.cursor || null,
    draftCursor: current.draftCursor || null,
    readErrors: { ...(current.readErrors || {}) },
  };
  for (let index = 0; index < results.length; index += 1) {
    const name = names[index]; const result = results[index];
    if (name === 'drafts' && !refreshDrafts) continue;
    if (result.status === 'rejected') {
      next.readErrors[name] = integrationInboxReadFailure(result.reason).message;
      if (name === 'connections') next.connections = [];
      else if (name === 'events' && !append) { next.events = []; next.cursor = null; }
      else if (name === 'drafts') { next.drafts = []; next.draftCursor = null; }
      else if (name === 'claims') next.claims = [];
      continue;
    }
    delete next.readErrors[name];
    const page = result.value;
    if (!page || typeof page !== 'object' || Array.isArray(page)) throw new TypeError(`Integration inbox ${name} page is invalid.`);
    if (name === 'connections') next.connections = Array.isArray(page.items) ? page.items : [];
    else if (name === 'events') {
      const incoming = Array.isArray(page.items) ? page.items : [];
      next.events = append ? [...next.events, ...incoming.filter(item => !next.events.some(existing => existing.id === item?.id))] : incoming;
      next.cursor = typeof page.nextCursor === 'string' && page.nextCursor ? page.nextCursor : null;
    } else if (name === 'drafts' && refreshDrafts) {
      next.drafts = Array.isArray(page.items) ? page.items : [];
      next.draftCursor = typeof page.nextCursor === 'string' && page.nextCursor ? page.nextCursor : null;
    } else if (name === 'claims') next.claims = Array.isArray(page.items) ? page.items : [];
  }
  return next;
}

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const requestKey = () => globalThis.crypto?.randomUUID?.() || `ocs-local-${Date.now()}-${Math.random().toString(16).slice(2)}`;
const option = (value, label, selected = false) => {
  const node = el('option', '', label);
  node.value = value;
  node.selected = selected;
  return node;
};

async function sha256(text) {
  if (!globalThis.crypto?.subtle) throw new Error('El navegador no permite generar fingerprints locales.');
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
}

export function createIntegrationInboxWorkspace({ root, fetchImpl, actor = () => '', canManage = () => false, canReview = () => false, canOpenEmailFixture = () => false, openEmailFixture = () => false, canOpenEmailIntakeDraft = () => false, hasEmailIntakeDraft = () => false, openEmailIntakeDraft = null, prepareEmailClassification = null, openEmailClassificationApproval = null } = {}) {
  if (!root || typeof fetchImpl !== 'function') throw new TypeError('Inbox root and local API fetch function are required.');
  const state = {
    actor: '', connections: [], events: [], drafts: [], claims: [], cursor: null, draftCursor: null, status: 'all', provider: 'all', query: '',
    loading: false, eventsMoreLoading: false, draftsMoreLoading: false, claimsLoading: false, busy: '', error: '', message: '', loaded: false, accessDenied: false, readErrors: {},
    request: 0, draftRequest: 0, mutationRequest: 0, reviewCandidates: new Map(), resolveClaims: new Map(), claimSearches: new Map(),
    preparedEmailApprovals: new Map(),
  };

  const clearActorData = nextActor => {
    clearIntegrationInboxRecords(state, nextActor);
  };

  async function api(path, options = {}) {
    const response = await fetchImpl(path, options);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) { const error = new Error(body.detail || body.message || `La API local respondió ${response.status}.`); error.status = response.status; throw error; }
    return body;
  }

  function beginMutation() {
    const currentActor=actor();const request=++state.mutationRequest;
    return {isCurrent:()=>request===state.mutationRequest&&currentActor===actor()&&state.actor===currentActor&&canManage()&&!state.accessDenied};
  }

  async function load({ append = false, refreshDrafts = !append } = {}) {
    const currentActor = actor();
    if (!currentActor || !canManage()) {
      clearActorData(currentActor || '');
      state.accessDenied = Boolean(currentActor && !canManage());
      state.loaded = true;
      render();
      return;
    }
    if (state.actor !== currentActor) clearActorData(currentActor);
    if (refreshDrafts) { state.draftRequest++; state.draftsMoreLoading = false; }
    const request = ++state.request;
    const currentCursor = append ? state.cursor : null;
    state.loading = !append; state.eventsMoreLoading = append; state.error = ''; state.message = '';
    render();
    try {
      const results = await Promise.allSettled([
        api('/v1/agency/integration-connections'),
        api(`/v1/agency/integration-inbox?${integrationInboxQuery({ status: state.status, provider: state.provider, cursor: currentCursor })}`),
        refreshDrafts ? api('/v1/agency/integration-inbox/drafts?limit=25') : Promise.resolve({ items: state.drafts, nextCursor: state.draftCursor }),
        state.claims.length ? Promise.resolve({ items: state.claims }) : api('/v1/claims?limit=100&sort=client_asc'),
      ]);
      if (request !== state.request || currentActor !== actor()) return;
      const reconciled = reconcileIntegrationInboxReadResults({
        current: state, results, append, refreshDrafts,
      });
      if (reconciled.accessDenied) {
        clearActorData(currentActor);
        state.error = reconciled.error;
        state.accessDenied = true;
        state.loaded = true;
        render();
        return;
      }
      for (const key of ['connections', 'events', 'drafts', 'claims', 'cursor', 'draftCursor', 'readErrors']) state[key] = reconciled[key];
      state.loaded = true;
    } catch (error) {
      if (request === state.request && currentActor === actor()) {
        clearActorData(currentActor);
        state.error = integrationInboxReadFailure(error).message;
        state.accessDenied = integrationInboxAccessDenied(error);
        state.loaded = true;
        render();
      }
    } finally {
      if (request === state.request && currentActor === actor()) {
        state.loading = false; state.eventsMoreLoading = false; render();
      }
    }
  }

  const selectField = (labelText, name, values, selected, { multiple = false } = {}) => {
    const label = el('label', 'integration-inbox-field');
    label.append(document.createTextNode(labelText));
    const select = el('select', 'filter'); select.name = name;
    if (multiple) { select.multiple = true; select.size = Math.max(3, Math.min(values.length, 5)); }
    for (const [value, text] of values) select.append(option(value, text, multiple ? selected.includes(value) : value === selected));
    label.append(select);
    return { label, select };
  };

  const getEventCandidates = event => state.reviewCandidates.get(event.id) || event.candidateClaimIds || [];

  function render() {
    root.replaceChildren();
    const heading = el('div', 'integration-inbox-heading');
    const titleGroup = el('div');
    const title = el('h2', 'cardtitle', 'Inbox de integraciones');
    title.id = 'integration-inbox-title';
    const note = el('p', 'smalltxt', 'Solo metadatos sintéticos. Conexiones desconectadas; nada se envía a servicios reales. Google Sheets permanece en solo lectura.');
    titleGroup.append(title, note); heading.append(titleGroup);
    const refresh = el('button', 'btn sm', state.loading ? 'Actualizando…' : 'Actualizar');
    refresh.type = 'button'; refresh.dataset.inboxAction = 'refresh'; refresh.disabled = state.loading || state.eventsMoreLoading || state.draftsMoreLoading || !canManage();
    heading.append(refresh); root.append(heading);

    if (state.accessDenied || !canManage()) {
      const denied = el('p', 'module-note', state.accessDenied && canManage()
        ? 'El servidor negó el acceso. Los eventos, claims y borradores almacenados en esta vista se borraron; verifica permisos y vuelve a intentar.'
        : 'Este inbox y la propuesta de conexiones están disponibles solo para Admin. No se consultaron eventos.');
      denied.setAttribute('role', 'status'); root.append(denied);
      if (state.accessDenied && canManage()) {
        const retry = el('button', 'btn sm', 'Volver a verificar permisos'); retry.type = 'button'; retry.dataset.inboxAction = 'refresh'; root.append(retry);
      }
      return;
    }
    if (!state.loaded && state.loading) {
      const loading = el('div', 'integration-inbox-loading', 'Cargando conexiones y eventos sintéticos…');
      loading.setAttribute('role', 'status'); loading.setAttribute('aria-busy', 'true'); root.append(loading); return;
    }
    if (state.error) {
      const error = el('p', 'error smalltxt', `No se pudo actualizar el inbox: ${state.error}`); error.setAttribute('role', 'alert'); root.append(error);
      const retry = el('button', 'btn sm', 'Reintentar'); retry.type = 'button'; retry.dataset.inboxAction = 'refresh'; root.append(retry);
    }
    const failedPanels = Object.entries(state.readErrors);
    if (failedPanels.length) {
      const panelLabels = { connections: 'conexiones', events: 'eventos', drafts: 'borradores', claims: 'claims' };
      const partial = el('p', 'error smalltxt', `Hay paneles sin actualizar: ${failedPanels.map(([panel]) => panelLabels[panel] || 'datos').join(', ')}.`);
      partial.setAttribute('role', 'status'); root.append(partial);
    }

    const connectionCard = el('section', 'integration-inbox-connections');
    connectionCard.setAttribute('aria-labelledby', 'integration-inbox-connections-title');
    const connectionTitle = el('h3', 'cardtitle', 'Conexiones de demostración'); connectionTitle.id = 'integration-inbox-connections-title'; connectionCard.append(connectionTitle);
    const createForm = el('form', 'integration-inbox-create'); createForm.dataset.inboxCreateForm = '';
    const providerField = selectField('Proveedor', 'provider', PROVIDERS, 'gmail');
    const propose = el('button', 'btn sm primary', state.busy === 'connection' ? 'Guardando propuesta…' : 'Proponer conexión desconectada');
    propose.type = 'submit'; propose.disabled = Boolean(state.busy); createForm.append(providerField.label, propose);
    const connectionNote = el('p', 'smalltxt', 'Crear solo registra metadata local en estado desconectado. No habilita acceso ni guarda credenciales.');
    connectionCard.append(createForm, connectionNote);
    const connectionList = el('div', 'integration-inbox-connection-list');
    if (state.readErrors.connections) { const error = el('p', 'error smalltxt', state.readErrors.connections); error.setAttribute('role', 'alert'); connectionList.append(error); }
    if (!state.connections.length && state.loaded && !state.readErrors.connections) connectionList.append(el('p', 'smalltxt', 'Aún no hay propuestas de conexión para esta agencia.'));
    for (const connection of state.connections) {
      const card = el('article', 'integration-inbox-connection');
      const info = el('div'); info.append(el('strong', '', integrationInboxProviderLabel(connection.provider)), el('small', 'smalltxt', `Desconectada · ${connection.accessMode === 'read_only' ? 'solo lectura' : 'entrada para revisión'} · versión ${connection.version}`));
      const demo = el('span', 'pill blue', 'Demo sintética'); card.append(info, demo);
      if (connection.status === 'disconnected') {
        const simulate = el('button', 'btn sm', state.busy === connection.id ? 'Creando fixture…' : 'Añadir evento sintético');
        simulate.type = 'button'; simulate.dataset.inboxAction = 'simulate'; simulate.dataset.connectionId = connection.id; simulate.dataset.provider = connection.provider; simulate.disabled = Boolean(state.busy);
        card.append(simulate);
        if (connection.provider === 'gmail' && canReview()) {
          const unmatched = el('button', 'btn sm', state.busy === `unmatched:${connection.id}` ? 'Clasificando…' : 'Simular email sin coincidencia');
          unmatched.type = 'button'; unmatched.dataset.inboxAction = 'unmatched-email'; unmatched.dataset.connectionId = connection.id; unmatched.disabled = Boolean(state.busy);
          unmatched.setAttribute('aria-label', 'Simular email sintético sin cliente coincidente y crear borrador de clasificación');
          card.append(unmatched);
        }
      }
      connectionList.append(card);
    }
    connectionCard.append(connectionList); root.append(connectionCard);

    const filters = el('div', 'integration-inbox-filters');
    const status = selectField('Estado', 'status', STATUSES, state.status);
    const provider = selectField('Proveedor', 'providerFilter', [['all', 'Todos'], ...PROVIDERS], state.provider);
    const searchLabel = el('label', 'integration-inbox-field'); searchLabel.append(document.createTextNode('Buscar por tipo o referencia técnica'));
    const search = el('input', 'filter'); search.type = 'search'; search.name = 'query'; search.value = state.query; search.placeholder = 'Ej. gmail.message.received'; searchLabel.append(search);
    filters.append(status.label, provider.label, searchLabel); root.append(filters);

    const searchQuery = state.query.trim().toLowerCase();
    const filtered = state.events.filter(event => {
      if (searchQuery && !`${event.id} ${event.provider} ${event.eventType} ${event.status}`.toLowerCase().includes(searchQuery)) return false;
      return true;
    });
    const count = el('p', 'smalltxt integration-inbox-count', `${filtered.length} evento${filtered.length === 1 ? '' : 's'} en esta página · ${state.events.length} cargados`); root.append(count);
    const eventList = el('div', 'integration-inbox-event-list');
    if (state.readErrors.events) { const error = el('p', 'error smalltxt', state.readErrors.events); error.setAttribute('role', 'alert'); eventList.append(error); }
    if (!filtered.length && state.loaded && !state.loading && !state.readErrors.events) {
      const empty = el('div', 'integration-inbox-empty'); empty.setAttribute('role', 'status');
      empty.append(el('strong', '', state.query ? 'Sin coincidencias' : 'Inbox vacío'), el('p', 'smalltxt', state.query ? 'Prueba otro término o cambia los filtros.' : 'No hay eventos para este filtro. Puedes crear un fixture sintético desde una conexión desconectada.'));
      eventList.append(empty);
    }
    for (const event of filtered) eventList.append(renderEvent(event));
    root.append(eventList);
    if (state.cursor) {
      const more = el('button', 'btn sm', state.eventsMoreLoading ? 'Cargando…' : 'Cargar más eventos'); more.type = 'button'; more.dataset.inboxAction = 'more'; more.disabled = state.eventsMoreLoading || state.loading; root.append(more);
    }
    const drafts = el('section', 'integration-inbox-drafts');
    drafts.setAttribute('aria-labelledby', 'integration-inbox-drafts-title');
    const draftsTitle = el('h3', 'cardtitle', `Borradores de clasificación · ${state.drafts.length}`); draftsTitle.id = 'integration-inbox-drafts-title'; drafts.append(draftsTitle);
    if (state.readErrors.drafts) { const error = el('p', 'error smalltxt', state.readErrors.drafts); error.setAttribute('role', 'alert'); drafts.append(error); }
    if (!state.drafts.length && state.loaded && !state.readErrors.drafts) drafts.append(el('p', 'smalltxt', 'No hay borradores de clasificación pendientes.'));
    for (const draft of state.drafts) {
      const row = el('article', 'integration-inbox-draft');
      const statusLabel = ({ pending_classification: 'Pendiente de clasificación', submitted_for_review: 'Enviado a revisión', applied: 'Aplicado', rejected: 'Rechazado' })[draft.status] || 'Estado desconocido';
      const details = el('div'); details.append(el('strong', '', 'Borrador sin datos de cliente'), el('small', 'smalltxt', `${statusLabel} · creado ${new Date(draft.createdAt).toLocaleString()} · evento ${draft.eventId.slice(0, 8)} · versión ${draft.version}`)); row.append(details);
      const sourceEvent = state.events.find(event => event.id === draft.eventId);
      if (sourceEvent?.demoSourceMessageId && canOpenEmailFixture() && typeof openEmailFixture === 'function') {
        const openEmail = el('button', 'btn sm', 'Abrir email sintético');
        openEmail.type = 'button'; openEmail.dataset.inboxAction = 'open-email'; openEmail.dataset.sourceMessageId = sourceEvent.demoSourceMessageId;
        openEmail.setAttribute('aria-label', `Abrir email sintético del borrador ${sourceEvent.demoSourceMessageId}`);
        row.append(openEmail);
        if (draft.status === 'pending_classification' && canOpenEmailIntakeDraft() && typeof openEmailIntakeDraft === 'function') {
          const intake = el('button', 'btn sm', hasEmailIntakeDraft(sourceEvent.demoSourceMessageId) ? 'Abrir intake cliente + claim' : 'Crear borrador cliente + claim');
          intake.type = 'button'; intake.dataset.inboxAction = 'open-email-intake'; intake.dataset.sourceMessageId = sourceEvent.demoSourceMessageId; intake.disabled = Boolean(state.busy); row.append(intake);
        }
      }
      if (['pending_classification', 'submitted_for_review'].includes(draft.status) && canReview()) {
        const reject = el('button', 'btn sm', state.busy === draft.id ? 'Cerrando…' : 'Rechazar borrador vacío');
        reject.type = 'button'; reject.dataset.inboxAction = 'reject-draft'; reject.dataset.draftId = draft.id; reject.disabled = Boolean(state.busy); row.append(reject);
      }
      drafts.append(row);
    }
    if (state.draftCursor) { const moreDrafts = el('button', 'btn sm', state.draftsMoreLoading ? 'Cargando…' : 'Cargar más borradores'); moreDrafts.type = 'button'; moreDrafts.dataset.inboxAction = 'more-drafts'; moreDrafts.disabled = state.draftsMoreLoading; drafts.append(moreDrafts); }
    root.append(drafts);
    if (state.message) { const message = el('p', 'smalltxt success', state.message); message.setAttribute('role', 'status'); root.append(message); }
  }

  function renderEvent(event) {
    const card = el('article', 'integration-inbox-event');
    card.dataset.eventId = event.id;
    const header = el('div', 'integration-inbox-event-head');
    const title = el('div'); title.append(el('strong', '', integrationInboxEventLabel(event.eventType)), el('small', 'smalltxt', `${integrationInboxProviderLabel(event.provider)} · recibido ${new Date(event.receivedAt).toLocaleString()}`));
    const status = el('span', `pill ${event.status === 'needs_review' ? 'amber' : event.status === 'associated' ? 'green' : ''}`, integrationInboxStatusLabel(event.status));
    header.append(title, status); card.append(header);
    const meta = el('div', 'integration-inbox-meta');
    meta.append(el('span', '', `Referencia ${event.id.slice(0, 8)} · versión ${event.version}`), el('span', '', event.demoSourceMessageId ? `Fixture de email: ${event.demoSourceMessageId}` : 'Sintético · sin contenido ni adjuntos'));
    card.append(meta);
    if (event.demoSourceMessageId && canOpenEmailFixture() && typeof openEmailFixture === 'function') {
      const openEmail = el('button', 'btn sm', 'Abrir email sintético');
      openEmail.type = 'button'; openEmail.dataset.inboxAction = 'open-email'; openEmail.dataset.sourceMessageId = event.demoSourceMessageId;
      openEmail.setAttribute('aria-label', `Abrir el email sintético ${event.demoSourceMessageId}`);
      card.append(openEmail);
    }
    if (event.demoSourceMessageId && EMAIL_ATTACHMENT_FIXTURES[event.demoSourceMessageId] && canManage()) {
      const attachment = el('button', 'btn sm', state.busy === `attachment:${event.demoSourceMessageId}` ? 'Evaluando policy…' : 'Simular intake de adjunto');
      attachment.type = 'button'; attachment.dataset.inboxAction = 'attachment-intake'; attachment.dataset.sourceMessageId = event.demoSourceMessageId;
      attachment.disabled = Boolean(state.busy); attachment.setAttribute('aria-label', `Evaluar metadatos del adjunto ficticio ${event.demoSourceMessageId}`);
      card.append(attachment);
    }
    if (event.status === 'received') {
      const review = el('form', 'integration-inbox-review'); review.dataset.inboxTriageForm = event.id;
      const current = getEventCandidates(event);
      const lookup = state.claimSearches.get(event.id) || { query: '', items: [], cursor: null, loading: false, error: '' };
      const choicesById = new Map([...state.claims.slice(0, 100), ...lookup.items].map(claim => [claim.id, claim]));
      for (const id of current) if (!choicesById.has(id)) choicesById.set(id, { id, claimNumber: id.slice(0, 8), clientName: 'Candidato previamente seleccionado' });
      const choices = [...choicesById.values()].map(claim => [claim.id, `${claim.claimNumber || claim.id.slice(0, 8)} · ${claim.clientName || 'Cliente demo'}`]);
      const lookupLabel = el('label', 'integration-inbox-field'); lookupLabel.append(document.createTextNode('Buscar claims por cliente, número o referencia'));
      const lookupInput = el('input', 'filter'); lookupInput.type = 'search'; lookupInput.name = `claimLookup-${event.id}`; lookupInput.value = lookup.query; lookupInput.minLength = 2; lookupInput.maxLength = 100; lookupInput.dataset.inboxClaimSearch = event.id; lookupInput.autocomplete = 'off';
      lookupInput.addEventListener('keydown', keyEvent => { if (keyEvent.key === 'Enter') { keyEvent.preventDefault(); void searchClaims(event.id); } });
      lookupLabel.append(lookupInput);
      const lookupButton = el('button', 'btn sm', lookup.loading ? 'Buscando…' : 'Buscar claims'); lookupButton.type = 'button'; lookupButton.dataset.inboxAction = 'search-claims'; lookupButton.dataset.eventId = event.id; lookupButton.disabled = lookup.loading || !canReview();
      const field = selectField('Claims candidatos para revisión (opcional)', 'candidateClaimIds', choices, current, { multiple: true });
      const hint = el('small', 'smalltxt', `Selecciona hasta 20 claims sintéticos; solo serán candidatos y no se asociarán. Cargados para esta revisión: ${choices.length}.`);
      const submit = el('button', 'btn sm primary', state.busy === event.id ? 'Guardando…' : 'Enviar a revisión humana'); submit.type = 'submit'; submit.disabled = Boolean(state.busy) || !canReview();
      review.append(lookupLabel, lookupButton);
      if (state.readErrors.claims) {
        const claimsError = el('small', 'error', 'No se cargó la lista inicial de claims. Puedes buscarlos por término o actualizar el inbox.');
        claimsError.setAttribute('role', 'status'); review.append(claimsError);
      }
      if (lookup.error) { const lookupError = el('small', 'error', lookup.error); lookupError.setAttribute('role', 'alert'); review.append(lookupError); }
      if (lookup.loadedQuery && lookup.loadedQuery === String(lookup.query || '').trim()) {
        const searchStatus = el('small', 'smalltxt', lookup.items.length
          ? `${lookup.items.length} resultado${lookup.items.length === 1 ? '' : 's'} de búsqueda cargado${lookup.items.length === 1 ? '' : 's'}; puedes combinarlo${lookup.items.length === 1 ? '' : 's'} con los claims iniciales.`
          : 'La búsqueda no encontró coincidencias. Cambia el término o elige entre los claims iniciales.');
        searchStatus.setAttribute('role', 'status'); review.append(searchStatus);
      }
      review.append(field.label, hint);
      if (lookup.cursor && lookup.loadedQuery === String(lookup.query || '').trim()) { const moreClaims = el('button', 'btn sm', lookup.loading ? 'Cargando…' : 'Más resultados'); moreClaims.type = 'button'; moreClaims.dataset.inboxAction = 'more-claims'; moreClaims.dataset.eventId = event.id; moreClaims.disabled = lookup.loading; review.append(moreClaims); }
      review.append(submit); card.append(review);
    } else if (event.status === 'needs_review') {
      const candidateIds = event.candidateClaimIds || [];
      const lookupItems = state.claimSearches.get(event.id)?.items || [];
      const knownClaims = new Map([...state.claims, ...lookupItems].map(claim => [claim.id, claim]));
      const choices = candidateIds.map(id => { const claim = knownClaims.get(id) || { id, claimNumber: id.slice(0, 8), clientName: 'Candidato seleccionado' }; return [id, `${claim.claimNumber || id.slice(0, 8)} · ${claim.clientName || 'Cliente demo'}`]; });
      const resolve = el('div', 'integration-inbox-resolve');
      const selected = state.resolveClaims.get(event.id) || '';
      const field = selectField('Claim para asociación', `claim-${event.id}`, [['', 'Elige un claim candidato'], ...choices], selected);
      field.select.dataset.inboxResolveClaim = event.id;
      resolve.append(field.label);
      const associate = el('button', 'btn sm primary', state.busy === event.id ? 'Procesando…' : 'Asociar claim'); associate.type = 'button'; associate.dataset.inboxAction = 'resolve'; associate.dataset.decision = 'associate_claim'; associate.dataset.eventId = event.id; associate.disabled = Boolean(state.busy) || !selected || !canReview(); resolve.append(associate);
      for (const [decision, text] of [['create_draft', 'Crear borrador pendiente'], ['ignore', 'Ignorar evento']]) {
        const button = el('button', 'btn sm', text); button.type = 'button'; button.dataset.inboxAction = 'resolve'; button.dataset.decision = decision; button.dataset.eventId = event.id; button.disabled = Boolean(state.busy) || !canReview(); resolve.append(button);
      }
      card.append(resolve);
      const candidateLabels = choices.map(([, label]) => label);
      card.append(el('small', 'smalltxt', `Candidatos revisados: ${candidateLabels.length ? candidateLabels.join('; ') : 'ninguno'}`));
    } else {
      const result = event.status === 'associated' ? 'Asociación local guardada' : event.status === 'drafted' ? 'Borrador de clasificación pendiente' : 'Evento cerrado por revisión humana';
      card.append(el('p', 'smalltxt', `${result}. No hubo envío ni procesamiento externo.`));
      if (event.status === 'drafted' && event.demoSourceMessageId && canReview()) {
        const linkedDraft = state.drafts.find(draft => draft.eventId === event.id);
        const approvalId = linkedDraft?.approvalId || state.preparedEmailApprovals.get(event.demoSourceMessageId) || '';
        const hasIntake = Boolean(canOpenEmailIntakeDraft() && hasEmailIntakeDraft(event.demoSourceMessageId));
        if (linkedDraft?.status === 'pending_classification' && hasIntake) {
          card.append(el('small', 'smalltxt', 'Este email ya tiene un borrador local de cliente + claim; no se prepara otra ruta de clasificación en paralelo.'));
        } else if (linkedDraft?.status === 'pending_classification' && approvalId) {
          card.append(el('small', 'smalltxt', 'Propuesta local preparada; requiere claim y envío a revisión en Aprobaciones.'));
          const open = el('button', 'btn sm', 'Abrir esta propuesta'); open.type = 'button'; open.dataset.inboxAction = 'open-email-approval'; open.dataset.approvalId = approvalId; open.disabled = Boolean(state.busy); card.append(open);
        } else if (linkedDraft?.status === 'pending_classification') {
          const prepare = el('button', 'btn sm primary', 'Preparar propuesta de clasificación');
          prepare.type = 'button'; prepare.dataset.inboxAction = 'prepare-classification'; prepare.dataset.eventId = event.id;
          prepare.disabled = Boolean(state.busy); prepare.setAttribute('aria-label', `Preparar propuesta para ${event.demoSourceMessageId}; no la envía`);
          card.append(prepare);
        } else if (linkedDraft?.status === 'submitted_for_review') {
          card.append(el('small', 'smalltxt', 'Propuesta enviada a revisión humana.'));
          if (approvalId) { const open = el('button', 'btn sm', 'Abrir esta revisión'); open.type = 'button'; open.dataset.inboxAction = 'open-email-approval'; open.dataset.approvalId = approvalId; card.append(open); }
        } else if (linkedDraft?.status === 'applied') {
          card.append(el('small', 'smalltxt', 'La asociación local fue aplicada.'));
        } else if (linkedDraft?.status === 'rejected') {
          card.append(el('small', 'smalltxt', 'La clasificación fue rechazada; el registro se conserva.'));
        }
      }
    }
    return card;
  }

  async function createProposal(provider) {
    const mutation=beginMutation();if(!mutation.isCurrent())return;
    state.busy = 'connection'; state.error = ''; state.message = ''; render();
    try {
      await api('/v1/agency/integration-connections', { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': requestKey() }, body: JSON.stringify({ provider }) });
      if(!mutation.isCurrent())return;
      state.message = 'Propuesta guardada localmente y permanece desconectada.';
      await load();
    } catch (error) { if(mutation.isCurrent())state.error = error.message; }
    finally { if(mutation.isCurrent()){state.busy = ''; render()} }
  }

  async function simulate(connectionId, provider) {
    const eventType = PROVIDER_EVENTS[provider]?.[0];
    const connection = state.connections.find(item => item.id === connectionId);
    if (!eventType || !connection || connection.status !== 'disconnected') return;
    const mutation=beginMutation();if(!mutation.isCurrent())return;
    state.busy = connectionId; state.error = ''; state.message = ''; render();
    try {
      const nonce = requestKey();
      const [sourceEventKey, payloadDigest] = await Promise.all([sha256(`ocs-synthetic-source:${nonce}`), sha256(`ocs-synthetic-payload-fingerprint:${nonce}`)]);
      if(!mutation.isCurrent())return;
      await api(`/v1/agency/integration-connections/${encodeURIComponent(connectionId)}/demo-events`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': requestKey() },
        body: JSON.stringify({ sourceEventKey, payloadDigest, eventType, occurredAt: new Date().toISOString() }),
      });
      if(!mutation.isCurrent())return;
      state.message = 'Evento sintético agregado al inbox. No contiene mensaje ni adjunto.';
      state.status = 'all'; state.provider = 'all';
      await load();
    } catch (error) { if(mutation.isCurrent())state.error = error.message; }
    finally { if(mutation.isCurrent()){state.busy = ''; render()} }
  }

  async function simulateUnmatchedEmail(connectionId) {
    const connection = state.connections.find(item => item.id === connectionId);
    if (!connection || connection.provider !== 'gmail' || connection.status !== 'disconnected' || !canReview()) return;
    const mutation = beginMutation(); if (!mutation.isCurrent()) return;
    const busyKey = `unmatched:${connectionId}`;
    state.busy = busyKey; state.error = ''; state.message = ''; render();
    try {
      let sourceMessageId = null;
      let currentEvent = null;
      for (const fixtureId of UNMATCHED_EMAIL_FIXTURES) {
        const priorPage = await api(`/v1/agency/integration-inbox?${integrationInboxQuery({ provider: 'gmail', demoSourceMessageId: fixtureId, limit: 1 })}`);
        if (!mutation.isCurrent()) return;
        const prior = priorPage.items?.[0] || null;
        const nextStep = unmatchedEmailNextStep(prior);
        if (nextStep === 'complete' || nextStep === 'skip') continue;
        const association = await api(`/v1/email-matches/${encodeURIComponent(fixtureId)}`);
        if (!mutation.isCurrent()) return;
        if (!association.claimId) { sourceMessageId = fixtureId; currentEvent = prior || null; break; }
      }
      if (!sourceMessageId) {
        state.message = 'No queda un email sintético sin asociación disponible. Restablece la demo para repetir el flujo.';
        return;
      }
      if (!currentEvent) {
        const [sourceEventKey, payloadDigest] = await Promise.all([
          sha256(`ocs-synthetic-unmatched-email:${connectionId}:${sourceMessageId}`),
          sha256(`ocs-synthetic-unmatched-email-fingerprint:${connectionId}:${sourceMessageId}`),
        ]);
        if (!mutation.isCurrent()) return;
        currentEvent = await api(`/v1/agency/integration-connections/${encodeURIComponent(connectionId)}/demo-events`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': requestKey() },
          body: JSON.stringify({ sourceEventKey, payloadDigest, eventType: 'gmail.message.received', occurredAt: new Date().toISOString(), demoSourceMessageId: sourceMessageId }),
        });
      }
      if (!mutation.isCurrent()) return;
      let nextStep = unmatchedEmailNextStep(currentEvent);
      if (nextStep === 'triage') {
        currentEvent = await api(`/v1/agency/integration-inbox/${encodeURIComponent(currentEvent.id)}/triage`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'if-match': `"${currentEvent.version}"`, 'idempotency-key': requestKey() },
          body: JSON.stringify({ candidateClaimIds: [] }),
        });
        if (!mutation.isCurrent()) return;
        nextStep = unmatchedEmailNextStep(currentEvent);
      }
      if (nextStep === 'draft') {
        currentEvent = await api(`/v1/agency/integration-inbox/${encodeURIComponent(currentEvent.id)}/resolve`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'if-match': `"${currentEvent.version}"`, 'idempotency-key': requestKey() },
          body: JSON.stringify({ decision: 'create_draft' }),
        });
        if (!mutation.isCurrent()) return;
        nextStep = unmatchedEmailNextStep(currentEvent);
      }
      if (nextStep !== 'complete') throw new Error('La fixture no está en un estado de clasificación reanudable.');
      state.status = 'all'; state.provider = 'all';
      await load();
      if (mutation.isCurrent()) state.message = 'Email sintético sin coincidencia: se creó un borrador vacío pendiente de clasificación. No se guardó contenido ni se contactó un servicio externo.';
    } catch (error) {
      if (mutation.isCurrent()) { const detail = error.message; await load(); if (mutation.isCurrent()) state.error = `No se completó el flujo demo del email: ${detail}. Actualiza el inbox para revisar el último paso guardado.`; }
    } finally { if (mutation.isCurrent()) { state.busy = ''; render(); } }
  }

  async function triage(form) {
    if (state.busy || !canReview()) return;
    const eventId = form.dataset.inboxTriageForm;
    const event = state.events.find(item => item.id === eventId);
    if (!event || event.status !== 'received') return;
    const selected = [...form.elements.candidateClaimIds.selectedOptions].map(item => item.value).slice(0, 20);
    if (form.elements.candidateClaimIds.selectedOptions.length > 20) { state.error = 'Selecciona como máximo 20 claims candidatos.'; render(); return; }
    const mutation=beginMutation();if(!mutation.isCurrent())return;
    state.reviewCandidates.set(eventId, selected); state.busy = eventId; state.error = ''; state.message = ''; render();
    try {
      await api(`/v1/agency/integration-inbox/${encodeURIComponent(eventId)}/triage`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'if-match': `"${event.version}"`, 'idempotency-key': requestKey() },
        body: JSON.stringify({ candidateClaimIds: selected }),
      });
      if(!mutation.isCurrent())return;
      state.message = 'Evento enviado a revisión humana; no se asoció automáticamente.';
      await load();
    } catch (error) { if(mutation.isCurrent()){state.error = error.message;await load()} }
    finally { if(mutation.isCurrent()){state.busy = ''; render()} }
  }

  async function searchClaims(eventId, { append = false } = {}) {
    if (!canManage() || !canReview() || state.accessDenied) return;
    const event = state.events.find(item => item.id === eventId);
    if (!event || event.status !== 'received') return;
    const lookup = state.claimSearches.get(eventId) || { query: '', items: [], cursor: null, loading: false, error: '', request: 0 };
    const query = String(lookup.query || '').trim();
    if (query.length < 2 || query.length > 100) {
      lookup.error = 'Escribe entre 2 y 100 caracteres para buscar.';
      state.claimSearches.set(eventId, lookup); render(); return;
    }
    lookup.request = (lookup.request || 0) + 1;
    const request = lookup.request; const currentActor = actor(); const continueCurrentSearch = append && lookup.loadedQuery === query; const cursor = continueCurrentSearch ? lookup.cursor : null;
    const isCurrent = () => integrationInboxClaimSearchIsCurrent({
      request, activeRequest: lookup.request, query, activeQuery: lookup.query, actor: currentActor, activeActor: actor(), stateActor: state.actor,
      canManage: canManage(), canReview: canReview(), accessDenied: state.accessDenied,
      hasEvent: state.events.some(item => item.id === eventId && item.status === 'received'),
    });
    lookup.loading = true; lookup.error = ''; state.claimSearches.set(eventId, lookup); render();
    try {
      const page = await api(`/v1/claims?${integrationInboxClaimSearchQuery({ query, cursor, limit: 25 })}`);
      if (!isCurrent()) return;
      lookup.items = mergeIntegrationInboxClaimSearchResults(lookup.items, page.items || [], continueCurrentSearch);
      lookup.cursor = page.nextCursor || null; lookup.loadedQuery = query;
    } catch (error) {
      if (!isCurrent()) return;
      if (integrationInboxAccessDenied(error)) {
        lookup.request++;
        clearActorData(currentActor); state.accessDenied = true; state.loaded = true;
        state.error = 'El servidor negó el acceso a los claims; se borró el inbox almacenado en esta vista.';
        render();
      } else lookup.error = error.message;
    } finally {
      if (isCurrent()) { lookup.loading = false; state.claimSearches.set(eventId, lookup); render(); }
      else if (state.claimSearches.get(eventId) === lookup && lookup.request === request) { lookup.loading = false; state.claimSearches.set(eventId, lookup); render(); }
    }
  }

  async function resolve(eventId, decision) {
    if (state.busy || !canReview()) return;
    const event = state.events.find(item => item.id === eventId);
    if (!event || event.status !== 'needs_review') return;
    const claimId = state.resolveClaims.get(eventId) || '';
    if (decision === 'associate_claim' && !event.candidateClaimIds.includes(claimId)) return;
    if (decision === 'ignore' && !globalThis.confirm('¿Marcar este evento sintético como ignorado?')) return;
    if (decision === 'create_draft' && !globalThis.confirm('¿Crear un borrador vacío pendiente de clasificación humana? No contendrá email, adjunto ni datos de contacto.')) return;
    const mutation=beginMutation();if(!mutation.isCurrent())return;
    state.busy = eventId; state.error = ''; state.message = ''; render();
    try {
      const body = { decision, ...(decision === 'associate_claim' ? { claimId } : {}) };
      await api(`/v1/agency/integration-inbox/${encodeURIComponent(eventId)}/resolve`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'if-match': `"${event.version}"`, 'idempotency-key': requestKey() }, body: JSON.stringify(body),
      });
      if(!mutation.isCurrent())return;
      state.message = decision === 'associate_claim' ? 'Asociación guardada para este tenant.' : decision === 'create_draft' ? 'Borrador vacío creado como pendiente de clasificación.' : 'Evento marcado como ignorado.';
      await load();
    } catch (error) { if(mutation.isCurrent()){state.error = error.message;await load()} }
    finally { if(mutation.isCurrent()){state.busy = ''; render()} }
  }

  async function rejectDraft(draftId) {
    if (state.busy || !canReview()) return;
    const draft = state.drafts.find(item => item.id === draftId);
    if (!draft || !['pending_classification', 'submitted_for_review'].includes(draft.status)) return;
    if (!globalThis.confirm('¿Rechazar este borrador vacío? Se conservará el registro de auditoría; no se eliminará ningún evento ni se enviarán datos.')) return;
    const mutation=beginMutation();if(!mutation.isCurrent())return;
    state.busy = draftId; state.error = ''; state.message = ''; render();
    try {
      await api(`/v1/agency/integration-inbox/drafts/${encodeURIComponent(draftId)}/reject`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'if-match': `"${draft.version}"`, 'idempotency-key': requestKey() },
        body: JSON.stringify({ confirmed: true }),
      });
      if(!mutation.isCurrent())return;
      state.message = 'Borrador vacío rechazado y registrado localmente. El evento y su historial se conservan.';
      await load();
    } catch (error) { if(mutation.isCurrent()){state.error = error.message;await load()} }
    finally { if(mutation.isCurrent()){state.busy = ''; render()} }
  }

  async function prepareClassification(eventId, button) {
    if (state.busy || !canReview() || typeof prepareEmailClassification !== 'function') return;
    const event = state.events.find(item => item.id === eventId);
    if (!event || event.status !== 'drafted' || !UNMATCHED_EMAIL_FIXTURES.includes(event.demoSourceMessageId)) return;
    const mutation = beginMutation(); if (!mutation.isCurrent()) return;
    state.busy = eventId; state.error = ''; state.message = ''; render();
    try {
      const prepared = await prepareEmailClassification(event.demoSourceMessageId, button);
      if (!mutation.isCurrent()) return;
      if (!prepared?.id) throw new Error('No se pudo preparar la propuesta. Revisa permisos y la cola de Aprobaciones.');
      state.preparedEmailApprovals.set(event.demoSourceMessageId, prepared.id);
      state.message = 'Propuesta preparada en la cola local. Selecciona el claim y envíala a revisión humana desde Aprobaciones; no se asoció ni envió automáticamente.';
    } catch (error) { if (mutation.isCurrent()) state.error = error.message; }
    finally { if (mutation.isCurrent()) { state.busy = ''; render(); } }
  }

  root.addEventListener('submit', event => {
    const createForm = event.target.closest?.('[data-inbox-create-form]');
    if (createForm) {
      event.preventDefault();
      if (!canManage() || state.busy) return;
      void createProposal(createForm.elements.provider.value);
      return;
    }
    const triageForm = event.target.closest?.('[data-inbox-triage-form]');
    if (triageForm) { event.preventDefault(); void triage(triageForm); }
  });
  root.addEventListener('change', event => {
    const target = event.target;
    if (target.matches('[name="candidateClaimIds"]')) {
      const form = target.closest('[data-inbox-triage-form]');
      if (form) state.reviewCandidates.set(form.dataset.inboxTriageForm, [...target.selectedOptions].map(item => item.value));
    } else if (target.matches('[name="status"]') || target.matches('[name="providerFilter"]')) {
      state[target.name === 'status' ? 'status' : 'provider'] = target.value;
      state.events = []; state.cursor = null; state.loaded = false; void load({ refreshDrafts: false });
    } else if (target.matches('[data-inbox-resolve-claim]')) { state.resolveClaims.set(target.dataset.inboxResolveClaim, target.value); render(); }
  });
  root.addEventListener('input', event => {
    const target = event.target;
    if (target.matches('[data-inbox-claim-search]')) {
      const lookup = state.claimSearches.get(target.dataset.inboxClaimSearch) || { query: '', items: [], cursor: null, loading: false, error: '' };
      lookup.query = target.value; lookup.error = ''; state.claimSearches.set(target.dataset.inboxClaimSearch, lookup); return;
    }
    if (!target.matches('[name="query"]')) return;
    state.query = target.value;
    const selectionStart = target.selectionStart;
    const selectionEnd = target.selectionEnd;
    render();
    const refreshed = root.querySelector('[name="query"]');
    refreshed?.focus({ preventScroll: true });
    if (refreshed && selectionStart !== null && selectionEnd !== null) refreshed.setSelectionRange(selectionStart, selectionEnd);
  });
  async function simulateEmailAttachmentIntake(sourceMessageId) {
    const fixture = EMAIL_ATTACHMENT_FIXTURES[sourceMessageId];
    if (!fixture || !canManage()) return;
    const mutation = beginMutation(); if (!mutation.isCurrent()) return;
    state.busy = `attachment:${sourceMessageId}`; state.error = ''; state.message = ''; render();
    try {
      const policy = await api('/v1/agency/email-attachment-policy');
      if (!mutation.isCurrent()) return;
      if (!Number.isSafeInteger(policy.version) || policy.version < 1) throw new Error('Guarda una política de adjuntos antes de simular el intake.');
      const evaluated = await api('/v1/agency/email-attachment-policy/evaluate-demo', {
        method: 'POST', headers: { 'content-type': 'application/json', 'if-match': `"${policy.version}"`, 'idempotency-key': requestKey() },
        body: JSON.stringify(fixture),
      });
      if (!mutation.isCurrent()) return;
      if (evaluated.externalServices !== false || evaluated.metadataOnly !== true || evaluated.policyVersion !== policy.version) throw new Error('La evaluación de policy devolvió un resultado no verificable.');
      if (!evaluated.accepted) {
        state.message = `Adjunto demo retenido: la política actual lo rechazó (${evaluated.reason}). No se guardaron archivos.`;
        return;
      }
      const quarantined = await api('/v1/agency/email-attachment-quarantines', {
        method: 'POST', headers: { 'content-type': 'application/json', 'if-match': `"${policy.version}"`, 'idempotency-key': requestKey() },
        body: JSON.stringify(fixture),
      });
      if (!mutation.isCurrent()) return;
      if (quarantined.externalServices !== false || quarantined.containsFileBytes !== false || quarantined.category !== fixture.category) throw new Error('OCS no confirmó la cuarentena sintética metadata-only.');
      state.message = `Adjunto ficticio aceptado por policy y registrado en cuarentena (${quarantined.status}). Solo se guardaron metadatos; sin archivo ni servicio externo.`;
    } catch (error) { if (mutation.isCurrent()) state.error = error.message; }
    finally { if (mutation.isCurrent()) { state.busy = ''; render(); } }
  }

  root.addEventListener('click', event => {
    const button = event.target.closest?.('[data-inbox-action]');
    if (!button || button.disabled) return;
    const action = button.dataset.inboxAction;
    if (action === 'refresh') void load();
    else if (action === 'more' && state.cursor) void load({ append: true });
    else if (action === 'more-drafts' && state.draftCursor) void loadDrafts({ append: true });
    else if (action === 'simulate') void simulate(button.dataset.connectionId, button.dataset.provider);
    else if (action === 'unmatched-email') void simulateUnmatchedEmail(button.dataset.connectionId);
    else if (action === 'attachment-intake') void simulateEmailAttachmentIntake(button.dataset.sourceMessageId);
    else if (action === 'search-claims') void searchClaims(button.dataset.eventId);
    else if (action === 'more-claims') void searchClaims(button.dataset.eventId, { append: true });
    else if (action === 'prepare-classification') void prepareClassification(button.dataset.eventId, button);
    else if (action === 'open-email-intake' && canOpenEmailIntakeDraft() && typeof openEmailIntakeDraft === 'function') openEmailIntakeDraft(button.dataset.sourceMessageId, button);
    else if (action === 'open-email-approval' && typeof openEmailClassificationApproval === 'function') openEmailClassificationApproval(button.dataset.approvalId, button);
    else if (action === 'resolve') void resolve(button.dataset.eventId, button.dataset.decision);
    else if (action === 'reject-draft') void rejectDraft(button.dataset.draftId);
    else if (action === 'open-email') openEmailFixture(button.dataset.sourceMessageId, button);
  });

  async function loadDrafts({ append = false } = {}) {
    if (!canManage() || state.draftsMoreLoading) return;
    const currentActor = actor();
    const request = ++state.draftRequest;
    const isCurrent = () => request === state.draftRequest && currentActor === actor() && state.actor === currentActor && canManage() && !state.accessDenied;
    const cursor = append ? state.draftCursor : null;
    state.draftsMoreLoading = true; state.error = ''; render();
    try {
      const query = new URLSearchParams({ limit: '25' }); if (cursor) query.set('cursor', cursor);
      const page = await api(`/v1/agency/integration-inbox/drafts?${query}`);
      if (!isCurrent()) return;
      state.drafts = append ? [...state.drafts, ...(page.items || []).filter(item => !state.drafts.some(existing => existing.id === item.id))] : page.items || [];
      state.draftCursor = page.nextCursor || null;
    } catch (error) { if (isCurrent()) { if(integrationInboxAccessDenied(error)){clearActorData(currentActor);state.error=error.message;state.accessDenied=true;state.loaded=true;render()}else state.error = error.message; } }
    finally { if (isCurrent()) { state.draftsMoreLoading = false; render(); } }
  }

  function activate() {
    const currentActor = actor();
    if (currentActor !== state.actor) clearActorData(currentActor || '');
    if (state.accessDenied || !state.loaded && !state.loading) void load();
    else render();
  }

  function authorizationChanged() {
    clearActorData(actor() || '');
    if (!canManage()) { state.accessDenied = Boolean(actor()); state.loaded = true; }
    render();
  }

  return { activate, load, render, authorizationChanged, state };
}
