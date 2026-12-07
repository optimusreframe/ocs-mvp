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

function createElement(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
function samePolicy(a, b) { return FIELDS.every(([key]) => a?.[key] === b?.[key]); }

export function createStaffAccessPoliciesAdmin({ client, onAuthError = () => {}, confirm = (message) => globalThis.confirm?.(message) ?? false, isCurrent = () => true, translate = value => value } = {}) {
  if (!client || typeof client.readAccessPolicies !== 'function' || typeof client.updateAccessPolicy !== 'function'
    || typeof client.readAccessPolicyHistory !== 'function' || typeof client.restoreAccessPolicyHistory !== 'function') {
    throw new TypeError('The authenticated access-policy client is required.');
  }
  const state = { container: null, policies: [], role: 'adjuster', draft: null, loading: false, saving: false, loaded: false,
    error: '', message: '', history: new Map(), cursors: new Map(), historyOpen: false, historyLoading: false,
    historyError: '', request: 0, historyRequest: 0, uncertain: null, stale: false, focusUncertainReview: false };
  let disposed = false;
  const live = () => !disposed && isCurrent();
  const policy = () => state.policies.find((item) => item.role === state.role) || null;
  const dirty = () => Boolean(policy() && !samePolicy(state.draft, policy()));
  const ambiguous = error => !Number.isInteger(error?.status) || error.status === 408 || error.status === 429 || error.status >= 500;
  function handleError(error) {
    if (!live()) return;
    state.error = error?.message || 'No se pudo completar la operación.';
    if (error?.status === 401) void onAuthError(error);
  }
  async function load() {
    if (!live() || state.loading) return false;
    const request = ++state.request;
    state.stale = state.loaded || state.stale;
    state.loading = true; state.error = ''; render();
    let ok = false;
    try {
      const result = await client.readAccessPolicies();
      if (!live() || request !== state.request) return false;
      state.policies = [...result.items]; state.loaded = true; state.draft = { ...policy() }; state.stale = false;
      ok = true;
    } catch (error) {
      if (live() && request === state.request) {
        handleError(error);
        if (state.stale) state.message = 'No se pudo actualizar la política vigente. Se muestra una versión anterior; no guardes ni restaures hasta completar la lectura.';
      }
    }
    finally { if (live() && request === state.request) { state.loading = false; render(); } }
    return ok;
  }
  async function loadHistory({ append = false } = {}) {
    if (!live() || state.loading || state.historyLoading) return false;
    const role = state.role, request = ++state.historyRequest;
    const cursor = append ? state.cursors.get(role) || null : null;
    state.historyLoading = true; state.historyError = ''; render();
    let ok = false;
    try {
      const result = await client.readAccessPolicyHistory(role, { cursor, limit: 25 });
      if (!live() || request !== state.historyRequest || role !== state.role) return false;
      const previous = append ? state.history.get(role) || [] : [];
      const seen = new Set(previous.map((item) => item.version));
      state.history.set(role, [...previous, ...result.items.filter((item) => !seen.has(item.version))]);
      state.cursors.set(role, result.nextCursor);
      ok = true;
      if (state.uncertain?.role === role && state.uncertain.policyReconciled && state.loaded && policy()?.role === role) {
        state.uncertain.reconciled = true;
      }
    } catch (error) {
      if (live() && request === state.historyRequest && role === state.role) {
        state.historyError = error?.message || 'No se pudo leer el historial.';
        if (error?.status === 401) void onAuthError(error);
      }
    } finally { if (live() && request === state.historyRequest) { state.historyLoading = false; render(); } }
    return ok;
  }
  async function reconcileUncertain(attempt) {
    state.uncertain = { ...attempt, policyReconciled: false, reconciled: false };
    state.historyOpen = true;
    state.historyError = '';
    state.history.delete(attempt.role);
    state.cursors.delete(attempt.role);
    state.message = 'No se confirmó el acuse. Se consultarán la política vigente y el historial. La coincidencia de valores no atribuye el cambio a este envío.';
    render();
    const policyRead = await load();
    if (!live() || state.uncertain?.key !== attempt.key) return;
    state.uncertain.policyReconciled = policyRead && state.role === attempt.role;
    if (state.uncertain.policyReconciled) await loadHistory();
    if (!live() || state.uncertain?.key !== attempt.key) return;
    if (state.uncertain.reconciled) {
      state.message = 'Política e historial vigentes consultados. No se repetirá este envío; revisa ambos antes de iniciar otro cambio.';
    }
    state.focusUncertainReview = true;
    renderAndFocusUncertainReview();
  }
  async function save() {
    const current = policy();
    if (!live() || !current || state.loading || state.saving || state.uncertain || state.stale || !dirty()) return;
    const role = state.role, version = current.version;
    const roleName = ROLES.find(([value]) => value === role)?.[1] || role;
    const fields = Object.fromEntries(FIELDS.filter(([key]) => state.draft[key] !== current[key]).map(([key]) => [key, state.draft[key]]));
    const changes = FIELDS.filter(([key]) => Object.hasOwn(fields, key)).map(([key, label, options]) => {
      const valueLabel = value => translate(key === 'mortgageVisibility' && value === 'hidden' ? 'Ocultos' : options[value] || value);
      return `${translate(label)}: ${valueLabel(current[key])} → ${valueLabel(fields[key])}`;
    });
    const prompt = `Guardar reglas de alcance y visibilidad para ${roleName}?\n\nVersión actual: ${version}\n\n${changes.join('\n')}\n\nEl servidor aplicará estos límites a las siguientes solicitudes.`;
    if (!confirm(translate(prompt))) return;
    const key = globalThis.crypto?.randomUUID?.();
    if (!key) throw new Error('No se pudo preparar una clave de actualización segura.');
    state.saving = true; state.error = ''; state.message = ''; render();
    try {
      const updated = await client.updateAccessPolicy(role, version, fields, key);
      if (!live() || state.role !== role) return;
      state.policies = state.policies.map((item) => item.role === updated.role ? updated : item);
      state.draft = { ...updated }; state.message = `Política guardada y auditada · versión ${updated.version}.`;
      state.history.delete(updated.role); state.cursors.delete(updated.role);
      if (state.historyOpen) await loadHistory();
    } catch (error) {
      if (!live()) return;
      if (error?.status === 412) {
        state.stale = true;
        const loaded = await load();
        if (live() && loaded && state.role === role) {
          state.history.delete(role); state.cursors.delete(role);
          if (state.historyOpen) await loadHistory();
          state.message = `La política cambió en el servidor. Se cargó la versión ${policy()?.version}; revisa de nuevo antes de proponer otro cambio.`;
        } else if (live()) state.message = 'La política cambió en el servidor y no se pudo releer. No guardes hasta actualizar la versión vigente.';
      } else if (ambiguous(error)) {
        await reconcileUncertain({ kind: 'update', role, version, fields, key });
      } else handleError(error);
    } finally { if (live()) { state.saving = false; renderAndFocusUncertainReview(); } }
  }
  async function restore(version) {
    const current = policy();
    if (!live() || !current || state.loading || state.saving || state.uncertain || state.stale) return;
    const role = state.role, currentVersion = current.version;
    const roleName = ROLES.find(([value]) => value === role)?.[1] || role;
    const prompt = `Restaurar la versión ${version} de ${roleName} desde la versión actual ${currentVersion}? Se creará una nueva versión auditada y no se borrará la configuración actual.`;
    if (!confirm(translate(prompt))) return;
    const key = globalThis.crypto?.randomUUID?.();
    if (!key) throw new Error('No se pudo preparar una clave de restauración segura.');
    state.saving = true; state.error = ''; state.message = ''; render();
    try {
      const result = await client.restoreAccessPolicyHistory(role, version, currentVersion, key);
      if (!live() || state.role !== role) return;
      state.policies = state.policies.map((item) => item.role === role ? result.policy : item);
      state.draft = { ...result.policy }; state.message = `La versión ${version} se restauró como versión ${result.policy.version}.`;
      state.history.delete(role); state.cursors.delete(role); await loadHistory();
    } catch (error) {
      if (!live()) return;
      if (error?.status === 412) {
        state.stale = true;
        const loaded = await load();
        if (live() && loaded && state.role === role) {
          state.message = `La política cambió en el servidor. Se cargó la versión ${policy()?.version}; vuelve a abrir el historial y revisa antes de restaurar.`;
          state.history.delete(role); state.cursors.delete(role); await loadHistory();
        } else if (live()) state.message = 'La política cambió en el servidor y no se pudo releer. No restaures hasta actualizar la versión vigente.';
      } else if (ambiguous(error)) {
        await reconcileUncertain({ kind: 'restore', role, version: currentVersion, historyVersion: version, key });
      } else handleError(error);
    } finally { if (live()) { state.saving = false; renderAndFocusUncertainReview(); } }
  }
  function render() {
    if (!live()) return;
    const container = state.container;
    if (!container) return;
    const el = (tag, className = '', text = '') => createElement(tag, className, text ? translate(text) : text);
    const roleName = ROLES.find(([value]) => value === state.role)?.[1] || state.role;
    container.replaceChildren();
    
    const root = el('section', 'staff-access-policies');
    root.dataset.accessPolicyState = state.saving ? 'saving' : state.loading || state.historyLoading ? 'loading' : state.stale ? 'stale' : state.loaded ? 'ready' : 'loading';
    const toolbar = el('div', 'staff-access-policy-toolbar');
    const roleLabel = el('label', '', 'Rol de agencia'); const roleSelect = document.createElement('select'); roleSelect.setAttribute('aria-label', translate('Seleccionar rol para política de acceso')); roleSelect.dataset.accessPolicyRole = '';
    for (const [role, label] of ROLES) { const option = document.createElement('option'); option.value = role; option.textContent = translate(label); roleSelect.append(option); }
    roleSelect.value = state.role; roleSelect.disabled = state.loading || state.saving || state.stale || Boolean(state.uncertain);
    roleSelect.addEventListener('change', () => {
      if (state.loading || state.saving || state.stale || state.uncertain) return;
      state.role = roleSelect.value; state.draft = { ...policy() }; state.historyOpen = false; state.historyError = ''; state.historyLoading = false; state.historyRequest++; render();
    });
    roleLabel.append(roleSelect); toolbar.append(roleLabel);
    if (state.loaded || !state.loading) {
      const refresh = el('button', 'btn', state.loading ? 'Actualizando…' : state.loaded ? 'Actualizar' : 'Reintentar lectura de políticas');
      refresh.type = 'button'; refresh.dataset.accessPolicyRefresh = ''; refresh.disabled = state.loading || state.saving;
      refresh.addEventListener('click', () => void load()); toolbar.append(refresh);
    }
    root.append(toolbar, el('p', 'staff-access-policy-note', 'Estas reglas limitan a qué clientes, claims, tareas, datos de contacto, hipotecas, documentos y notas accede cada rol. La API vuelve a aplicar la política por solicitud; los cambios son por agencia y quedan auditados.'));
    if (state.message) { const message = el('p', 'staff-access-policy-summary', state.message); message.setAttribute('role', 'status'); root.append(message); }
    if (state.error) { const error = el('p', 'staff-access-policy-error', state.error); error.setAttribute('role', 'alert'); root.append(error); }
    if (state.loading && !state.loaded) root.append(el('p', 'staff-access-policy-summary', 'Cargando políticas vigentes…'));
    const current = policy();
    if (state.loaded && current) {
      const versionSummary = el('p', 'staff-access-policy-summary', `Versión ${current.version} · actualizado ${new Date(current.updatedAt).toLocaleString()}`);
      versionSummary.dataset.accessPolicyCurrentVersion = String(current.version);
      versionSummary.dataset.accessPolicyCurrentRole = state.role;
      root.append(versionSummary);
      if (state.uncertain) {
        const uncertainPanel = el('section', 'staff-access-policy-uncertain-panel');
        const note = el('p', 'staff-access-policy-summary', state.uncertain.reconciled
          ? 'El acuse sigue sin confirmarse. La política y su historial actuales están cargados; no se atribuye el cambio a este envío. Revisa ambos antes de iniciar otra operación.'
          : 'El acuse sigue sin confirmarse. No repitas la operación. Se necesita releer la política y el historial actuales.');
        note.id = 'staff-access-policy-uncertain-status';
        note.dataset.accessPolicyUncertain = '';
        note.setAttribute('role', 'status');
        uncertainPanel.append(note);
        const reconcile = el('button', 'btn', state.uncertain.reconciled ? 'Confirmar revisión del estado e historial' : 'Reintentar lectura de política e historial');
        reconcile.type = 'button'; reconcile.dataset.accessPolicyUncertainReview = '';
        reconcile.setAttribute('aria-describedby', note.id);
        reconcile.disabled = state.loading || state.historyLoading || state.saving;
        reconcile.addEventListener('click', () => {
          if (!state.uncertain) return;
          if (state.uncertain.reconciled) {
            state.uncertain = null;
            state.message = 'Estado e historial actuales revisados. Una nueva propuesta partirá de la versión vigente.';
            render();
            container.querySelector('[data-access-policy-role]')?.focus();
          } else void reconcileUncertain(state.uncertain);
        });
        uncertainPanel.append(reconcile);
        root.append(uncertainPanel);
      }
      const fields = el('div', 'staff-access-policy-fields');
      for (const [key, label, options] of FIELDS) {
        const wrapper = el('label', 'staff-access-policy-field', label); const select = document.createElement('select'); select.dataset.accessPolicyField = key;
        select.setAttribute('aria-label', translate(label)); select.disabled = state.loading || state.saving || state.stale || Boolean(state.uncertain);
        for (const [value, text] of Object.entries(options)) {
          const option = document.createElement('option'); option.value = value;
          option.textContent = translate(key === 'mortgageVisibility' && value === 'hidden' ? 'Ocultos' : text);
          select.append(option);
        }
        select.value = state.draft?.[key] || current[key];
        select.addEventListener('change', () => {
          if (state.loading || state.saving || state.stale || state.uncertain) return;
          state.draft = { ...state.draft, [key]: select.value };
          const saveButton = container.querySelector('[data-access-policy-save]'); if (saveButton) saveButton.disabled = state.loading || state.saving || state.stale || Boolean(state.uncertain) || !dirty();
          const discard = container.querySelector('[data-access-policy-discard]'); if (discard) discard.disabled = state.loading || state.saving || state.stale || Boolean(state.uncertain) || !dirty();
        });
        wrapper.append(select); fields.append(wrapper);
      }
      root.append(fields);
      const actions = el('div', 'staff-access-policy-actions');
      const saveButton = el('button', 'btn primary', state.saving ? 'Guardando…' : 'Guardar política'); saveButton.type = 'button'; saveButton.dataset.accessPolicySave = ''; saveButton.disabled = state.loading || state.saving || state.stale || Boolean(state.uncertain) || !dirty(); saveButton.addEventListener('click', () => void save()); actions.append(saveButton);
      const discard = el('button', 'btn', 'Descartar cambios'); discard.type = 'button'; discard.dataset.accessPolicyDiscard = ''; discard.disabled = state.loading || state.saving || state.stale || Boolean(state.uncertain) || !dirty(); discard.addEventListener('click', () => { if (state.loading || state.saving || state.stale || state.uncertain) return; state.draft = { ...current }; state.error = ''; render(); }); actions.append(discard);
      const historyButton = el('button', 'btn', state.historyOpen ? 'Ocultar historial' : 'Ver historial'); historyButton.type = 'button'; historyButton.disabled = state.loading || state.saving || state.stale; historyButton.addEventListener('click', () => { if (state.loading || state.saving || state.stale) return; state.historyOpen = !state.historyOpen; render(); if (state.historyOpen && !state.history.has(state.role)) void loadHistory(); }); actions.append(historyButton);
      root.append(actions);
      if (state.historyOpen) {
        const panel = el('section', 'staff-access-policy-history'); panel.append(el('h3', '', `Historial de ${roleName}`));
        if (state.historyError) { const error = el('p', 'staff-access-policy-error', state.historyError); error.setAttribute('role', 'alert'); panel.append(error); const retry = el('button', 'btn', 'Reintentar'); retry.type = 'button'; retry.addEventListener('click', () => void loadHistory()); panel.append(retry); }
        const items = state.history.get(state.role) || [];
        if (state.historyLoading && !items.length) panel.append(el('p', 'staff-access-policy-summary', 'Cargando historial…'));
        for (const item of items) {
          const row = el('article', 'staff-access-policy-history-item'); const summary = el('div');
          summary.append(el('strong', '', `Versión ${item.version} · ${roleName}`), el('p', '', new Date(item.updatedAt).toLocaleString()));
          row.dataset.accessPolicyHistoryVersion = String(item.version);
          const snapshot = el('dl', 'staff-access-policy-history-values');
          for (const [key, label, options] of FIELDS) {
            const name = el('dt', '', label); const value = el('dd', '', options[item[key]] || item[key]);
            snapshot.append(name, value);
          }
          summary.append(snapshot);
          const restoreButton = el('button', 'btn', 'Restaurar como nueva versión'); restoreButton.type = 'button'; restoreButton.dataset.accessPolicyHistoryRestore = String(item.version); restoreButton.disabled = state.loading || state.saving || state.stale || Boolean(state.uncertain) || item.version === current.version; restoreButton.addEventListener('click', () => void restore(item.version));
          row.append(summary, restoreButton); panel.append(row);
        }
        if (!items.length && !state.historyLoading && !state.historyError) panel.append(el('p', 'staff-access-policy-summary', 'No hay versiones previas disponibles.'));
        if (state.cursors.get(state.role)) { const more = el('button', 'btn', state.historyLoading ? 'Cargando…' : 'Cargar más historial'); more.type = 'button'; more.disabled = state.loading || state.historyLoading || state.saving || state.stale; more.addEventListener('click', () => void loadHistory({ append: true })); panel.append(more); }
        root.append(panel);
      }
    }
    container.append(root);
  }
  function renderAndFocusUncertainReview() {
    render();
    if (state.focusUncertainReview && !state.saving && !state.loading && !state.historyLoading) {
      state.focusUncertainReview = false;
      state.container?.querySelector('[data-access-policy-uncertain-review]')?.focus?.();
    }
  }
  return Object.freeze({
    mount(container) { if (!(container instanceof Element)) throw new TypeError('An access-policy host element is required.'); state.container = container; render(); if (!state.loaded && !state.loading) void load(); },
    reload() { if (!live()) return Promise.resolve(false); return load(); },
    dispose() { if (disposed) return; disposed = true; state.request++; state.historyRequest++; state.container?.replaceChildren(); state.container = null; },
  });
}
