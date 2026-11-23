import { localCapabilityLabels } from './role-capability-labels.js';

const ROLES = Object.freeze([
  ['adjuster', 'Adjuster'],
  ['assistant', 'Assistant'],
  ['accounting', 'Accounting'],
]);
const GROUP_LABELS = Object.freeze({
  clients: 'Clientes', claims: 'Claims', tasks: 'Tareas', calendar: 'Calendario', notes: 'Notas', documents: 'Documentos',
  support: 'Soporte interno', portal_requests: 'Portal de clientes', mitigation_requests: 'Mitigation', mitigation_shares: 'Acceso de partners',
  finance: 'Finanzas', approvals: 'Aprobaciones', automations: 'Automatizaciones', workflows: 'Workflows', activity: 'Actividad',
});

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function isSameSet(left, right) {
  return left.size === right.size && [...left].every((value) => right.has(value));
}

export function createStaffRoleCapabilitiesAdmin({ client, onAuthError = () => {}, confirm = (message) => globalThis.confirm?.(message) ?? false } = {}) {
  if (!client || typeof client.readRoleCapabilities !== 'function' || typeof client.updateRoleCapabilities !== 'function'
    || typeof client.readRoleCapabilityHistory !== 'function' || typeof client.restoreRoleCapabilityHistory !== 'function') {
    throw new TypeError('The authenticated role-capability client is required.');
  }
  const state = { container: null, policies: [], selectedRole: 'adjuster', draft: new Set(), loading: false, saving: false,
    loaded: false, error: '', message: '', history: new Map(), historyOpen: false, historyLoading: false, historyError: '',
    historyCursors: new Map(), historyRequest: 0, request: 0 };

  function selectedPolicy() { return state.policies.find((policy) => policy.role === state.selectedRole) || null; }
  function setDraft(capabilities) { state.draft = new Set(capabilities); }
  function dirty() { return Boolean(selectedPolicy() && !isSameSet(state.draft, new Set(selectedPolicy().capabilities))); }
  function handleError(error) {
    state.error = error?.message || 'No se pudo completar la operación.';
    if (error?.status === 401) void onAuthError(error);
  }

  async function load() {
    const request = ++state.request;
    state.loading = true; state.error = ''; render();
    try {
      const page = await client.readRoleCapabilities();
      if (request !== state.request) return;
      state.policies = [...page.items];
      state.loaded = true;
      setDraft(selectedPolicy()?.capabilities || []);
    } catch (error) {
      if (request === state.request) handleError(error);
    } finally {
      if (request === state.request) { state.loading = false; render(); }
    }
  }

  async function loadHistory({ append = false } = {}) {
    if (state.historyLoading) return;
    const role = state.selectedRole;
    const request = ++state.historyRequest;
    const cursor = append ? state.historyCursors.get(role) || null : null;
    state.historyLoading = true; state.historyError = ''; render();
    try {
      const page = await client.readRoleCapabilityHistory(role, { cursor, limit: 25 });
      if (request !== state.historyRequest || state.selectedRole !== role) return;
      const previous = append ? state.history.get(role) || [] : [];
      const versions = new Set(previous.map((item) => item.version));
      state.history.set(role, [...previous, ...page.items.filter((item) => !versions.has(item.version))]);
      state.historyCursors.set(role, page.nextCursor);
    } catch (error) {
      if (request === state.historyRequest && state.selectedRole === role) { state.historyError = error.message || 'No se pudo leer el historial.'; if (error.status === 401) void onAuthError(error); }
    } finally {
      if (request === state.historyRequest) { state.historyLoading = false; render(); }
    }
  }

  async function save() {
    const policy = selectedPolicy();
    if (!policy || state.saving || !dirty()) return;
    const current = new Set(policy.capabilities);
    const added = [...state.draft].filter((capability) => !current.has(capability));
    const removed = [...current].filter((capability) => !state.draft.has(capability));
    const message = `Guardar permisos de ${state.selectedRole} en esta agencia?\n\nAgregar: ${added.length ? added.join(', ') : 'ninguno'}\nQuitar: ${removed.length ? removed.join(', ') : 'ninguno'}\n\nEl servidor aplicará la nueva política a las siguientes solicitudes.`;
    if (!confirm(message)) return;
    state.saving = true; state.error = ''; state.message = ''; render();
    try {
      const updated = await client.updateRoleCapabilities(state.selectedRole, policy.version, [...state.draft]);
      state.policies = state.policies.map((item) => item.role === updated.role ? updated : item);
      setDraft(updated.capabilities);
      state.message = `Permisos guardados como versión ${updated.version}. El API aplica el cambio en las siguientes solicitudes.`;
      state.history.delete(updated.role); state.historyCursors.delete(updated.role);
      if (state.historyOpen) await loadHistory();
    } catch (error) { handleError(error); if (error.status === 412) await load(); }
    finally { state.saving = false; render(); }
  }

  async function restore(version) {
    const policy = selectedPolicy();
    if (!policy || state.saving) return;
    if (!confirm(`Restaurar la versión ${version} de permisos para ${state.selectedRole}? Se guardará como un cambio nuevo y auditado; la versión actual no se elimina.`)) return;
    state.saving = true; state.error = ''; state.message = ''; render();
    try {
      const result = await client.restoreRoleCapabilityHistory(state.selectedRole, version, policy.version);
      state.policies = state.policies.map((item) => item.role === state.selectedRole ? result.policy : item);
      setDraft(result.policy.capabilities);
      state.message = `La versión ${version} se restauró como versión ${result.policy.version}.`;
      state.history.delete(state.selectedRole); state.historyCursors.delete(state.selectedRole);
      await loadHistory();
    } catch (error) { handleError(error); if (error.status === 412) await load(); }
    finally { state.saving = false; render(); }
  }

  function render() {
    const container = state.container;
    if (!container) return;
    container.replaceChildren();
    
    const root = el('section', 'staff-role-capabilities');
    const toolbar = el('div', 'staff-role-capability-toolbar');
    const label = el('label', '', 'Rol de agencia');
    const select = document.createElement('select'); select.setAttribute('aria-label', 'Seleccionar rol de agencia');
    for (const [role, roleLabel] of ROLES) { const option = document.createElement('option'); option.value = role; option.textContent = roleLabel; select.append(option); }
    select.value = state.selectedRole; select.disabled = state.loading || state.saving;
    select.addEventListener('change', () => {
      const nextRole = select.value;
      if (dirty() && !confirm(`Descartar los cambios sin guardar de ${state.selectedRole} y abrir ${nextRole}?`)) {
        select.value = state.selectedRole;
        return;
      }
      state.selectedRole = nextRole; setDraft(selectedPolicy()?.capabilities || []); state.historyOpen = false; state.historyError = ''; state.historyLoading = false; state.historyRequest++; render();
    });
    label.append(select); toolbar.append(label);
    if (state.loaded) {
      const reload = el('button', 'btn', state.loading ? 'Actualizando…' : 'Actualizar'); reload.type = 'button'; reload.disabled = state.loading || state.saving; reload.addEventListener('click', () => void load()); toolbar.append(reload);
    }
    root.append(toolbar);
    root.append(el('p', 'staff-role-capability-note', 'Administra permisos para Adjuster, Assistant y Accounting. Los cambios se guardan y auditan en esta agencia; el servidor vuelve a evaluar los permisos en cada solicitud. Admin no se modifica desde esta pantalla.'));
    if (state.message) { const message = el('p', 'staff-role-capability-summary', state.message); message.setAttribute('role', 'status'); root.append(message); }
    if (state.error) { const error = el('p', 'staff-role-capability-error', state.error); error.setAttribute('role', 'alert'); root.append(error); }
    if (state.loading && !state.loaded) root.append(el('p', 'staff-role-capability-summary', 'Cargando permisos vigentes…'));
    const policy = selectedPolicy();
    if (state.loaded && policy) {
      const activeCount = el('p', 'staff-role-capability-summary', `${state.draft.size} permisos seleccionados · versión ${policy.version} · actualizado ${new Date(policy.updatedAt).toLocaleString()}`); activeCount.dataset.roleCapabilityCount = '';
      root.append(activeCount);
      const groups = new Map();
      for (const [capability, capabilityLabel] of localCapabilityLabels) {
        const groupKey = capability.startsWith('documents.templates.') ? 'documents' : capability.split('.')[0];
        if (!groups.has(groupKey)) groups.set(groupKey, []);
        groups.get(groupKey).push([capability, capabilityLabel]);
      }
      for (const [groupKey, capabilities] of groups) {
        const fieldset = el('fieldset', 'staff-role-capability-group'); fieldset.append(el('legend', '', GROUP_LABELS[groupKey] || groupKey));
        for (const [capability, capabilityLabel] of capabilities) {
          const item = el('label', 'staff-role-capability-item'); const checkbox = document.createElement('input');
          checkbox.type = 'checkbox'; checkbox.value = capability; checkbox.checked = state.draft.has(capability); checkbox.disabled = state.saving;
          checkbox.setAttribute('aria-label', capabilityLabel);
          checkbox.addEventListener('change', () => {
            if (checkbox.checked) state.draft.add(capability); else state.draft.delete(capability);
            const count = container.querySelector('[data-role-capability-count]');
            if (count) count.textContent = `${state.draft.size} permisos seleccionados · versión ${policy.version} · actualizado ${new Date(policy.updatedAt).toLocaleString()}`;
            const save = container.querySelector('[data-role-capability-save]'); if (save) save.disabled = state.saving || state.loading || !dirty();
            const discard = container.querySelector('[data-role-capability-discard]'); if (discard) discard.disabled = state.saving || !dirty();
          });
          item.append(checkbox, document.createTextNode(capabilityLabel)); fieldset.append(item);
        }
        root.append(fieldset);
      }
      const actions = el('div', 'staff-role-capability-actions');
      const saveButton = el('button', 'btn primary', state.saving ? 'Guardando…' : 'Guardar permisos'); saveButton.type = 'button'; saveButton.dataset.roleCapabilitySave = ''; saveButton.disabled = state.saving || state.loading || !dirty(); saveButton.addEventListener('click', () => void save()); actions.append(saveButton);
      const reset = el('button', 'btn', 'Descartar cambios'); reset.type = 'button'; reset.dataset.roleCapabilityDiscard = ''; reset.disabled = state.saving || !dirty(); reset.addEventListener('click', () => { setDraft(policy.capabilities); state.error = ''; render(); }); actions.append(reset);
      const history = el('button', 'btn', state.historyOpen ? 'Ocultar historial' : 'Ver historial'); history.type = 'button'; history.disabled = state.saving; history.addEventListener('click', () => { state.historyOpen = !state.historyOpen; render(); if (state.historyOpen && !state.history.has(state.selectedRole)) void loadHistory(); }); actions.append(history);
      root.append(actions);
      if (state.historyOpen) {
        const panel = el('section', 'staff-role-capability-history'); panel.append(el('h3', '', `Historial de ${state.selectedRole}`));
        if (state.historyError) { const error = el('p', 'staff-role-capability-error', state.historyError); error.setAttribute('role', 'alert'); panel.append(error); const retry = el('button', 'btn', 'Reintentar'); retry.type = 'button'; retry.addEventListener('click', () => void loadHistory()); panel.append(retry); }
        const historyItems = state.history.get(state.selectedRole) || [];
        if (state.historyLoading && !historyItems.length) panel.append(el('p', 'staff-role-capability-summary', 'Cargando historial…'));
        for (const item of historyItems) {
          const row = el('article', 'staff-role-capability-history-item');
          const summary = el('div'); summary.append(el('strong', '', `Versión ${item.version} · ${item.capabilities.length} permisos`)); summary.append(el('p', '', new Date(item.updatedAt).toLocaleString()));
          const restore = el('button', 'btn', 'Restaurar como nueva versión'); restore.type = 'button'; restore.disabled = state.saving || item.version === policy.version; restore.addEventListener('click', () => void restore(item.version));
          row.append(summary, restore); panel.append(row);
        }
        if (!historyItems.length && !state.historyLoading && !state.historyError) panel.append(el('p', 'staff-role-capability-summary', 'No hay versiones previas disponibles.'));
        if (state.historyCursors.get(state.selectedRole)) { const more = el('button', 'btn', state.historyLoading ? 'Cargando…' : 'Cargar más historial'); more.type = 'button'; more.disabled = state.historyLoading; more.addEventListener('click', () => void loadHistory({ append: true })); panel.append(more); }
        root.append(panel);
      }
    }
    container.append(root);
  }

  return Object.freeze({
    mount(container) {
      if (!(container instanceof Element)) throw new TypeError('A role-capabilities host element is required.');
      state.container = container; render(); if (!state.loaded && !state.loading) void load();
    },
    reload() { state.loaded = false; return load(); },
  });
}
