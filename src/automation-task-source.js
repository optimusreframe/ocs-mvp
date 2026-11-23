// A real Task snapshot supplies fields; a simulated transition supplies no event authority.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function canonicalDueDate(value){
  if(value===null||value==='none')return 'none';
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}(?:\d{3})?Z$/.test(value))throw new Error('Use a canonical UTC date or explicit none for the simulated due date.');
  const normalized=value.replace(/\.(\d{3})Z$/,(_match,ms)=>'.'+ms+'000Z');const date=new Date(normalized);
  if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,23)!==normalized.slice(0,23))throw new Error('The simulated due date is invalid.');return normalized;
}
const statuses = ['open', 'in_progress', 'blocked', 'done', 'cancelled'];
export function taskSourceSnapshot(task) {
  if (!task || !uuid.test(task.id) || !Number.isSafeInteger(task.version) || task.version < 1
      || !statuses.includes(task.status) || !['low', 'normal', 'high', 'urgent'].includes(task.priority)
      || (task.claimId !== null && !uuid.test(task.claimId))
      || (task.clientId !== null && !uuid.test(task.clientId)) || (task.claimId && task.clientId)) {
    throw new Error('Task source unavailable. Refresh the authorized list.');
  }
  return { id: task.id, version: task.version, claimId: task.claimId, clientId: task.clientId,
    priority: task.priority, status: task.status,...(Object.hasOwn(task,'assigneeMembershipId')?{assigneeMembershipId:task.assigneeMembershipId}:{}),...(Object.hasOwn(task,'dueAt')?{dueAt:task.dueAt}:{}) };
}
export function buildTaskSourcePreview(task, trigger, { fromStatus, fromAssigneeMembershipId, fromDueAt, makeId = () => crypto.randomUUID() } = {}) {
  const source = taskSourceSnapshot(task);
  const parent = source.claimId ? { claimId: source.claimId }
    : { parentType: source.clientId ? 'client' : 'agency', ...(source.clientId ? { clientId: source.clientId } : {}) };
  if (!['task.created', 'task.status_changed', 'task.assigned', 'task.due_date_changed'].includes(trigger)) throw new Error('Unsupported Task trigger.');
  if (trigger === 'task.status_changed' && (!statuses.includes(fromStatus) || fromStatus === source.status)) {
    throw new Error('Choose a different simulated previous status.');
  }
  if(trigger==='task.assigned'&&(!uuid.test(source.assigneeMembershipId??'')||!uuid.test(fromAssigneeMembershipId??'')||fromAssigneeMembershipId===source.assigneeMembershipId))throw new Error('Choose a different simulated previous membership.');
  let dueTransition;if(trigger==='task.due_date_changed'){if(!Object.hasOwn(source,'dueAt'))throw new Error('The source due date is unavailable.');dueTransition={fromDueAt:canonicalDueDate(fromDueAt),toDueAt:canonicalDueDate(source.dueAt)};if(dueTransition.fromDueAt===dueTransition.toDueAt)throw new Error('Choose a different simulated previous due date.');}
  const canonicalCreation = trigger === 'task.created' && source.version === 1;
  return {
    event: { eventId: canonicalCreation ? `task-created:${source.id}` : `simulation:${makeId()}`, eventType: trigger,
      data: { taskId: source.id, ...parent, priority: source.priority,
        ...(trigger==='task.due_date_changed'?{...dueTransition,status:source.status}:trigger==='task.assigned'?{fromAssigneeMembershipId,toAssigneeMembershipId:source.assigneeMembershipId,status:source.status}:trigger === 'task.created' ? { status: source.status } : { fromStatus, toStatus: source.status }) } },
    taskSourceAuthority: { ...source, canonicalCreation },
  };
}
export function canCreateTaskSourceProposal(preview, proposal, hasCapability = () => true) {
  try {
    const source = taskSourceSnapshot(preview?.taskSourceAuthority);
    const rebuilt = buildTaskSourcePreview(source, 'task.created');
    if (!preview.taskSourceAuthority.canonicalCreation || source.version !== 1
        || JSON.stringify(preview.event) !== JSON.stringify(rebuilt.event)
        || !proposal || proposal.action?.delayMinutes
        || !['automations.manage', 'tasks.read', 'tasks.write', 'approvals.read', 'approvals.write'].every(hasCapability)
        || (source.clientId && !hasCapability('clients.read'))
        || (source.claimId && !hasCapability('claims.read'))) return false;
    return source.claimId
      ? ['create_task_draft', 'request_human_approval'].includes(proposal.action.type)
      : proposal.action.type === 'create_task_draft';
  } catch { return false; }
}
export function createTaskSourcePicker(rule, context, actor) {
  return { ruleId: rule.id, ruleVersion: rule.version, context, actor, items: [], cursor: null,
    query: '', selectedId: '', fromStatus: '', fromAssigneeMembershipId:'', fromDueAt:'', loading: false, error: '', request: 0 };
}
export async function loadTaskSourcePage(picker, { request, isCurrent, render }, append = false) {
  if (!isCurrent() || picker.loading) return;
  const sequence = ++picker.request, cursor = append ? picker.cursor : null;
  picker.loading = true; picker.error = '';
  if (!append) { picker.items = []; picker.cursor = null; picker.selectedId = ''; }
  render();
  try {
    const query = new URLSearchParams({ limit: '25', sort: 'updated_desc' });
    if (picker.query) query.set('q', picker.query);
    if (cursor) query.set('cursor', cursor);
    const response = await request(`/v1/tasks?${query}`, {}, picker.actor);
    const body = await response.json();
    if (!response.ok) throw new Error(`Task source request: ${response.status}`);
    if (!Array.isArray(body.items) || !(body.nextCursor == null || typeof body.nextCursor === 'string')) throw new Error('Invalid Task page.');
    body.items.forEach(taskSourceSnapshot);
    if (!isCurrent() || sequence !== picker.request) return;
    const incoming = body.items.filter(item => !append || !picker.items.some(old => old.id === item.id));
    picker.items = append ? [...picker.items, ...incoming] : incoming;
    picker.cursor = body.nextCursor || null;
  } catch (error) {
    if (isCurrent() && sequence === picker.request) { picker.error = error.message; picker.selectedId = ''; }
  } finally {
    if (isCurrent() && sequence === picker.request) { picker.loading = false; render(); }
  }
}
export async function readSelectedTaskSource(picker, { request, isCurrent }) {
  const selected = picker.items.find(item => item.id === picker.selectedId);
  if (!isCurrent() || !selected) throw new Error('Select an authorized Task.');
  const before = taskSourceSnapshot(selected);
  const response = await request(`/v1/tasks/${encodeURIComponent(before.id)}`, {}, picker.actor);
  if (!isCurrent()) return null;
  if (!response.ok) throw new Error(`Task source unavailable (${response.status}). Refresh and select again.`);
  const current = taskSourceSnapshot(await response.json());
  if (!isCurrent()) return null;
  if (JSON.stringify(before) !== JSON.stringify(current)) throw new Error('Task source changed. Refresh and select again.');
  return current;
}
export function renderTaskSourcePicker({ picker, rule, parent, el, request, isCurrent, render, close, onPreview, onInvalidate, english = false }) {
  const t = (es, en) => english ? en : es;
  const section = el('section', { class: 'card mt', 'aria-label': t('Seleccionar tarea de origen', 'Select source Task'), 'data-automation-task-source': '' });
  section.append(el('h3', { class: 'cardtitle' }, t('Seleccionar tarea de origen', 'Select source Task')),
    el('p', { class: 'smalltxt' }, t('Solo tareas accesibles. La vista previa no prueba una transición ni crea una tarea. Únicamente una creación real sin cambios (v1) puede proponer un borrador inmediato; el servidor vuelve a validar.', 'Accessible Tasks only. Preview does not prove a transition or create a Task. Only an unchanged real creation (v1) can propose an immediate draft; the server validates again.')));
  const search = el('form', { class: 'row' }), searchLabel = el('label', {}, t('Buscar tarea', 'Search Tasks'));
  const input = el('input', { type: 'search', maxlength: '100', value: picker.query });
  input.disabled = picker.loading; searchLabel.append(input); search.append(searchLabel);
  const searchButton = el('button', { class: 'btn sm', type: 'submit', disabled: picker.loading }, t('Buscar / actualizar', 'Search / refresh'));
  search.append(searchButton); section.append(search);
  const deps = { request, isCurrent, render };
  search.addEventListener('submit', event => { event.preventDefault(); if (!isCurrent() || picker.loading) return; onInvalidate(); picker.query = input.value.trim(); void loadTaskSourcePage(picker, deps); });
  if (picker.loading) section.append(el('p', { role: 'status' }, t('Cargando tareas…', 'Loading Tasks…')));
  if (picker.error) section.append(el('p', { role: 'alert' }, picker.error));
  const label = el('label', {}, t('Tarea y ámbito', 'Task and scope')), select = el('select', { 'data-automation-source-select': '', disabled: picker.loading });
  select.append(el('option', { value: '' }, t('Selecciona una tarea', 'Select a Task')));
  for (const item of picker.items) {
    const scope = item.claimId ? `Claim ${item.claimId}` : item.clientId ? `Client ${item.clientId}` : t('Agencia', 'Agency');
    select.append(el('option', { value: item.id }, `${item.title} · ${scope} · v${item.version} · ${item.status}`));
  }
  select.value = picker.selectedId; label.append(select); section.append(label);
  select.addEventListener('change', () => { if (!isCurrent()) return; onInvalidate(); picker.selectedId = select.value; picker.error = ''; render(); });
  if (!picker.loading && !picker.items.length) section.append(el('p', { role: 'status' }, t('No hay tareas accesibles en esta búsqueda.', 'No accessible Tasks in this search.')));
  if (picker.cursor) {
    const more = el('button', { class: 'btn sm', type: 'button', disabled: picker.loading }, t('Cargar más tareas', 'Load more Tasks'));
    more.addEventListener('click', () => void loadTaskSourcePage(picker, deps, true)); section.append(more);
  }
  if (rule.trigger === 'task.status_changed') {
    const statusLabel = el('label', {}, t('Estado anterior simulado · sin autoridad de evento', 'Simulated previous status · no event authority'));
    const from = el('select', { disabled: picker.loading }); from.append(el('option', { value: '' }, t('Selecciona un estado', 'Select a status')));
    statuses.forEach(status => from.append(el('option', { value: status }, status))); from.value = picker.fromStatus;
    from.addEventListener('change', () => { if (isCurrent()) { onInvalidate(); picker.fromStatus = from.value; render(); } }); statusLabel.append(from); section.append(statusLabel);
  }
  if(rule.trigger==='task.assigned'){
    const previousLabel=el('label',{},t('Responsable anterior simulado · ID de membresía · sin autoridad de evento','Simulated previous owner · membership ID · no event authority'));
    const previous=el('input',{type:'text',maxlength:'36',value:picker.fromAssigneeMembershipId,disabled:picker.loading});
    previous.addEventListener('input',()=>{if(isCurrent()){onInvalidate();picker.fromAssigneeMembershipId=previous.value.trim()}});previousLabel.append(previous);section.append(previousLabel);
  }
  if(rule.trigger==='task.due_date_changed'){
    const previousLabel=el('label',{},t('Vencimiento anterior simulado · UTC o none · sin autoridad de evento','Simulated previous due date · UTC or none · no event authority'));
    const previous=el('input',{type:'text',maxlength:'27',value:picker.fromDueAt,disabled:picker.loading,placeholder:'none / YYYY-MM-DDTHH:mm:ss.ffffffZ'});
    previous.addEventListener('input',()=>{if(isCurrent()){onInvalidate();picker.fromDueAt=previous.value.trim()}});previousLabel.append(previous);section.append(previousLabel);
  }
  const preview = el('button', { class: 'btn primary', type: 'button', disabled: picker.loading || !picker.selectedId }, t('Previsualizar fuente seleccionada', 'Preview selected source'));
  preview.addEventListener('click', async () => {
    if (!isCurrent() || picker.loading) return;
    onInvalidate(); picker.loading = true; picker.error = ''; render();
    try { const task = await readSelectedTaskSource(picker, { request, isCurrent });
      if (task && isCurrent()) await onPreview(buildTaskSourcePreview(task, rule.trigger, { fromStatus: picker.fromStatus,fromAssigneeMembershipId:picker.fromAssigneeMembershipId,fromDueAt:picker.fromDueAt }));
    } catch (error) { if (isCurrent()) picker.error = error.message; }
    finally { if (isCurrent()) { picker.loading = false; render(); } }
  });
  const cancel = el('button', { class: 'btn', type: 'button' }, t('Cerrar selector', 'Close selector')); cancel.addEventListener('click', close);
  section.append(preview, cancel); parent.append(section);
}
