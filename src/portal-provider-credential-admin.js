const PROVIDER_CATALOG = Object.freeze({
  gmail: Object.freeze({
    label: 'Gmail',
    publicConfig: Object.freeze({ clientId: 'ocs-demo-client.apps.example.invalid', fromAddress: 'demo@agency.invalid' }),
    secretNames: Object.freeze(['clientSecret', 'refreshToken']),
    secretPaths: Object.freeze(['gmail-client-secret', 'gmail-refresh-token']),
  }),
  vonage: Object.freeze({
    label: 'Vonage',
    publicConfig: Object.freeze({ applicationId: '31111111-1111-4111-8111-111111111111', senderId: 'OCS-DEMO' }),
    secretNames: Object.freeze(['privateKey']),
    secretPaths: Object.freeze(['vonage-application-private-key']),
  }),
});
const STATUS_LABELS = Object.freeze({ pending: 'Pendiente de revisión', approved: 'Aprobada', rejected: 'Rechazada' });

export function buildPortalProviderCredentialDemoPayload({ agencyId, provider, operation, credentialVersion }) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(agencyId ?? ''))) {
    throw new TypeError('Tenant identifier is invalid.');
  }
  const config = PROVIDER_CATALOG[provider];
  if (!config || !['connect', 'rotate', 'revoke'].includes(operation)) throw new TypeError('Unsupported demo provider operation.');
  const version = String(credentialVersion ?? '').trim();
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(version)) throw new TypeError('Credential version is invalid.');
  if (operation === 'revoke') return { provider, operation, credentialVersion: version, publicConfig: {}, secretReferences: {} };
  const prefix = `ocs/tenants/${agencyId}/portal-delivery/${provider}/`;
  return {
    provider,
    operation,
    credentialVersion: version,
    publicConfig: { ...config.publicConfig },
    secretReferences: Object.fromEntries(config.secretNames.map((name, index) => [name, {
      reference: prefix + config.secretPaths[index],
      versionId: 'synthetic-ref-v1',
    }])),
  };
}

export function createPortalProviderCredentialAdmin({ request, documentRef = document, agencyId, confirmAction = message => globalThis.confirm(message) }) {
  if (typeof request !== 'function' || !/^[0-9a-f-]{36}$/i.test(agencyId ?? '')) throw new TypeError('Provider review UI requires a tenant-scoped request adapter.');
  const state = { actor: '', items: [], nextCursor: null, requestId: 0, loading: false, busy: false, loaded: false, error: '', message: '', provider: 'gmail', operation: 'connect', history: { items: [], nextCursor: null, requestId: 0, loading: false, loaded: false, error: '', provider: 'all' } };
  let context = null;
  const current = () => context && context.screen?.isConnected && context.actor === state.actor && context.isAdmin && context.canRead;
  const setError = error => { state.error = error?.message || 'No se pudo completar la solicitud local.'; state.message = ''; render(); };
  async function load({ append = false } = {}) {
    if (!current() || state.loading || (append && !state.nextCursor)) return;
    if (append) state.loading = true;
    else { state.loading = true; state.items = []; state.nextCursor = null; state.error = ''; }
    const token = ++state.requestId, actor = context.actor, cursor = append ? state.nextCursor : null;
    render();
    try {
      const query = new URLSearchParams({ limit: '50' }); if (cursor) query.set('cursor', cursor);
      const result = await request(`/v1/portal-delivery/provider-credentials?${query}`, {}, actor);
      if (token !== state.requestId || actor !== context?.actor || !context?.screen?.isConnected) return;
      if (!result?.body || result.body.externalServices !== false || !Array.isArray(result.body.items)
        || result.body.items.some(item => !item || !['gmail', 'vonage'].includes(item.provider) || !['connect', 'rotate', 'revoke'].includes(item.operation)
          || !['pending', 'approved', 'rejected'].includes(item.status) || !Number.isSafeInteger(item.version)
          || !Number.isSafeInteger(item.verificationFailureStreak) || item.verificationFailureStreak < 0 || item.verificationFailureStreak > 5
          || typeof item.verificationRetryExhausted !== 'boolean'
          || Object.hasOwn(item, 'secretReferences') || Object.hasOwn(item, 'secretValue'))) throw new Error('La API devolvió una proyección de proveedor inválida.');
      state.items = append ? [...state.items, ...result.body.items] : result.body.items;
      state.nextCursor = result.body.nextCursor || null; state.loaded = true; state.error = '';
      state.message = `${state.items.length} solicitud(es) · metadata demo · sin servicios externos.`;
    } catch (error) { if (token === state.requestId) { state.error = error.message; state.loaded = true; } }
    finally { if (token === state.requestId) { state.loading = false; render(); } }
  }
  async function loadHistory({ append = false } = {}) {
    const history = state.history;
    if (!current() || history.loading || (append && !history.nextCursor)) return;
    if (append) history.loading = true;
    else { history.loading = true; history.items = []; history.nextCursor = null; history.error = ''; }
    const token = ++history.requestId, actor = context.actor;
    render();
    try {
      const query = new URLSearchParams({ limit: '25' });
      if (history.nextCursor && append) query.set('cursor', history.nextCursor);
      if (history.provider !== 'all') query.set('provider', history.provider);
      const result = await request(`/v1/portal-delivery/provider-credentials/verification-history?${query}`, {}, actor);
      if (token !== history.requestId || actor !== context?.actor || !context?.screen?.isConnected) return;
      const allowedKeys = ['verificationId','provider','result','outcomeCode','priorCredentialRowVersion','resultingStatus','resultingCredentialRowVersion','checkedAt','recordedAt'];
      if (!result?.body || result.body.externalServices !== false || !Array.isArray(result.body.items)
        || result.body.items.some(item => !item || Object.keys(item).sort().join(',') !== [...allowedKeys].sort().join(',')
          || !/^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.test(item.verificationId)
          || !['gmail','vonage'].includes(item.provider) || !['verified','failed'].includes(item.result)
          || item.outcomeCode !== (item.result === 'verified' ? 'verification_verified' : 'verification_failed')
          || !Number.isSafeInteger(item.priorCredentialRowVersion) || item.priorCredentialRowVersion < 1
          || !Number.isSafeInteger(item.resultingCredentialRowVersion) || item.resultingCredentialRowVersion <= item.priorCredentialRowVersion
          || item.resultingStatus !== (item.result === 'verified' ? 'active' : 'awaiting_verification')
          || !Number.isFinite(Date.parse(item.checkedAt)) || !Number.isFinite(Date.parse(item.recordedAt)))) throw new Error('La API devolvió un historial de verificación inválido.');
      history.items = append ? [...history.items, ...result.body.items] : result.body.items;
      history.nextCursor = result.body.nextCursor || null; history.loaded = true; history.error = '';
    } catch (error) { if (token === history.requestId) { history.error = error.message; history.loaded = true; } }
    finally { if (token === history.requestId) { history.loading = false; render(); } }
  }
  async function submit() {
    if (!current() || state.busy) return;
    const operation = state.operation, provider = state.provider;
    const latestApproved = [...state.items].reverse().find(item => item.provider === provider && item.status === 'approved');
    const credentialVersion = operation === 'revoke' ? latestApproved?.credentialVersion : `synthetic-credential-${Date.now()}`;
    if (operation === 'revoke' && !credentialVersion) { state.error = 'No existe una solicitud aprobada para revocar en esta demo.'; state.message = ''; render(); return; }
    let payload;
    try { payload = buildPortalProviderCredentialDemoPayload({ agencyId, provider, operation, credentialVersion }); }
    catch (error) { setError(error); return; }
    state.busy = true; state.error = ''; state.message = 'Guardando solicitud local…'; render();
    const actor = context.actor;
    try {
      const result = await request('/v1/portal-delivery/provider-credentials', {
        method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify(payload),
      }, actor);
      if (actor !== context?.actor) return;
      if (result?.body?.externalServices !== false) throw new Error('La API no confirmó el límite local de servicios externos.');
      state.message = 'Solicitud registrada para revisión. Sus referencias son sintéticas; no se contactó ningún proveedor.';
      state.error = ''; state.loaded = false;
    } catch (error) { if (actor === context?.actor) { state.error = error.message; state.message = ''; } }
    finally { if (actor === context?.actor) { state.busy = false; render(); if (!state.error) void load(); } }
  }
  async function decide(item, decision) {
    if (!current() || state.busy || item.requestedByMe || item.status !== 'pending' || !context.canDecide) return;
    const action = decision === 'approve' ? 'aprobar' : 'rechazar';
    if (!confirmAction(`¿${action} esta solicitud de ${PROVIDER_CATALOG[item.provider].label}? La aprobación de conectar/rotar solo la dejará awaiting_verification; no conectará servicios.`)) return;
    state.busy = true; state.error = ''; state.message = 'Guardando decisión…'; render();
    const actor = context.actor;
    try {
      const result = await request(`/v1/portal-delivery/provider-credentials/${encodeURIComponent(item.requestId)}/decision`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'if-match': `"${item.version}"`, 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({ decision }),
      }, actor);
      if (actor !== context?.actor) return;
      state.message = result.body.activationState === 'awaiting_verification'
        ? 'Aprobada: awaiting_verification. No activa, sin conexión ni envíos.'
        : decision === 'reject' ? 'Solicitud rechazada. No hubo cambios en servicios externos.' : 'Revocación registrada localmente.';
      state.error = ''; state.loaded = false;
    } catch (error) { if (actor === context?.actor) { state.error = error.message; state.message = ''; } }
    finally { if (actor === context?.actor) { state.busy = false; render(); if (!state.error) void load(); } }
  }
  function el(tag, text, className) { const node = documentRef.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; }
  function render() {
    if (!context?.screen?.isConnected) return;
    let panel = context.screen.querySelector('[data-portal-provider-credential-admin]');
    if (!panel) { panel = el('section', undefined, 'card portal-provider-credential-admin'); panel.dataset.portalProviderCredentialAdmin = ''; panel.setAttribute('aria-labelledby', 'portal-provider-credential-admin-title'); context.screen.append(panel); }
    panel.replaceChildren();
    const heading = el('h2', 'Integraciones de entrega · Admin', 'cardtitle'); heading.id = 'portal-provider-credential-admin-title'; panel.append(heading);
    const warning = el('p', 'Demo local. Este panel usa exclusivamente IDs y versiones ficticias example.invalid; nunca ingreses secretos. No hay cuentas conectadas, no se leen emails ni se envían SMS.', 'smalltxt'); warning.setAttribute('role', 'note'); panel.append(warning);
    if (!context.isAdmin) { panel.append(el('p', 'Solo un Admin activo puede revisar metadata de proveedor.', 'smalltxt')); return; }
    if (!context.canRead) { panel.append(el('p', 'Tu rol demo necesita approvals.read para consultar solicitudes de proveedor.', 'smalltxt')); return; }
    const controls = el('div', undefined, 'portal-provider-credential-controls');
    const refresh = el('button', state.loading ? 'Cargando…' : 'Actualizar solicitudes', 'btn sm'); refresh.type = 'button'; refresh.disabled = state.loading || state.busy; refresh.addEventListener('click', () => void load()); controls.append(refresh);
    const reviewer = el('button', context.reviewerMode ? 'Volver al Admin solicitante' : 'Cambiar a Admin revisor demo', 'btn sm'); reviewer.type = 'button'; reviewer.setAttribute('aria-pressed', String(Boolean(context.reviewerMode))); reviewer.disabled = state.busy; reviewer.addEventListener('click', () => context.onReviewerToggle?.()); controls.append(reviewer); panel.append(controls);
    const status = el('p', state.loading ? 'Cargando solicitudes…' : state.error || state.message || `${state.items.length} solicitud(es) · datos demo`, 'smalltxt'); status.setAttribute('role', state.error ? 'alert' : 'status'); panel.append(status);
    if (!state.loading && state.error) { const retry = el('button', 'Reintentar', 'btn sm'); retry.type = 'button'; retry.addEventListener('click', () => void load()); panel.append(retry); }
    if (context.canWrite) {
      const form = el('form', undefined, 'portal-provider-credential-form'); form.dataset.portalProviderCredentialForm = '';
      const providerLabel = el('label', undefined, 'field'); providerLabel.append(documentRef.createTextNode('Proveedor')); const provider = el('select'); provider.name = 'provider';
      for (const [value, label] of [['gmail', 'Gmail · demo'], ['vonage', 'Vonage · demo']]) { const option = el('option', label); option.value = value; provider.append(option); } provider.value = state.provider;
      provider.addEventListener('change', () => { state.provider = provider.value; render(); }); providerLabel.append(provider); form.append(providerLabel);
      const operationLabel = el('label', undefined, 'field'); operationLabel.append(documentRef.createTextNode('Acción local')); const operation = el('select'); operation.name = 'operation';
      for (const [value, label] of [['connect', 'Proponer alta'], ['rotate', 'Proponer rotación'], ['revoke', 'Proponer revocación']]) { const option = el('option', label); option.value = value; operation.append(option); } operation.value = state.operation;
      operation.addEventListener('change', () => { state.operation = operation.value; render(); }); operationLabel.append(operation); form.append(operationLabel);
      const details = state.operation === 'revoke' ? 'Revocar solo actualizará el estado y limpiará referencias guardadas en la demo.' : state.provider === 'gmail'
        ? 'Metadata ficticia: ocs-demo-client.apps.example.invalid · demo@agency.invalid. Referencias fijas synthetic-ref-v1; no contienen tokens.'
        : 'Metadata ficticia: application ID demo y sender OCS-DEMO. Referencia fija synthetic-ref-v1; no contiene una private key.';
      form.append(el('p', details, 'smalltxt'));
      const submitButton = el('button', state.busy ? 'Guardando…' : 'Registrar solicitud demo', 'btn sm primary'); submitButton.type = 'submit'; submitButton.disabled = state.busy || state.loading; form.append(submitButton);
      form.addEventListener('submit', event => { event.preventDefault(); void submit(); }); panel.append(form);
    } else panel.append(el('p', 'Tu rol demo no tiene approvals.write y approvals.read para solicitar metadata.', 'smalltxt'));
    const queueTitle = el('h3', 'Solicitudes del tenant demo', 'cardtitle'); panel.append(queueTitle);
    if (!state.loading && state.loaded && !state.items.length && !state.error) panel.append(el('p', 'No hay solicitudes de proveedor en esta agencia demo.', 'smalltxt'));
    const queue = el('div', undefined, 'portal-provider-credential-queue');
    for (const item of state.items) {
      const card = el('article', undefined, 'portal-provider-credential-item');
      card.append(el('strong', `${PROVIDER_CATALOG[item.provider].label} · ${item.operation} · ${STATUS_LABELS[item.status]}`));
      card.append(el('p', `Versión ${item.credentialVersion} · metadata tenant demo · ${item.activationState}`, 'smalltxt'));
      if (item.activationState === 'awaiting_verification' && item.verificationFailureStreak > 0) {
        const failureStatus = item.verificationRetryExhausted
          ? `Se alcanzó el límite de ${item.verificationFailureStreak}/5 verificaciones fallidas. Requiere revisar y rotar la versión de credencial antes de reintentar; no se contacta ningún servicio.`
          : `Verificaciones fallidas consecutivas: ${item.verificationFailureStreak}/5. Se detendrán al llegar al límite.`;
        const failureNote = el('p', failureStatus, 'smalltxt');
        failureNote.setAttribute('role', item.verificationRetryExhausted ? 'alert' : 'status');
        card.append(failureNote);
      }
      if (item.status === 'pending' && item.requestedByMe) card.append(el('p', 'Revisor distinto requerido.', 'smalltxt'));
      if (item.status === 'pending' && !item.requestedByMe && context.canDecide && !item.reviewedByMe) {
        const actions = el('div', undefined, 'portal-provider-credential-actions');
        for (const [decision, label] of [['approve', 'Aprobar'], ['reject', 'Rechazar']]) { const button = el('button', label, 'btn sm'); button.type = 'button'; button.disabled = state.busy; button.addEventListener('click', () => void decide(item, decision)); actions.append(button); }
        card.append(actions);
      }
      queue.append(card);
    }
    panel.append(queue);
    if (state.nextCursor) { const more = el('button', state.loading ? 'Cargando…' : 'Cargar más solicitudes', 'btn sm'); more.type = 'button'; more.disabled = state.loading || state.busy; more.addEventListener('click', () => void load({ append: true })); panel.append(more); }
    if (!state.loading && !state.loaded && !state.error && !state.actor) void load();
    const historyTitle = el('h3', 'Historial de verificaciones', 'cardtitle'); panel.append(historyTitle);
    panel.append(el('p', 'Resultados y versiones de fila solamente. El ledger es append-only; esta vista no elimina evidencia histórica ni muestra localizadores, secretos o errores internos.', 'smalltxt'));
    const retentionNotice = context.language === 'en'
      ? 'Production retention: not configured. The demo preserves this append-only ledger and runs no purge.'
      : 'Retención productiva: no configurada. La demo conserva este ledger append-only y no ejecuta purgas.';
    const retentionStatus = el('p', retentionNotice, 'smalltxt'); retentionStatus.setAttribute('role', 'note'); panel.append(retentionStatus);
    const historyFilterLabel = el('label', undefined, 'field'); historyFilterLabel.append(documentRef.createTextNode('Proveedor en el historial'));
    const historyFilter = el('select'); historyFilter.name = 'verificationHistoryProvider'; historyFilter.setAttribute('aria-label', 'Proveedor en el historial de verificaciones');
    for (const [value, label] of [['all','Todos'],['gmail','Gmail'],['vonage','Vonage']]) { const option = el('option', label); option.value = value; historyFilter.append(option); }
    historyFilter.value = state.history.provider;
    historyFilter.addEventListener('change', () => { state.history.provider = historyFilter.value; state.history.requestId++; state.history.items = []; state.history.nextCursor = null; state.history.loaded = false; state.history.error = ''; void loadHistory(); });
    historyFilterLabel.append(historyFilter); panel.append(historyFilterLabel);
    const historyStatus = el('p', state.history.loading ? 'Cargando historial…' : state.history.error || `${state.history.items.length} resultado(s) en esta página · sin servicios externos.`, 'smalltxt');
    historyStatus.setAttribute('role', state.history.error ? 'alert' : 'status'); panel.append(historyStatus);
    if (!state.history.loading && state.history.error) { const retryHistory = el('button', 'Reintentar historial', 'btn sm'); retryHistory.type = 'button'; retryHistory.addEventListener('click', () => void loadHistory()); panel.append(retryHistory); }
    if (!state.history.loading && state.history.loaded && !state.history.items.length && !state.history.error) panel.append(el('p', 'No hay verificaciones registradas para este filtro.', 'smalltxt'));
    const historyList = el('div', undefined, 'portal-provider-credential-queue'); historyList.setAttribute('aria-label', 'Resultados de verificación del proveedor');
    for (const item of state.history.items) {
      const entry = el('article', undefined, 'portal-provider-credential-item');
      entry.append(el('strong', `${PROVIDER_CATALOG[item.provider].label} · ${item.result === 'verified' ? 'Verificada' : 'Fallida'}`));
      entry.append(el('p', `Row-version ${item.priorCredentialRowVersion} → ${item.resultingCredentialRowVersion} · ${item.resultingStatus}`, 'smalltxt'));
      entry.append(el('p', `Comprobada ${new Date(item.checkedAt).toLocaleString()} · registrada ${new Date(item.recordedAt).toLocaleString()}`, 'smalltxt'));
      historyList.append(entry);
    }
    panel.append(historyList);
    if (state.history.nextCursor) { const moreHistory = el('button', state.history.loading ? 'Cargando…' : 'Cargar más historial', 'btn sm'); moreHistory.type = 'button'; moreHistory.disabled = state.history.loading; moreHistory.addEventListener('click', () => void loadHistory({ append: true })); panel.append(moreHistory); }
  }
  return {
    render(nextContext) {
      const actor = nextContext.actor || '';
      if ((state.actor && state.actor !== actor) || (context?.canRead && !nextContext.canRead)) { state.requestId++; state.history.requestId++; state.items = []; state.nextCursor = null; state.loaded = false; state.loading = false; state.error = ''; state.message = ''; state.busy = false; Object.assign(state.history,{items:[],nextCursor:null,loading:false,loaded:false,error:'',provider:'all'}); }
      state.actor = actor;
      context = nextContext;
      render();
      if (context.isAdmin && actor && !state.loaded && !state.loading && !state.error) void load();
      if (context.isAdmin && context.canRead && actor && !state.history.loaded && !state.history.loading && !state.history.error) void loadHistory();
    },
    reset() { state.requestId++; state.history.requestId++; state.actor = ''; state.items = []; state.nextCursor = null; state.loading = false; state.busy = false; state.loaded = false; state.error = ''; Object.assign(state.history,{items:[],nextCursor:null,loading:false,loaded:false,error:'',provider:'all'}); context = null; },
  };
}
