import { validateCalendarReminderBacklogPage } from './staff-claims-workspace.js';

export function createCalendarReminderNotice({ read, isCurrent, claimId = null, onChange = () => {}, onDenied = () => {} }) {
  let generation = 0, disposed = false;
  let state = { status: 'idle', item: null, asOf: null, more: false };
  const current = () => !disposed && isCurrent();
  const emit = () => onChange(current() ? state : { status: 'idle', item: null, asOf: null, more: false });
  return {
    get snapshot() { return current() ? state : { status: 'idle', item: null, asOf: null, more: false }; },
    async refresh() {
      if (!current() || state.status === 'loading') return;
      const request = ++generation;
      state = { status: 'loading', item: null, asOf: null, more: false }; emit();
      try {
        const body = await read();
        if (!current() || generation !== request) return;
        const page = validateCalendarReminderBacklogPage(body, { claimId, limit: 1 });
        state = { status: 'ready', item: page.items[0] || null, asOf: page.asOf, more: Boolean(page.nextCursor) };
      } catch (error) {
        if (!current() || generation !== request) return;
        state = { status: [401, 403, 404].includes(error.status) ? 'denied' : 'error', item: null, asOf: null, more: false };
        if (state.status === 'denied') { try { await onDenied(error); } catch { /* Keep the notice redacted even if session verification fails. */ } }
      } finally { if (current() && generation === request) emit(); }
    },
    dispose() { disposed = true; generation++; state = { status: 'idle', item: null, asOf: null, more: false }; emit(); },
  };
}

// One memory-only notice per live workspace; no delivery queue, receipt or cross-session cache.
const workspaces = new WeakMap();
export function attachCalendarReminderNotice(root, { slot, revision, read, isCurrent, claimId = null, open, blocked = () => false, onDenied }) {
  if (root.isConnected === false || !isCurrent()) return;
  let entry = workspaces.get(slot);
  if (!entry || entry.revision !== revision || !entry.isCurrent()) {
    entry?.controller.dispose();
    entry = { revision, isCurrent, update: () => {} };
    entry.controller = createCalendarReminderNotice({ read, isCurrent, claimId, onDenied, onChange: value => entry.update(value) });
    workspaces.set(slot, entry);
  }
  const document = root.ownerDocument || globalThis.document;
  const heading = document.createElement('h3'); heading.textContent = 'Aviso de recordatorios internos';
  const live = document.createElement('div'); live.setAttribute('role', 'status'); live.setAttribute('aria-live', 'polite'); live.setAttribute('aria-atomic', 'true');
  const message = document.createElement('p'), subject = document.createElement('p'), time = document.createElement('p'), coverage = document.createElement('p');
  subject.dataset.portalTranslate = 'off';
  const cutoffLabel = document.createElement('span'), cutoffValue = document.createElement('span'); cutoffLabel.textContent = 'Corte UTC: '; time.append(cutoffLabel, cutoffValue);
  live.append(message, subject, time, coverage);
  const review = document.createElement('button'); review.type = 'button'; review.className = 'btn sm'; review.textContent = 'Revisar pendientes'; review.dataset.calendarFocusKey = 'notice:open'; review.dataset.calendarReminderControl = '';
  const refresh = document.createElement('button'); refresh.type = 'button'; refresh.className = 'btn sm'; refresh.textContent = 'Actualizar aviso'; refresh.dataset.calendarFocusKey = 'notice:refresh'; refresh.dataset.calendarReminderControl = '';
  const scope = document.createElement('p'); scope.textContent = 'Según tus permisos actuales. Consulta al abrir o actualizar esta vista; sin envío automático ni acuse de lectura.';
  root.replaceChildren(heading, live, review, refresh, scope);
  entry.update = value => {
    if (root.isConnected === false) return;
    message.textContent = value.status === 'ready' ? value.item ? 'Hay un recordatorio pendiente para revisar.' : value.more ? 'Esta página no contiene recordatorios; quedan páginas por consultar.' : 'No hay recordatorios pendientes hasta este corte.' : value.status === 'error' ? 'No se pudo consultar el aviso. Actualiza para reintentar.' : value.status === 'denied' ? 'No se pudo verificar el acceso al aviso.' : 'Consultando recordatorios autorizados…';
    subject.textContent = value.item ? `${value.item.title} · ${value.item.startsAt}` : '';
    time.hidden = !value.asOf; cutoffValue.textContent = value.asOf || '';
    coverage.textContent = value.status === 'ready' ? value.more ? 'Hay más pendientes. Revisa la lista completa; este aviso muestra solo el primero disponible.' : value.item ? 'No quedan páginas de pendientes para este corte.' : '' : '';
    review.disabled = blocked() || value.status !== 'ready' || !value.item && !value.more;
    refresh.disabled = Boolean(blocked()) || value.status === 'denied';
    refresh.setAttribute('aria-disabled', String(refresh.disabled || value.status === 'loading'));
    live.setAttribute('aria-busy', String(value.status === 'loading'));
  };
  review.addEventListener('click', () => { if (entry.isCurrent() && !review.disabled && !blocked()) open(); });
  refresh.addEventListener('click', () => { if (entry.isCurrent() && !refresh.disabled && !blocked() && entry.controller.snapshot.status !== 'loading') void entry.controller.refresh(); });
  entry.update(entry.controller.snapshot);
  if (entry.controller.snapshot.status === 'idle') void entry.controller.refresh();
}
