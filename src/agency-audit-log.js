const PAGE_SIZE = 25;

export function createAgencyAuditLogController({ request, getContext }) {
  let context = '';
  let sequence = 0;
  let items = [];
  let nextCursor = null;
  let loading = false;
  let loaded = false;
  let error = '';

  function setContext(nextContext) {
    if (context === nextContext) return false;
    sequence += 1;
    context = nextContext;
    items = [];
    nextCursor = null;
    loading = false;
    loaded = false;
    error = '';
    return true;
  }

  async function load({ more = false } = {}) {
    if (loading || (more && !nextCursor)) return false;
    const requestSequence = ++sequence;
    const requestContext = context;
    loading = true;
    error = '';
    try {
      const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (more && nextCursor) query.set('cursor', nextCursor);
      const response = await request(`/v1/activity?${query}`);
      if (requestSequence !== sequence || requestContext !== getContext()) return false;
      const page = response?.body;
      if (!page || !Array.isArray(page.items) || !(page.nextCursor === null || typeof page.nextCursor === 'string')) {
        throw new Error('invalid-audit-page');
      }
      const known = new Set(more ? items.map((item) => item.id) : []);
      const received = page.items.filter((item) => item && typeof item.id === 'string' && !known.has(item.id));
      items = more ? [...items, ...received] : received;
      nextCursor = page.nextCursor;
      loaded = true;
      return true;
    } catch {
      if (requestSequence === sequence && requestContext === getContext()) error = 'unavailable';
      return false;
    } finally {
      if (requestSequence === sequence) loading = false;
    }
  }

  function snapshot() {
    return { items: items.map((item) => ({ ...item })), nextCursor, loading, loaded, error };
  }

  return { setContext, load, snapshot };
}

const copy = {
  es: {
    title: 'Registro de auditoría de la agencia',
    description: 'Eventos de solo lectura. Se muestran tipo, objeto, resultado y fecha; no se incluyen actores ni contenido del evento.',
    refresh: 'Actualizar',
    refreshing: 'Actualizando…',
    more: 'Cargar más',
    loading: 'Cargando eventos de auditoría…',
    empty: 'No hay eventos de auditoría para mostrar.',
    error: 'No se pudo cargar el registro de auditoría.',
    retry: 'Reintentar',
    denied: 'El registro de agencia solo está disponible para Admin con permiso audit.read_all.',
    count: (count) => `${count} eventos cargados`,
    object: 'Objeto',
    result: { success: 'Correcto', denied: 'Denegado', failure: 'Fallido' },
  },
  en: {
    title: 'Agency audit log',
    description: 'Read-only events. This view shows event type, object type, result and time; it omits actors and event content.',
    refresh: 'Refresh',
    refreshing: 'Refreshing…',
    more: 'Load more',
    loading: 'Loading audit events…',
    empty: 'There are no audit events to show.',
    error: 'The audit log could not be loaded.',
    retry: 'Retry',
    denied: 'The agency audit log is available only to Admin with audit.read_all permission.',
    count: (count) => `${count} events loaded`,
    object: 'Object',
    result: { success: 'Success', denied: 'Denied', failure: 'Failed' },
  },
};

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function displayDate(value, language) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  return new Intl.DateTimeFormat(language === 'es' ? 'es-US' : 'en-US', {
    dateStyle: 'medium', timeStyle: 'short',
  }).format(date);
}

function displayEventType(value) {
  return String(value || 'event').replaceAll('.', ' · ').replaceAll('_', ' ');
}

export function renderAgencyAuditLog({ host, controller, language = 'es', canRead = false, onChange = () => {} }) {
  const strings = copy[language === 'en' ? 'en' : 'es'];
  const state = controller.snapshot();
  host.replaceChildren();
  host.setAttribute('aria-label', strings.title);
  host.setAttribute('aria-busy', String(state.loading));

  const heading = element('div', 'cardhead');
  const title = element('div', 'cardtitle', strings.title);
  heading.append(title);
  const actions = element('div', 'row');

  if (canRead) {
    const refresh = element('button', 'btn sm', state.loading ? strings.refreshing : strings.refresh);
    refresh.type = 'button';
    refresh.dataset.agencyAuditRefresh = '';
    refresh.disabled = state.loading;
    refresh.addEventListener('click', async () => { const pending = controller.load(); onChange(); await pending; onChange(); });
    actions.append(refresh);
  }
  heading.append(actions);
  host.append(heading);

  const description = element('p', 'smalltxt', canRead ? strings.description : strings.denied);
  host.append(description);
  if (!canRead) return;

  if (state.loading && !state.loaded) {
    const status = element('p', 'local-support-status', strings.loading);
    status.setAttribute('role', 'status');
    host.append(status);
  } else if (state.error) {
    const error = element('p', 'local-support-status', strings.error);
    error.setAttribute('role', 'alert');
    const retry = element('button', 'btn sm', strings.retry);
    retry.type = 'button';
    retry.dataset.agencyAuditRetry = '';
    retry.addEventListener('click', async () => { const pending = controller.load(); onChange(); await pending; onChange(); });
    host.append(error, retry);
  } else if (!state.items.length) {
    const empty = element('p', 'smalltxt', strings.empty);
    empty.setAttribute('role', 'status');
    host.append(empty);
  } else {
    const count = element('p', 'smalltxt', strings.count(state.items.length));
    count.setAttribute('role', 'status');
    const list = element('ol', 'agency-audit-log-list');
    for (const item of state.items) {
      const row = element('li', 'agency-audit-log-item');
      const event = element('strong', '', displayEventType(item.eventType));
      const metadata = element('span', 'smalltxt', `${strings.object}: ${String(item.objectType || '—')} · ${strings.result[item.result] || '—'}`);
      const time = element('time', 'smalltxt', displayDate(item.occurredAt, language));
      if (typeof item.occurredAt === 'string') time.dateTime = item.occurredAt;
      row.append(event, metadata, time);
      list.append(row);
    }
    host.append(count, list);
  }

  if (state.nextCursor) {
    const more = element('button', 'btn sm mt', state.loading ? strings.loading : strings.more);
    more.type = 'button';
    more.dataset.agencyAuditMore = '';
    more.disabled = state.loading;
    more.addEventListener('click', async () => { const pending = controller.load({ more: true }); onChange(); await pending; onChange(); });
    host.append(more);
  }
}
