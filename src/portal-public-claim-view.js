import { resolvePortalRequestCategoryState } from './portal-request-category-policy.js';
import { formatPortalAppointmentRange, portalAppointmentStatusLabel } from './portal-appointment-list.js';
const messages = {
  es: { open: 'Ver mensajes, solicitudes y citas', close: 'Cerrar detalle', welcome: 'Mensaje de tu agencia', noWelcome: 'No hay mensajes disponibles.', fallback: 'Este mensaje está disponible en inglés.', requests: 'Mis solicitudes', appointments: 'Mis citas', empty: 'No hay registros disponibles.', loading: 'Cargando…', error: 'No pudimos cargar esta sección.', retry: 'Reintentar', more: 'Ver más', first: 'Volver al inicio', create: 'Nueva solicitud', category: 'Categoría', title: 'Asunto', body: 'Descripción', send: 'Enviar solicitud', sending: 'Enviando solicitud…', sent: 'Solicitud registrada. La agencia la revisará.', uncertain: 'No pudimos confirmar el envío. Reintenta el mismo envío para evitar duplicados. Si cierras este detalle, consulta el historial antes de crear otra solicitud.', retrySend: 'Reintentar el mismo envío', rejected: 'No se aceptó la solicitud. Revisa los datos e inténtalo de nuevo.', noCategory: 'No hay categorías habilitadas para nuevas solicitudes.', general: 'Consulta general', appointment: 'Cita: solicitar revisión', documents: 'Documentos', other: 'Otra consulta', new: 'Nueva', in_review: 'En revisión', answered: 'Respondida', closed: 'Cerrada', response: 'Respuesta de la agencia', review: 'Las solicitudes de cita quedan pendientes de revisión. No confirman ni modifican una cita por sí solas.' },
  en: { open: 'View messages, requests and appointments', close: 'Close details', welcome: 'Message from your agency', noWelcome: 'No messages are available.', fallback: 'This message is available in English.', requests: 'My requests', appointments: 'My appointments', empty: 'No records are available.', loading: 'Loading…', error: 'We could not load this section.', retry: 'Try again', more: 'More', first: 'Back to the beginning', create: 'New request', category: 'Category', title: 'Subject', body: 'Description', send: 'Send request', sending: 'Sending request…', sent: 'Request recorded. Your agency will review it.', uncertain: 'We could not confirm submission. Retry the same submission to avoid duplicates. If you close these details, check your history before creating another request.', retrySend: 'Retry the same submission', rejected: 'The request was not accepted. Check the details and try again.', noCategory: 'No categories are enabled for new requests.', general: 'General question', appointment: 'Appointment: request review', documents: 'Documents', other: 'Other question', new: 'New', in_review: 'In review', answered: 'Answered', closed: 'Closed', response: 'Agency response', review: 'Appointment requests await agency review. They do not confirm or change an appointment by themselves.' },
};
export function appendPortalClaimWorkspace(article, { claim, visibility, workspace, language, actions }) {
  if (!visibility.progress && !visibility.requests && !visibility.appointments) return;
  const d = article.ownerDocument; const t = messages[language];
  const node = (tag, text) => { const el = d.createElement(tag); if (text) el.textContent = text; return el; };
  const button = (text, action) => { const el = node('button', text); el.type = 'button'; el.className = 'ocs-portal-secondary'; el.addEventListener('click',event=>{if(article.isConnected&&article.contains(el))action(event);}); return el; };
  if (workspace.claimId !== claim.id) { article.append(button(t.open, () => actions.openClaim(claim.id))); return; }
  const panel = node('section'); panel.dataset.portalClaimWorkspace = ''; panel.tabIndex = -1;
  panel.setAttribute('aria-label', `${claim.claimNumber} · ${t.open}`);
  panel.append(button(t.close, actions.closeClaim));
  for (const kind of ['welcome', 'requests', 'appointments']) {
    const part = workspace[kind]; if (part.status === 'hidden') continue;
    const section = node('section'); section.dataset.portalClaimPart = kind; section.append(node('h4', t[kind]));
    if (part.status !== 'ready') {
      const status = node('p', part.status === 'error' ? t.error : t.loading); status.setAttribute('role', 'status'); section.append(status);
      if (part.status === 'error') section.append(button(t.retry, () => actions.claimPart(kind)));
    } else if (kind === 'welcome') {
      const w = part.data.welcome;
      if (!w) section.append(node('p', t.noWelcome));
      else {
        const message = node('div'); message.lang = w.language; message.className = 'ocs-portal-message'; message.append(node('strong', w.subject), node('p', w.content));
        const cta = node('a', w.ctaLabel); cta.href = w.ctaPath; cta.className = 'ocs-portal-welcome-cta';
        cta.addEventListener('click', event => { if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) { event.preventDefault(); if(article.isConnected&&article.contains(cta))actions.showClaims(); } });
        message.append(cta); section.append(message);
        if (w.languageFallback) section.append(node('p', t.fallback));
      }
    } else {
      if (!part.data.items.length) section.append(node('p', t.empty));
      for (const item of part.data.items) {
        const record = node('div'); record.className = 'ocs-portal-record'; record.append(node('strong', item.title));
        if (kind === 'requests') { record.append(node('p', t[item.status]), node('p', item.body)); if (item.response) record.append(node('p', `${t.response}: ${item.response}`)); }
        else record.append(node('p', portalAppointmentStatusLabel(item.status, language)), node('p', formatPortalAppointmentRange(item, language)), node('p', item.location));
        section.append(record);
      }
      if (part.data.nextCursor) section.append(button(t.more, () => actions.claimPart(kind, part.data.nextCursor)));
      if (part.cursor) section.append(button(t.first, () => actions.claimPart(kind)));
    }
    panel.append(section);
  }
  if (workspace.requests.status !== 'hidden') {
    const formSection = node('section'); formSection.append(node('h4', t.create));
    const status = workspace.submission.status;
    if (status !== 'idle') { const notice = node('p', t[status] ?? t.error); notice.setAttribute('role', 'status'); formSection.append(notice); }
    if (status === 'uncertain') formSection.append(button(t.retrySend, actions.retryRequest));
    else if (workspace.submission.recovered) formSection.append(button(t.create, actions.startAnotherRequest));
    else {
      const enabled = resolvePortalRequestCategoryState(visibility).enabledCategories;
      if (!enabled.length) formSection.append(node('p', t.noCategory));
      else {
        const form = node('form'); form.dataset.portalClaimRequest = '';
        const fieldset = node('fieldset'); fieldset.disabled = status === 'sending';
        const label = node('label', t.category); const category = node('select'); category.id = 'portal-request-category'; category.name = 'category'; label.htmlFor = category.id;
        for (const value of enabled) { const option = node('option', t[value]); option.value = value; category.append(option); }
        category.value = workspace.draft.category; fieldset.append(label, category);
        for (const [name, tag, max] of [['title', 'input', 160], ['body', 'textarea', 3000]]) {
          const label = node('label', t[name]); const input = node(tag); input.name = name; input.required = true; input.maxLength = max; input.value = workspace.draft[name]; if (tag === 'textarea') input.rows = 4; label.append(input); fieldset.append(label);
        }
        fieldset.append(node('p', t.review)); const submit = node('button', t.send); submit.type = 'submit'; fieldset.append(submit); form.append(fieldset);
        form.addEventListener('input', () => {if(form.isConnected&&article.contains(form))actions.requestDraft(Object.fromEntries(new FormData(form)));});
        form.addEventListener('change', () => {if(form.isConnected&&article.contains(form))actions.requestDraft(Object.fromEntries(new FormData(form)));});
        form.addEventListener('submit', event => { event.preventDefault(); if(form.isConnected&&article.contains(form))actions.submitRequest(Object.fromEntries(new FormData(form))); }); formSection.append(form);
      }
    }
    panel.append(formSection);
  }
  article.append(panel);
}
