const ROLES = Object.freeze([['adjuster', 'Adjuster'], ['assistant', 'Assistant']]);
const FIELDS = Object.freeze([
  ['clientScope', 'Alcance de clientes', { assigned_or_created: 'Asignados o creados', agency_wide: 'Toda la agencia' }],
  ['claimScope', 'Alcance de claims', { assigned_or_created: 'Asignados o creados', agency_wide: 'Toda la agencia' }],
  ['taskScope', 'Alcance de tareas', { assigned_or_created: 'Asignados o creados', agency_wide: 'Toda la agencia' }],
  ['clientContactVisibility', 'Datos de contacto del cliente', { visible: 'Visibles', hidden: 'Ocultos' }],
  ['mortgageVisibility', 'Información hipotecaria', { visible: 'Visible', hidden: 'Oculta' }],
  ['documentAccess', 'Acceso a documentos', { standard_only: 'Documentos estándar', all: 'Todos los documentos' }],
  ['noteAccess', 'Acceso a notas', { standard_only: 'Notas estándar', all: 'Todas las notas' }],
]);

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
function samePolicy(a, b) { return FIELDS.every(([key]) => a?.[key] === b?.[key]); }

export function createStaffAccessPoliciesAdmin({ client, onAuthError = () => {}, confirm = (message) => globalThis.confirm?.(message) ?? false } = {}) {
  if (!client || typeof client.readAccessPolicies !== 'function' || typeof client.updateAccessPolicy !== 'function'
    || typeof client.readAccessPolicyHistory !== 'function' || typeof client.restoreAccessPolicyHistory !== 'function') {
    throw new TypeError('The authenticated access-policy client is required.');
  }
  const state = { container: null, policies: [], role: 'adjuster', draft: null, loading: false, saving: false, loaded: false,
    error: '', message: '', history: new Map(), cursors: new Map(), historyOpen: false, historyLoading: false,
    historyError: '', request: 0, historyRequest: 0 };
  const policy = () => state.policies.find((item) => item.role === state.role) || null;
  const dirty = () => Boolean(policy() && !samePolicy(state.draft, policy()));
  function handleError(error) {
    state.error = error?.message || 'No se pudo completar la operación.';
    if (error?.status === 401) void onAuthError(error);
  }
  async function load() {
    const request = ++state.request;
    state.loading = true; state.error = ''; render();
    try {
      const result = await client.readAccessPolicies();
      if (request !== state.request) return;
      state.policies = [...result.items]; state.loaded = true; state.draft = { ...policy() };
    } catch (error) { if (request === state.request) handleError(error); }
    finally { if (request === state.request) { state.loading = false; render(); } }
  }
  async function loadHistory({ append = false } = {}) {
    if (state.historyLoading) return;
    const role = state.role, request = ++state.historyRequest;
    const cursor = append ? state.cursors.get(role) || null : null;
    state.historyLoading = true; state.historyError = ''; render();
    try {
      const result = await client.readAccessPolicyHistory(role, { cursor, limit: 25 });
      if (request !== state.historyRequest || role !== state.role) return;
      const previous = append ? state.history.get(role) || [] : [];
      const seen = new Set(previous.map((item) => item.version));
      state.history.set(role, [...previous, ...result.items.filter((item) => !seen.has(item.version))]);
      state.cursors.set(role, result.nextCursor);
    } catch (error) {
      if (request === state.historyRequest && role === state.role) {
        state.historyError = error?.message || 'No se pudo leer el historial.';
        if (error?.status === 401) void onAuthError(error);
      }
    } finally { if (request === state.historyRequest) { state.historyLoading = false; render(); } }
  }
  async function save() {
    const current = policy();
    if (!current || state.saving || !dirty()) return;
    const changes = FIELDS.filter(([key]) => state.draft[key] !== current[key]).map(([key, label]) => `${label}: ${current[key]} → ${state.draft[key]}`);
    if (!confirm(`Guardar reglas de alcance y visibilidad para ${state.role}?\n\n${changes.join('\n')}\n\nEl servidor aplicará estos límites a las siguientes solicitudes.`)) return;
    const fields = Object.fromEntries(FIELDS.filter(([key]) => state.draft[key] !== current[key]).map(([key]) => [key, state.draft[key]]));
    state.saving = true; state.error = ''; state.message = ''; render();
    try {
      const updated = await client.updateAccessPolicy(state.role, current.version, fields);
      state.policies = state.policies.map((item) => item.role === updated.role ? updated : item);
      state.draft = { ...updated }; state.message = `Política guardada y auditada · versión ${updated.version}.`;
      state.history.delete(updated.role); state.cursors.delete(updated.role);
      if (state.historyOpen) await loadHistory();
    } catch (error) { handleError(error); if (error?.status === 412) await load(); }
    finally { state.saving = false; render(); }
  }
  async function restore(version) {
    const current = policy();
    if (!current || state.saving) return;
    if (!confirm(`Restaurar la versión ${version} de ${state.role}? Se creará una nueva versión auditada y no se borrará la configuración actual.`)) return;
    state.saving = true; state.error = ''; state.message = ''; render();
    try {
      const result = await client.restoreAccessPolicyHistory(state.role, version, current.version);
      state.policies = state.policies.map((item) => item.role === state.role ? result.policy : item);
      state.draft = { ...result.policy }; state.message = `La versión ${version} se restauró como versión ${result.policy.version}.`;
      state.history.delete(state.role); state.cursors.delete(state.role); await loadHistory();
    } catch (error) { handleError(error); if (error?.status === 412) await load(); }
    finally { state.saving = false; render(); }
  }
  function render() {
    const container = state.container;
    if (!container) return;
    container.replaceChildren();
    
    const root = el('section', 'staff-access-policies');
    const toolbar = el('div', 'staff-access-policy-toolbar');
    const roleLabel = el('label', '', 'Rol de agencia'); const roleSelect = document.createElement('select'); roleSelect.setAttribute('aria-label', 'Seleccionar rol para política de acceso');
    for (const [role, label] of ROLES) { const option = document.createElement('option'); option.value = role; option.textContent = label; roleSelect.append(option); }
    roleSelect.value = state.role; roleSelect.disabled = state.loading || state.saving;
    roleSelect.addEventListener('change', () => { state.role = roleSelect.value; state.draft = { ...policy() }; state.historyOpen = false; state.historyError = ''; state.historyLoading = false; state.historyRequest++; render(); });
    roleLabel.append(roleSelect); toolbar.append(roleLabel);
    if (state.loaded) { const refresh = el('button', 'btn', state.loading ? 'Actualizando…' : 'Actualizar'); refresh.type = 'button'; refresh.disabled = state.loading || state.saving; refresh.addEventListener('click', () => void load()); toolbar.append(refresh); }
    root.append(toolbar, el('p', 'staff-access-policy-note', 'Estas reglas limitan a qué clientes, claims, tareas, datos de contacto, hipotecas, documentos y notas accede cada rol. La API vuelve a aplicar la política por solicitud; los cambios son por agencia y quedan auditados.'));
    if (state.message) { const message = el('p', 'staff-access-policy-summary', state.message); message.setAttribute('role', 'status'); root.append(message); }
    if (state.error) { const error = el('p', 'staff-access-policy-error', state.error); error.setAttribute('role', 'alert'); root.append(error); }
    if (state.loading && !state.loaded) root.append(el('p', 'staff-access-policy-summary', 'Cargando políticas vigentes…'));
    const current = policy();
    if (state.loaded && current) {
      root.append(el('p', 'staff-access-policy-summary', `Versión ${current.version} · actualizado ${new Date(current.updatedAt).toLocaleString()}`));
      const fields = el('div', 'staff-access-policy-fields');
      for (const [key, label, options] of FIELDS) {
        const wrapper = el('label', 'staff-access-policy-field', label); const select = document.createElement('select'); select.dataset.accessPolicyField = key;
        select.setAttribute('aria-label', label); select.disabled = state.saving;
        for (const [value, text] of Object.entries(options)) { const option = document.createElement('option'); option.value = value; option.textContent = text; select.append(option); }
        select.value = state.draft?.[key] || current[key];
        select.addEventListener('change', () => {
          state.draft = { ...state.draft, [key]: select.value };
          const saveButton = container.querySelector('[data-access-policy-save]'); if (saveButton) saveButton.disabled = state.saving || !dirty();
          const discard = container.querySelector('[data-access-policy-discard]'); if (discard) discard.disabled = state.saving || !dirty();
        });
        wrapper.append(select); fields.append(wrapper);
      }
      root.append(fields);
      const actions = el('div', 'staff-access-policy-actions');
      const saveButton = el('button', 'btn primary', state.saving ? 'Guardando…' : 'Guardar política'); saveButton.type = 'button'; saveButton.dataset.accessPolicySave = ''; saveButton.disabled = state.saving || !dirty(); saveButton.addEventListener('click', () => void save()); actions.append(saveButton);
      const discard = el('button', 'btn', 'Descartar cambios'); discard.type = 'button'; discard.dataset.accessPolicyDiscard = ''; discard.disabled = state.saving || !dirty(); discard.addEventListener('click', () => { state.draft = { ...current }; state.error = ''; render(); }); actions.append(discard);
      const historyButton = el('button', 'btn', state.historyOpen ? 'Ocultar historial' : 'Ver historial'); historyButton.type = 'button'; historyButton.disabled = state.saving; historyButton.addEventListener('click', () => { state.historyOpen = !state.historyOpen; render(); if (state.historyOpen && !state.history.has(state.role)) void loadHistory(); }); actions.append(historyButton);
      root.append(actions);
      if (state.historyOpen) {
        const panel = el('section', 'staff-access-policy-history'); panel.append(el('h3', '', `Historial de ${state.role}`));
        if (state.historyError) { const error = el('p', 'staff-access-policy-error', state.historyError); error.setAttribute('role', 'alert'); panel.append(error); const retry = el('button', 'btn', 'Reintentar'); retry.type = 'button'; retry.addEventListener('click', () => void loadHistory()); panel.append(retry); }
        const items = state.history.get(state.role) || [];
        if (state.historyLoading && !items.length) panel.append(el('p', 'staff-access-policy-summary', 'Cargando historial…'));
        for (const item of items) {
          const row = el('article', 'staff-access-policy-history-item'); const summary = el('div');
          summary.append(el('strong', '', `Versión ${item.version}`), el('p', '', new Date(item.updatedAt).toLocaleString()));
          const restoreButton = el('button', 'btn', 'Restaurar como nueva versión'); restoreButton.type = 'button'; restoreButton.disabled = state.saving || item.version === current.version; restoreButton.addEventListener('click', () => void restore(item.version));
          row.append(summary, restoreButton); panel.append(row);
        }
        if (!items.length && !state.historyLoading && !state.historyError) panel.append(el('p', 'staff-access-policy-summary', 'No hay versiones previas disponibles.'));
        if (state.cursors.get(state.role)) { const more = el('button', 'btn', state.historyLoading ? 'Cargando…' : 'Cargar más historial'); more.type = 'button'; more.disabled = state.historyLoading; more.addEventListener('click', () => void loadHistory({ append: true })); panel.append(more); }
        root.append(panel);
      }
    }
    container.append(root);
  }
  return Object.freeze({ mount(container) { if (!(container instanceof Element)) throw new TypeError('An access-policy host element is required.'); state.container = container; render(); if (!state.loaded && !state.loading) void load(); }, reload() { state.loaded = false; return load(); } });
}
