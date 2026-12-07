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

function el(tag, className = '', text = '', translate = value => value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = translate(text) ?? text;
  return node;
}

function isSameSet(left, right) {
  return left.size === right.size && [...left].every((value) => right.has(value));
}

const ambiguous = error => !Number.isInteger(error?.status) || error.status === 408 || error.status === 429 || error.status >= 500;

export function createStaffRoleCapabilitiesAdmin({
  client,
  onAuthError = () => {},
  confirm = (message) => globalThis.confirm?.(message) ?? false,
  isCurrent = () => true,
  translate = value => value,
} = {}) {
  if (!client || typeof client.readRoleCapabilities !== 'function' || typeof client.updateRoleCapabilities !== 'function'
    || typeof client.readRoleCapabilityHistory !== 'function' || typeof client.restoreRoleCapabilityHistory !== 'function') {
    throw new TypeError('The authenticated role-capability client is required.');
  }
  const state = {
    container: null, policies: [], selectedRole: 'adjuster', draft: new Set(), loading: false, saving: false,
    loaded: false, stale: false, error: '', message: '', history: new Map(), historyOpen: false,
    historyLoading: false, historyError: '', historyCursors: new Map(), historyRequest: 0, request: 0,
    uncertain: null, focusUncertainReview: false, focusStatus: false,
  };
  let disposed = false;
  const live = () => !disposed && isCurrent();
  const text = value => translate(value) ?? value;
  const selectedPolicy = () => state.policies.find(policy => policy.role === state.selectedRole) || null;
  const setDraft = capabilities => { state.draft = new Set(capabilities); };
  const dirty = () => Boolean(selectedPolicy() && !isSameSet(state.draft, new Set(selectedPolicy().capabilities)));
  const roleName = role => ROLES.find(([value]) => value === role)?.[1] || role;

  function handleError(error) {
    if (!live()) return;
    state.error = error?.message || 'No se pudo completar la operación.';
    if (error?.status === 401 || error?.status === 403) void onAuthError(error);
  }

  async function load() {
    if (!live() || state.loading) return false;
    const request = ++state.request;
    state.stale = state.loaded || state.stale;
    state.loading = true;
    state.error = '';
    render();
    let ok = false;
    try {
      const page = await client.readRoleCapabilities();
      if (!live() || request !== state.request) return false;
      state.policies = [...page.items];
      state.loaded = true;
      setDraft(selectedPolicy()?.capabilities || []);
      state.stale = false;
      ok = true;
    } catch (error) {
      if (live() && request === state.request) {
        handleError(error);
        if (state.stale) state.message = 'No se pudo actualizar la política vigente. Se muestra una versión anterior; no guardes ni restaures hasta completar la lectura.';
      }
    } finally {
      if (live() && request === state.request) { state.loading = false; render(); }
    }
    return ok;
  }

  async function loadHistory({ append = false } = {}) {
    if (!live() || state.loading || state.historyLoading) return false;
    const role = state.selectedRole;
    const request = ++state.historyRequest;
    const cursor = append ? state.historyCursors.get(role) || null : null;
    state.historyLoading = true;
    state.historyError = '';
    render();
    let ok = false;
    try {
      const page = await client.readRoleCapabilityHistory(role, { cursor, limit: 25 });
      if (!live() || request !== state.historyRequest || state.selectedRole !== role) return false;
      const previous = append ? state.history.get(role) || [] : [];
      const versions = new Set(previous.map(item => item.version));
      state.history.set(role, [...previous, ...page.items.filter(item => !versions.has(item.version))]);
      state.historyCursors.set(role, page.nextCursor);
      ok = true;
      if (state.uncertain?.role === role && state.uncertain.policyReconciled && state.loaded) state.uncertain.reconciled = true;
    } catch (error) {
      if (live() && request === state.historyRequest && state.selectedRole === role) {
        state.historyError = error?.message || 'No se pudo leer el historial.';
        if (error?.status === 401 || error?.status === 403) void onAuthError(error);
      }
    } finally {
      if (live() && request === state.historyRequest) { state.historyLoading = false; render(); }
    }
    return ok;
  }

  async function reconcileUncertain(attempt) {
    if (!live()) return;
    state.uncertain = { ...attempt, policyReconciled: false, reconciled: false };
    state.historyOpen = true;
    state.historyError = '';
    state.history.delete(attempt.role);
    state.historyCursors.delete(attempt.role);
    state.message = attempt.kind === 'update'
      ? 'El acuse de la actualización no se confirmó. Se releerán los permisos vigentes y el historial. La coincidencia de valores no atribuye el cambio a este envío.'
      : 'El acuse de la restauración no se confirmó. Se releerán los permisos vigentes y el historial. La coincidencia de valores no atribuye el cambio a este envío.';
    render();
    const policyRead = await load();
    if (!live() || state.uncertain?.key !== attempt.key) return;
    state.uncertain.policyReconciled = policyRead && state.selectedRole === attempt.role;
    if (state.uncertain.policyReconciled) await loadHistory();
    if (!live() || state.uncertain?.key !== attempt.key) return;
    if (state.uncertain.reconciled) state.message = 'Permisos e historial vigentes consultados. No se repetirá este envío; revisa ambos antes de iniciar otro cambio.';
    state.focusUncertainReview = true;
    renderAndFocus();
  }

  async function save() {
    const policy = selectedPolicy();
    if (!live() || !policy || state.loading || state.saving || state.stale || state.uncertain || !dirty()) return;
    const role = state.selectedRole;
    const version = policy.version;
    const added = [...state.draft].filter(capability => !policy.capabilities.includes(capability));
    const removed = policy.capabilities.filter(capability => !state.draft.has(capability));
    const message = `Guardar permisos de ${role} en esta agencia?\n\nAgregar: ${added.length ? added.join(', ') : 'ninguno'}\nQuitar: ${removed.length ? removed.join(', ') : 'ninguno'}\n\nEl servidor aplicará la nueva política a las siguientes solicitudes.`;
    if (!confirm(text(message))) return;
    const key = globalThis.crypto?.randomUUID?.();
    if (typeof key !== 'string' || key.length < 16) throw new Error(text('No se pudo preparar una clave de actualización segura.'));
    state.saving = true;
    state.error = '';
    state.message = '';
    state.focusStatus = true;
    render();
    try {
      const updated = await client.updateRoleCapabilities(role, version, [...state.draft], key);
      if (!live() || state.selectedRole !== role) return;
      state.policies = state.policies.map(item => item.role === updated.role ? updated : item);
      setDraft(updated.capabilities);
      state.message = `Permisos guardados como versión ${updated.version}. El API aplica el cambio en las siguientes solicitudes.`;
      state.history.delete(updated.role);
      state.historyCursors.delete(updated.role);
      if (state.historyOpen) await loadHistory();
    } catch (error) {
      if (!live()) return;
      if (error?.status === 412) {
        state.stale = true;
        const loaded = await load();
        if (live() && loaded && state.selectedRole === role) {
          state.history.delete(role);
          state.historyCursors.delete(role);
          if (state.historyOpen) await loadHistory();
          state.message = `La política cambió en el servidor. Se cargó la versión ${selectedPolicy()?.version}; revisa de nuevo antes de proponer otro cambio.`;
        } else if (live()) state.message = 'La política cambió en el servidor y no se pudo releer. No guardes hasta actualizar la versión vigente.';
      } else if (ambiguous(error)) {
        await reconcileUncertain({ kind: 'update', role, version, capabilities: [...state.draft], key });
      } else handleError(error);
    } finally {
      if (live()) { state.saving = false; renderAndFocus(); }
    }
  }

  async function restore(version) {
    const policy = selectedPolicy();
    if (!live() || !policy || state.loading || state.saving || state.stale || state.uncertain) return;
    const role = state.selectedRole;
    const currentVersion = policy.version;
    const prompt = `Restaurar la versión ${version} de permisos para ${role}? Se guardará como un cambio nuevo y auditado; la versión actual no se elimina.`;
    if (!confirm(text(prompt))) return;
    const key = globalThis.crypto?.randomUUID?.();
    if (typeof key !== 'string' || key.length < 16) throw new Error(text('No se pudo preparar una clave de restauración segura.'));
    state.saving = true;
    state.error = '';
    state.message = '';
    state.focusStatus = true;
    render();
    try {
      const result = await client.restoreRoleCapabilityHistory(role, version, currentVersion, key);
      if (!live() || state.selectedRole !== role) return;
      state.policies = state.policies.map(item => item.role === role ? result.policy : item);
      setDraft(result.policy.capabilities);
      state.message = `La versión ${version} se restauró como versión ${result.policy.version}.`;
      state.history.delete(role);
      state.historyCursors.delete(role);
      await loadHistory();
    } catch (error) {
      if (!live()) return;
      if (error?.status === 412) {
        state.stale = true;
        const loaded = await load();
        if (live() && loaded && state.selectedRole === role) {
          state.message = `La política cambió en el servidor. Se cargó la versión ${selectedPolicy()?.version}; vuelve a abrir el historial y revisa antes de restaurar.`;
          state.history.delete(role);
          state.historyCursors.delete(role);
          await loadHistory();
        } else if (live()) state.message = 'La política cambió en el servidor y no se pudo releer. No restaures hasta actualizar la versión vigente.';
      } else if (ambiguous(error)) {
        await reconcileUncertain({ kind: 'restore', role, version: currentVersion, historyVersion: version, key });
      } else handleError(error);
    } finally {
      if (live()) { state.saving = false; renderAndFocus(); }
    }
  }

  function render() {
    const container = state.container;
    if (!container || !live()) return;
    container.replaceChildren();

    const root = el('section', 'staff-role-capabilities', '', text);
    root.dataset.roleCapabilitiesState = state.saving ? 'saving' : state.loading || state.historyLoading ? 'loading' : state.stale ? 'stale' : state.loaded ? 'ready' : 'loading';
    root.dataset.roleCapabilitiesCurrentRole = state.selectedRole;
    const toolbar = el('div', 'staff-role-capability-toolbar', '', text);
    const label = el('label', '', 'Rol de agencia', text);
    const select = document.createElement('select');
    select.setAttribute('aria-label', text('Seleccionar rol de agencia'));
    select.dataset.roleCapabilitiesRole = '';
    for (const [role, roleLabel] of ROLES) {
      const option = document.createElement('option');
      option.value = role;
      option.textContent = text(roleLabel);
      select.append(option);
    }
    select.value = state.selectedRole;
    select.disabled = state.loading || state.saving || state.stale || Boolean(state.uncertain);
    select.addEventListener('change', () => {
      if (state.loading || state.saving || state.stale || state.uncertain) return;
      const nextRole = select.value;
      if (dirty() && !confirm(text(`Descartar los cambios sin guardar de ${roleName(state.selectedRole)} y abrir ${roleName(nextRole)}?`))) {
        select.value = state.selectedRole;
        return;
      }
      state.selectedRole = nextRole;
      setDraft(selectedPolicy()?.capabilities || []);
      state.historyOpen = false;
      state.historyError = '';
      state.historyLoading = false;
      state.historyRequest++;
      render();
    });
    label.append(select);
    toolbar.append(label);
    const refresh = el('button', 'btn', state.loading ? 'Actualizando…' : state.loaded ? 'Actualizar' : 'Reintentar lectura de permisos', text);
    refresh.type = 'button';
    refresh.dataset.roleCapabilitiesRefresh = '';
    refresh.disabled = state.loading || state.saving;
    refresh.addEventListener('click', () => void load());
    toolbar.append(refresh);
    root.append(toolbar);
    root.append(el('p', 'staff-role-capability-note', 'Administra permisos para Adjuster, Assistant y Accounting. Los cambios se guardan y auditan en esta agencia; el servidor vuelve a evaluar los permisos en cada solicitud. Admin no se modifica desde esta pantalla.', text));
    if (state.message) {
      const message = el('p', 'staff-role-capability-summary', state.message, text);
      message.setAttribute('role', 'status');
      message.tabIndex = -1;
      message.dataset.roleCapabilityMessage = '';
      root.append(message);
    }
    if (state.error) { const error = el('p', 'staff-role-capability-error', state.error, text); error.setAttribute('role', 'alert'); root.append(error); }
    if (state.loading && !state.loaded) root.append(el('p', 'staff-role-capability-summary', 'Cargando permisos vigentes…', text));
    const policy = selectedPolicy();
    if (state.loaded && policy) {
      const activeCount = el('p', 'staff-role-capability-summary', `${state.draft.size} permisos seleccionados · versión ${policy.version} · actualizado ${new Date(policy.updatedAt).toLocaleString()}`, text);
      activeCount.dataset.roleCapabilityCount = '';
      activeCount.dataset.roleCapabilitiesCurrentVersion = String(policy.version);
      activeCount.dataset.roleCapabilitiesCurrentRole = state.selectedRole;
      root.append(activeCount);
      if (state.uncertain) {
        const panel = el('section', 'staff-role-capability-uncertain-panel', '', text);
        const note = el('p', 'staff-role-capability-summary', state.uncertain.reconciled
          ? 'El acuse sigue sin confirmarse. Los permisos y el historial actuales están cargados; no se atribuye el cambio a este envío. Revisa ambos antes de iniciar otra operación.'
          : 'El acuse sigue sin confirmarse. No repitas la operación. Se necesita releer los permisos y el historial actuales.', text);
        note.id = 'staff-role-capability-uncertain-status';
        note.dataset.roleCapabilityUncertain = '';
        note.setAttribute('role', 'status');
        panel.append(note);
        const review = el('button', 'btn', state.uncertain.reconciled ? 'Confirmar revisión del estado e historial' : 'Reintentar lectura de permisos e historial', text);
        review.type = 'button';
        review.dataset.roleCapabilityUncertainReview = '';
        review.setAttribute('aria-describedby', note.id);
        review.disabled = state.loading || state.historyLoading || state.saving;
        review.addEventListener('click', () => {
          if (!state.uncertain || state.loading || state.historyLoading || state.saving) return;
          if (state.uncertain.reconciled) {
            state.uncertain = null;
            state.message = 'Estado e historial actuales revisados. Una nueva propuesta partirá de la versión vigente.';
            state.focusStatus = true;
            renderAndFocus();
          } else void reconcileUncertain(state.uncertain);
        });
        panel.append(review);
        root.append(panel);
      }
      const groups = new Map();
      for (const [capability, capabilityLabel] of localCapabilityLabels) {
        const groupKey = capability.startsWith('documents.templates.') ? 'documents' : capability.split('.')[0];
        if (!groups.has(groupKey)) groups.set(groupKey, []);
        groups.get(groupKey).push([capability, capabilityLabel]);
      }
      for (const [groupKey, capabilities] of groups) {
        const fieldset = el('fieldset', 'staff-role-capability-group', '', text);
        fieldset.append(el('legend', '', GROUP_LABELS[groupKey] || groupKey, text));
        for (const [capability, capabilityLabel] of capabilities) {
          const item = el('label', 'staff-role-capability-item', '', text);
          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.value = capability;
          checkbox.checked = state.draft.has(capability);
          checkbox.disabled = state.saving || state.loading || state.stale || Boolean(state.uncertain);
          checkbox.dataset.roleCapability = capability;
          checkbox.setAttribute('aria-label', text(capabilityLabel));
          checkbox.addEventListener('change', () => {
            if (!live() || state.saving || state.loading || state.stale || state.uncertain) return;
            if (checkbox.checked) state.draft.add(capability); else state.draft.delete(capability);
            const count = container.querySelector('[data-role-capability-count]');
            if (count) count.textContent = text(`${state.draft.size} permisos seleccionados · versión ${policy.version} · actualizado ${new Date(policy.updatedAt).toLocaleString()}`);
            const saveButton = container.querySelector('[data-role-capability-save]');
            if (saveButton) saveButton.disabled = state.saving || state.loading || state.stale || Boolean(state.uncertain) || !dirty();
            const discard = container.querySelector('[data-role-capability-discard]');
            if (discard) discard.disabled = state.saving || state.loading || state.stale || Boolean(state.uncertain) || !dirty();
          });
          item.append(checkbox, document.createTextNode(text(capabilityLabel)));
          fieldset.append(item);
        }
        root.append(fieldset);
      }
      const actions = el('div', 'staff-role-capability-actions', '', text);
      const saveButton = el('button', 'btn primary', state.saving ? 'Guardando…' : 'Guardar permisos', text);
      saveButton.type = 'button';
      saveButton.dataset.roleCapabilitySave = '';
      saveButton.disabled = state.saving || state.loading || state.stale || Boolean(state.uncertain) || !dirty();
      saveButton.addEventListener('click', () => void save());
      actions.append(saveButton);
      const reset = el('button', 'btn', 'Descartar cambios', text);
      reset.type = 'button';
      reset.dataset.roleCapabilityDiscard = '';
      reset.disabled = state.saving || state.loading || state.stale || Boolean(state.uncertain) || !dirty();
      reset.addEventListener('click', () => {
        if (state.saving || state.loading || state.stale || state.uncertain) return;
        setDraft(policy.capabilities);
        state.error = '';
        render();
      });
      actions.append(reset);
      const history = el('button', 'btn', state.historyOpen ? 'Ocultar historial' : 'Ver historial', text);
      history.type = 'button';
      history.dataset.roleCapabilityHistoryOpen = '';
      history.disabled = state.saving || state.loading || state.stale;
      history.addEventListener('click', () => {
        if (state.saving || state.loading || state.stale) return;
        state.historyOpen = !state.historyOpen;
        render();
        if (state.historyOpen && !state.history.has(state.selectedRole)) void loadHistory();
      });
      actions.append(history);
      root.append(actions);
      if (state.historyOpen) {
        const panel = el('section', 'staff-role-capability-history', '', text);
        panel.dataset.roleCapabilityHistory = '';
        panel.append(el('h3', '', `Historial de ${state.selectedRole}`, text));
        if (state.historyError) {
          const error = el('p', 'staff-role-capability-error', state.historyError, text);
          error.setAttribute('role', 'alert');
          panel.append(error);
          const retryHistory = el('button', 'btn', 'Reintentar', text);
          retryHistory.type = 'button';
          retryHistory.addEventListener('click', () => void loadHistory());
          panel.append(retryHistory);
        }
        const items = state.history.get(state.selectedRole) || [];
        if (state.historyLoading && !items.length) panel.append(el('p', 'staff-role-capability-summary', 'Cargando historial…', text));
        for (const item of items) {
          const row = el('article', 'staff-role-capability-history-item', '', text);
          row.dataset.roleCapabilityHistoryVersion = String(item.version);
          const summary = el('div', '', '', text);
          summary.append(el('strong', '', `Versión ${item.version} · ${item.capabilities.length} permisos`, text));
          summary.append(el('p', '', new Date(item.updatedAt).toLocaleString(), text));
          const restore = el('button', 'btn', 'Restaurar como nueva versión', text);
          restore.type = 'button';
          restore.dataset.roleCapabilityHistoryRestore = String(item.version);
          restore.disabled = state.saving || state.loading || state.stale || Boolean(state.uncertain) || item.version === policy.version;
          restore.addEventListener('click', () => void restoreVersion(item.version));
          row.append(summary, restore);
          panel.append(row);
        }
        if (!items.length && !state.historyLoading && !state.historyError) panel.append(el('p', 'staff-role-capability-summary', 'No hay versiones previas disponibles.', text));
        if (state.historyCursors.get(state.selectedRole)) {
          const more = el('button', 'btn', state.historyLoading ? 'Cargando…' : 'Cargar más historial', text);
          more.type = 'button';
          more.dataset.roleCapabilityHistoryMore = '';
          more.disabled = state.historyLoading || state.loading || state.saving || state.stale;
          more.addEventListener('click', () => { if (!more.disabled) void loadHistory({ append: true }); });
          panel.append(more);
        }
        root.append(panel);
      }
    }
    container.append(root);
  }

  async function restoreVersion(version) { return restore(version); }

  function renderAndFocus() {
    render();
    if (!live() || state.saving || state.loading || state.historyLoading) return;
    if (state.focusUncertainReview) {
      state.focusUncertainReview = false;
      state.container?.querySelector('[data-role-capability-uncertain-review]')?.focus?.();
    } else if (state.focusStatus) {
      state.focusStatus = false;
      state.container?.querySelector('[data-role-capability-message]')?.focus?.();
    }
  }

  return Object.freeze({
    mount(container) {
      if (!(container instanceof Element)) throw new TypeError('A role-capabilities host element is required.');
      state.container = container;
      render();
      if (!state.loaded && !state.loading) void load();
    },
    reload() { if (!live()) return Promise.resolve(false); return load(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      state.request++;
      state.historyRequest++;
      state.container?.replaceChildren();
      state.container = null;
    },
  });
}
