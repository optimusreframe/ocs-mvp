const STATUS = Object.freeze(['open', 'waiting_agency', 'waiting_customer', 'resolved', 'closed']);
const PRIORITY = Object.freeze(['low', 'normal', 'high', 'urgent']);
const STATUS_LABELS = Object.freeze({ open: 'Open · support', waiting_agency: 'Waiting agency', waiting_customer: 'Waiting customer', resolved: 'Resolved', closed: 'Closed' });

function element(tag, text, className = '') {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function validatePage(body) {
  if (!body || !Array.isArray(body.items) || body.items.length > 100
    || !(body.nextCursor === null || typeof body.nextCursor === 'string' && body.nextCursor.length <= 500)
    || !body.items.every((ticket) => ticket && typeof ticket.id === 'string' && typeof ticket.subject === 'string'
      && typeof ticket.description === 'string' && STATUS.includes(ticket.status) && PRIORITY.includes(ticket.priority)
      && Number.isSafeInteger(ticket.version) && ticket.version > 0)) {
    throw new Error('La respuesta de soporte no pasó la validación local.');
  }
  return body;
}

/** Local API-backed support queue. The server owns tenant scope, actor permissions, and version checks. */
export function createSupportTicketWorkspace({ request, capabilities = () => [], membershipId = () => '' } = {}) {
  if (typeof request !== 'function') throw new TypeError('A same-origin local API request function is required.');
  const state = { items: [], nextCursor: null, filters: { status: 'open', owner: 'me', q: '' }, loading: false, busyId: '', error: '', notice: '', loaded: false, createOpen: false };
  const can = (name) => capabilities().includes(name);
  const load = async ({ append = false } = {}) => {
    if (!can('support.tickets.read')) { state.items = []; state.nextCursor = null; state.loaded = true; return; }
    state.loading = true; state.error = '';
    try {
      const query = new URLSearchParams({ limit: '25', owner: state.filters.owner });
      if (state.filters.status) query.set('status', state.filters.status);
      if (state.filters.q.trim()) query.set('q', state.filters.q.trim());
      if (append && state.nextCursor) query.set('cursor', state.nextCursor);
      const { body } = await request(`/v1/support-tickets?${query}`);
      const page = validatePage(body);
      const current = append ? new Set(state.items.map((ticket) => ticket.id)) : new Set();
      state.items = append ? [...state.items, ...page.items.filter((ticket) => !current.has(ticket.id))] : page.items;
      state.nextCursor = page.nextCursor; state.loaded = true;
    } catch (error) { state.error = error.message || 'No se pudo cargar la bandeja de soporte.'; state.loaded = false; }
    finally { state.loading = false; }
  };
  const create = async (fields) => {
    if (!can('support.tickets.write')) throw new Error('Tu rol no puede crear tickets de soporte.');
    const subject = typeof fields?.subject === 'string' ? fields.subject.trim() : '';
    const description = typeof fields?.description === 'string' ? fields.description.trim() : '';
    if (!subject || subject.length > 160 || description.length > 4000) throw new TypeError('Revisa el asunto y la descripción del ticket.');
    const { body } = await request('/v1/support-tickets', { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': globalThis.crypto.randomUUID() }, body: JSON.stringify({ subject, description, priority: 'normal' }) });
    validatePage({ items: [body], nextCursor: null }); state.notice = 'Ticket guardado en esta agencia. No se envió ninguna notificación.';
    state.filters.status = 'open'; state.filters.owner = 'me'; state.filters.q = ''; await load(); return body;
  };
  const update = async (ticket, fields) => {
    if (!can('support.tickets.write')) throw new Error('Tu rol no puede editar tickets de soporte.');
    const patch = { status: fields.status };
    if (!STATUS.includes(patch.status)) throw new TypeError('El estado seleccionado no es válido.');
    if (fields.ownerMembershipId !== undefined) {
      if (!can('support.tickets.assign')) throw new Error('Tu rol no puede asignar tickets.');
      patch.ownerMembershipId = fields.ownerMembershipId || null;
    }
    const { body } = await request(`/v1/support-tickets/${encodeURIComponent(ticket.id)}`, { method: 'PATCH', headers: { 'content-type': 'application/merge-patch+json', 'if-match': `"${ticket.version}"` }, body: JSON.stringify(patch) });
    validatePage({ items: [body], nextCursor: null }); state.notice = 'Cambios guardados en la agencia demo.'; await load(); return body;
  };
  const render = (container) => {
    container.replaceChildren();
    const title = element('h2', 'Support queue · datos de agencia');
    const notice = element('p', 'Datos sintéticos del API local. No se envían correos, SMS ni notificaciones.', 'local-support-note');
    const head = element('div', undefined, 'local-support-head'); const actions = element('div', undefined, 'local-support-actions'); head.append(title, actions);
    if (can('support.tickets.write')) { const toggle = element('button', state.createOpen ? 'Cerrar formulario' : '＋ Nuevo ticket', 'btn primary'); toggle.type = 'button'; toggle.dataset.supportWorkspaceControl = ''; toggle.addEventListener('click', () => { state.createOpen = !state.createOpen; render(container); }); actions.append(toggle); }
    container.append(head, notice);
    if (state.notice) { const message = element('p', state.notice, 'local-support-status'); message.setAttribute('role', 'status'); container.append(message); }
    if (!can('support.tickets.read')) { const denied = element('p', 'Tu rol demo no puede consultar tickets internos de soporte.', 'local-support-status'); denied.setAttribute('role', 'status'); container.append(denied); return; }
    if (state.createOpen && can('support.tickets.write')) {
      const form = element('form', undefined, 'local-support-create');
      const subjectLabel = element('label', 'Asunto'); const subject = element('input'); subject.name = 'subject'; subject.maxLength = 160; subject.required = true; subject.placeholder = 'Resumen del ticket ficticio'; subjectLabel.append(subject);
      const descriptionLabel = element('label', 'Descripción'); const description = element('textarea'); description.name = 'description'; description.maxLength = 4000; description.rows = 3; description.placeholder = 'Detalles sintéticos para esta demo'; descriptionLabel.append(description);
      const save = element('button', 'Crear ticket', 'btn primary'); save.type = 'submit'; save.dataset.supportWorkspaceControl = ''; const feedback = element('span', undefined, 'local-support-status'); feedback.setAttribute('role', 'status'); form.append(subjectLabel, descriptionLabel, save, feedback);
      form.addEventListener('submit', async (event) => { event.preventDefault(); if (!form.reportValidity() || state.busyId) return; state.busyId = 'create'; save.disabled = true; feedback.textContent = 'Guardando…'; try { await create({ subject: subject.value, description: description.value }); state.createOpen = false; render(container); } catch (error) { feedback.textContent = error.message; save.disabled = false; } finally { state.busyId = ''; } }); container.append(form);
    }
    const filters = element('form', undefined, 'local-support-filters');
    const statusLabel = element('label', 'Estado'); const status = element('select'); for (const [value, label] of [['open', STATUS_LABELS.open], ['', 'Todos'], ...STATUS.filter((value) => value !== 'open').map((value) => [value, STATUS_LABELS[value]])]) { const option = element('option', label); option.value = value; status.append(option); } status.value = state.filters.status; statusLabel.append(status);
    const ownerLabel = element('label', 'Responsable'); const owner = element('select'); for (const [value, label] of [['me', 'Asignados a mí'], ['unassigned', 'Sin responsable'], ['any', 'Todos']]) { const option = element('option', label); option.value = value; owner.append(option); } owner.value = state.filters.owner; ownerLabel.append(owner);
    const searchLabel = element('label', 'Buscar'); const search = element('input'); search.type = 'search'; search.maxLength = 100; search.value = state.filters.q; search.placeholder = 'Asunto o descripción'; searchLabel.append(search);
    const apply = element('button', 'Aplicar filtros', 'btn'); apply.type = 'submit'; apply.dataset.supportWorkspaceControl = ''; filters.append(statusLabel, ownerLabel, searchLabel, apply); filters.addEventListener('submit', async (event) => { event.preventDefault(); state.filters = { status: status.value, owner: owner.value, q: search.value }; state.nextCursor = null; await load(); render(container); }); container.append(filters);
    const list = element('div', undefined, 'local-support-ticket-list'); list.setAttribute('aria-live', 'polite');
    if (state.loading) { const loading = element('p', 'Cargando tickets…', 'local-support-status'); loading.setAttribute('role', 'status'); list.append(loading); }
    else if (state.error) { const error = element('p', state.error, 'local-support-status'); error.setAttribute('role', 'alert'); const retry = element('button', 'Reintentar', 'btn'); retry.type = 'button'; retry.dataset.supportWorkspaceControl = ''; retry.addEventListener('click', async () => { await load(); render(container); }); list.append(error, retry); }
    else if (!state.items.length) { const empty = element('p', 'No hay tickets que coincidan con estos filtros.', 'local-support-status'); empty.setAttribute('role', 'status'); list.append(empty); }
    else for (const ticket of state.items) {
      const card = element('article', undefined, 'local-support-ticket'); const heading = element('h3', `Ticket ${ticket.id.slice(0, 8).toUpperCase()} · ${ticket.subject}`); const details = element('p', `${ticket.claimId ? `Claim ${ticket.claimId.slice(0, 8).toUpperCase()}` : 'Sin claim asociado'} · ${STATUS_LABELS[ticket.status]} · Prioridad ${ticket.priority} · ${ticket.ownerMembershipId === membershipId() ? 'Responsable: tú' : ticket.ownerMembershipId ? 'Responsable: miembro de agencia' : 'Sin responsable'}`); const description = element('p', ticket.description || 'Sin descripción.');
      const form = element('form', undefined, 'local-support-ticket-form'); const statusField = element('label', 'Estado'); const nextStatus = element('select'); for (const value of STATUS) { const option = element('option', STATUS_LABELS[value]); option.value = value; nextStatus.append(option); } nextStatus.value = ticket.status; statusField.append(nextStatus); form.append(statusField);
      let nextOwner; if (can('support.tickets.assign')) { const ownerField = element('label', 'Responsable'); nextOwner = element('select'); for (const [value, label] of [['', 'Sin asignar'], [membershipId(), 'Asignarme a mí']]) { const option = element('option', label); option.value = value; nextOwner.append(option); } if (ticket.ownerMembershipId && ![...nextOwner.options].some((option) => option.value === ticket.ownerMembershipId)) { const option = element('option', 'Responsable actual'); option.value = ticket.ownerMembershipId; nextOwner.append(option); } nextOwner.value = ticket.ownerMembershipId || ''; ownerField.append(nextOwner); form.append(ownerField); }
      const save = element('button', 'Guardar cambios', 'btn sm primary'); save.type = 'submit'; const feedback = element('span', undefined, 'local-support-status'); feedback.setAttribute('role', 'status'); form.append(save, feedback); form.addEventListener('submit', async (event) => { event.preventDefault(); if (state.busyId) return; state.busyId = ticket.id; save.disabled = true; feedback.textContent = 'Guardando…'; try { await update(ticket, { status: nextStatus.value, ...(nextOwner ? { ownerMembershipId: nextOwner.value } : {}) }); render(container); } catch (error) { feedback.textContent = error.message; save.disabled = false; } finally { state.busyId = ''; } }); card.append(heading, details, description, form); list.append(card);
    }
    container.append(list);
    if (state.nextCursor) { const more = element(state.loading ? 'Cargando…' : 'Cargar más', 'btn'); more.type = 'button'; more.dataset.supportWorkspaceControl = ''; more.disabled = state.loading; more.addEventListener('click', async () => { await load({ append: true }); render(container); }); container.append(more); }
  };
  return Object.freeze({ state, load, create, update, render });
}
