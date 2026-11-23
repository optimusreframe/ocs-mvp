export const PLATFORM_OPERATOR_CAPABILITIES = Object.freeze([
  'platform.agencies.manage',
  'platform.billing.manage',
  'platform.operators.manage',
  'platform.contact_keys.manage',
  'platform.support_access.request',
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STATUSES = new Set(['active', 'suspended', 'revoked']);
const KEY_REQUEST_STATUSES = new Set(['requested', 'approved', 'rejected', 'expired', 'cancelled']);
const KEY_CHANGE_REASONS = new Set(['initial_setup', 'planned_rotation', 'recovery_restore']);
const CAPABILITIES = new Set(PLATFORM_OPERATOR_CAPABILITIES);

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasExactKeys(value, keys) {
  return isRecord(value) && Object.keys(value).sort().join('|') === [...keys].sort().join('|');
}

export function validatePlatformOperatorSession(value) {
  if (!hasExactKeys(value, ['authenticated', 'principalId', 'capabilities', 'version', 'authenticatedAt'])
    || value.authenticated !== true || typeof value.principalId !== 'string' || !UUID.test(value.principalId) || !Number.isInteger(value.version) || value.version < 1
    || typeof value.authenticatedAt !== 'string' || !Number.isFinite(Date.parse(value.authenticatedAt))
    || !Array.isArray(value.capabilities) || value.capabilities.length > CAPABILITIES.size
    || value.capabilities.some((item) => !CAPABILITIES.has(item))
    || new Set(value.capabilities).size !== value.capabilities.length) return null;
  return Object.freeze({ authenticated: true, principalId:value.principalId, version: value.version, authenticatedAt:value.authenticatedAt, capabilities: Object.freeze([...value.capabilities]) });
}

export function validatePlatformOperator(value) {
  if (!hasExactKeys(value, ['principalId', 'status', 'capabilities', 'version', 'updatedAt'])
    || typeof value.principalId !== 'string' || !UUID.test(value.principalId)
    || !STATUSES.has(value.status) || !Number.isInteger(value.version) || value.version < 1
    || typeof value.updatedAt !== 'string' || !Number.isFinite(Date.parse(value.updatedAt))
    || !Array.isArray(value.capabilities) || value.capabilities.length > CAPABILITIES.size
    || value.capabilities.some((item) => !CAPABILITIES.has(item))
    || new Set(value.capabilities).size !== value.capabilities.length) return null;
  return Object.freeze({ ...value, capabilities: Object.freeze([...value.capabilities]) });
}

export function validateContactKeyRegistrationRequest(value) {
  if (!hasExactKeys(value, ['id','requesterId','keyIds','reasonCode','status','reviewedBy','decisionReason','version','createdAt','expiresAt','reviewedAt'])
    || typeof value.id !== 'string' || !UUID.test(value.id)
    || typeof value.requesterId !== 'string' || !UUID.test(value.requesterId)
    || !Array.isArray(value.keyIds) || value.keyIds.length < 1 || value.keyIds.length > 8
    || value.keyIds.some((keyId) => typeof keyId !== 'string' || !/^[A-Za-z0-9._-]{1,32}$/.test(keyId))
    || new Set(value.keyIds).size !== value.keyIds.length || !KEY_CHANGE_REASONS.has(value.reasonCode)
    || !KEY_REQUEST_STATUSES.has(value.status) || !Number.isInteger(value.version) || value.version < 1
    || !Number.isFinite(Date.parse(value.createdAt)) || !Number.isFinite(Date.parse(value.expiresAt))
    || (value.reviewedAt !== null && !Number.isFinite(Date.parse(value.reviewedAt)))
    || (value.reviewedBy !== null && (typeof value.reviewedBy !== 'string' || !UUID.test(value.reviewedBy)))
    || (value.decisionReason !== null && (typeof value.decisionReason !== 'string' || value.decisionReason.length > 500))) return null;
  return Object.freeze({ ...value, keyIds: Object.freeze([...value.keyIds]) });
}

function apiError(status, body) {
  const messages = {
    401: 'La sesión expiró o no está iniciada. Vuelve a autenticarte.',
    403: typeof body?.detail === 'string' && body.detail.length <= 240 ? body.detail : 'No tienes el permiso global necesario para esta acción.',
    409: 'El estado cambió o existe una restricción de seguridad. Actualiza la lista.',
    412: 'Otro administrador modificó este operador. Actualiza y revisa la versión actual.',
    422: 'La identidad no está activa o verificada y no se puede habilitar.',
    503: 'El proveedor de identidad o el API local no está disponible.',
  };
  const message = messages[status] || (typeof body?.detail === 'string' && body.detail.length <= 240 ? body.detail : 'La solicitud no pudo completarse.');
  return Object.assign(new Error(message), { status });
}

export function createPlatformOperatorClient({ fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required.');

  async function request(path, { method = 'GET', body, version, idempotencyKey } = {}) {
    const response = await fetchImpl(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(version ? { 'if-match': `"${version}"` } : {}),
        ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    let payload = null;
    try { payload = await response.json(); } catch {}
    if (!response.ok) throw apiError(response.status, payload);
    return payload;
  }

  return Object.freeze({
    async readSession() {
      const session = validatePlatformOperatorSession(await request('/v1/platform/session'));
      if (!session) throw new Error('La respuesta de sesión global no pasó la validación.');
      return session;
    },
    async list() {
      const payload = await request('/v1/platform/operators');
      if (!hasExactKeys(payload, ['items']) || !Array.isArray(payload.items) || payload.items.length > 1000) {
        throw new Error('La lista de operadores no pasó la validación.');
      }
      const items = payload.items.map(validatePlatformOperator);
      if (items.some((item) => !item) || new Set(items.map((item) => item.principalId)).size !== items.length) {
        throw new Error('La lista contiene operadores incompletos o repetidos.');
      }
      return Object.freeze(items);
    },
    async create({ principalId, capabilities }) {
      if (typeof principalId !== 'string' || !UUID.test(principalId)
        || !Array.isArray(capabilities) || capabilities.length > CAPABILITIES.size
        || capabilities.some((item) => !CAPABILITIES.has(item)) || new Set(capabilities).size !== capabilities.length) {
        throw new Error('Revisa el UUID y las capacidades seleccionadas.');
      }
      const operator = validatePlatformOperator(await request('/v1/platform/operators', {
        method: 'POST', body: { principalId, capabilities },
      }));
      if (!operator) throw new Error('El operador creado no pasó la validación de respuesta.');
      return operator;
    },
    async update(operator, { status, capabilities }) {
      if (!validatePlatformOperator(operator) || !STATUSES.has(status)
        || !Array.isArray(capabilities) || capabilities.length > CAPABILITIES.size
        || capabilities.some((item) => !CAPABILITIES.has(item)) || new Set(capabilities).size !== capabilities.length) {
        throw new Error('Revisa el estado y las capacidades antes de guardar.');
      }
      const updated = validatePlatformOperator(await request(`/v1/platform/operators/${encodeURIComponent(operator.principalId)}`, {
        method: 'PATCH', version: operator.version, body: { status, capabilities },
      }));
      if (!updated) throw new Error('El operador actualizado no pasó la validación de respuesta.');
      return updated;
    },
    async listKeyRegistrationRequests() {
      const payload = await request('/v1/platform/contact-challenge-key-requests');
      if (!hasExactKeys(payload, ['items']) || !Array.isArray(payload.items) || payload.items.length > 100) throw new Error('La bandeja de registro de claves no pasó la validación.');
      const items = payload.items.map(validateContactKeyRegistrationRequest);
      if (items.some((item) => !item) || new Set(items.map((item) => item.id)).size !== items.length) throw new Error('La bandeja contiene solicitudes incompletas o repetidas.');
      return Object.freeze(items);
    },
    async requestKeyRegistration({ reasonCode, idempotencyKey = globalThis.crypto?.randomUUID?.() } = {}) {
      if (!KEY_CHANGE_REASONS.has(reasonCode) || typeof idempotencyKey !== 'string' || idempotencyKey.length < 16 || idempotencyKey.length > 128) throw new Error('Selecciona un motivo permitido y conserva una clave de repetición válida.');
      const item = validateContactKeyRegistrationRequest(await request('/v1/platform/contact-challenge-key-requests', { method: 'POST', body: { reasonCode }, idempotencyKey }));
      if (!item) throw new Error('La solicitud creada no pasó la validación de respuesta.');
      return item;
    },
    async decideKeyRegistration(item, { decision, reason }) {
      if (!validateContactKeyRegistrationRequest(item) || !['approved','rejected'].includes(decision)
        || typeof reason !== 'string' || reason.trim().length < 10 || reason.length > 500) throw new Error('Revisa la decisión y el motivo antes de continuar.');
      const reviewed = validateContactKeyRegistrationRequest(await request(`/v1/platform/contact-challenge-key-requests/${encodeURIComponent(item.id)}/decision`, {
        method: 'POST', version: item.version, body: { decision, reason: reason.trim() },
      }));
      if (!reviewed) throw new Error('La decisión no pasó la validación de respuesta.');
      return reviewed;
    },
    async cancelKeyRegistration(item) {
      if (!validateContactKeyRegistrationRequest(item) || item.status !== 'requested') throw new Error('La solicitud ya no se puede cancelar.');
      const cancelled = validateContactKeyRegistrationRequest(await request(`/v1/platform/contact-challenge-key-requests/${encodeURIComponent(item.id)}/cancel`, {
        method:'POST',version:item.version,
      }));
      if (!cancelled) throw new Error('La cancelación no pasó la validación de respuesta.');
      return cancelled;
    },
  });
}

const CAPABILITY_LABELS = Object.freeze({
  'platform.agencies.manage': 'Administrar agencias',
  'platform.billing.manage': 'Administrar facturación',
  'platform.operators.manage': 'Administrar operadores',
  'platform.contact_keys.manage': 'Operar registro de claves de verificación',
  'platform.support_access.request': 'Solicitar acceso temporal de soporte',
});

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function mountPlatformOperatorAdmin(root, { client = createPlatformOperatorClient(), location = globalThis.location } = {}) {
  if (!root) return () => {};
  // This screen uses real authenticated API actions; keep the legacy document-wide
  // demo click fallback from converting its controls into local simulations.
  root.addEventListener('click', (event) => event.stopPropagation());
  let state = { status: 'idle', message: '', session: null, operators: [], keyRequests: [], editing: null, saving: false };
  const render = () => {
    root.replaceChildren();
    const header = element('div', undefined, 'platform-operator-header');
    header.append(element('p', 'Las capacidades OIDC separan la administración de operadores del control del registro de claves. La vista Superadmin de demo no concede permisos.', 'smalltxt'));
    const status = element('p', state.message, state.status === 'error' ? 'ocs-platform-error' : 'ocs-staff-auth-note');
    status.setAttribute('role', state.status === 'error' ? 'alert' : 'status');
    header.append(status);
    const actions = element('div', undefined, 'actions');
    const connect = element('button', state.status === 'idle' || state.status === 'error' ? 'Verificar sesión global' : 'Actualizar vistas autorizadas', 'btn');
    connect.type = 'button'; connect.disabled = state.status === 'loading' || state.saving;
    connect.addEventListener('click', () => void load());
    actions.append(connect);
    if (state.status === 'unauthenticated') {
      const login = element('button', 'Iniciar sesión segura', 'btn primary'); login.type = 'button';
      login.addEventListener('click', () => location?.assign('/v1/auth/oidc/start'));
      actions.append(login);
    }
    root.append(header, actions);

    if (state.session && !state.session.capabilities.some((capability) => ['platform.operators.manage','platform.contact_keys.manage'].includes(capability))) {
      const denied = element('p', 'La sesión está activa, pero carece de capacidades para administrar operadores o registro de claves.', 'ocs-staff-auth-note');
      denied.setAttribute('role', 'status'); root.append(denied); return;
    }
    if (!state.session || state.status === 'loading') return;

    if (state.session.capabilities.includes('platform.operators.manage')) {
    const form = element('form', undefined, 'platform-operator-create');
    const principalLabel = element('label', 'UUID de una identidad OIDC ya verificada');
    const principal = element('input'); principal.name = 'principalId'; principal.type = 'text'; principal.required = true; principal.maxLength = 36; principal.pattern = UUID.source; principal.autocomplete = 'off';
    principalLabel.append(principal); form.append(principalLabel);
    const capabilityGroup = element('fieldset'); capabilityGroup.append(element('legend', 'Capacidades globales'));
    for (const capability of PLATFORM_OPERATOR_CAPABILITIES) {
      const label = element('label'); const checkbox = element('input'); checkbox.type = 'checkbox'; checkbox.name = 'capabilities'; checkbox.value = capability;
      label.append(checkbox, document.createTextNode(CAPABILITY_LABELS[capability])); capabilityGroup.append(label);
    }
    form.append(capabilityGroup);
    const submit = element('button', state.saving ? 'Guardando…' : 'Dar de alta operador', 'btn primary'); submit.type = 'submit'; submit.disabled = state.saving; form.append(submit);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      const capabilities = [...form.querySelectorAll('input[name="capabilities"]:checked')].map((input) => input.value);
      if (!capabilities.length) { state = { ...state, status: 'error', message: 'Selecciona al menos una capacidad.' }; render(); return; }
      state = { ...state, saving: true, message: 'Guardando el alta con el API local…' }; render();
      try {
        await client.create({ principalId: principal.value.trim(), capabilities });
        state = { ...state, saving: false, status: 'ready', message: 'Operador creado y auditado por el servidor.' };
        await load();
      } catch (error) { state = { ...state, saving: false, status: error.status === 401 ? 'unauthenticated' : 'error', message: error.message }; render(); }
    });
    root.append(form);

    }

    if (state.session.capabilities.includes('platform.contact_keys.manage')) {
    const keyPanel = element('section', undefined, 'platform-key-requests card');
    const keyHeading = element('div', undefined, 'cardhead');
    keyHeading.append(element('div', 'Registro de claves de verificación', 'cardtitle'));
    keyHeading.append(element('span', 'Control dual · API local', 'pill amber'));
    keyPanel.append(keyHeading);
    keyPanel.append(element('p', 'La solicitud solo registra IDs y compromisos SHA-256. Nunca muestra ni envía claves; una persona operadora distinta debe aprobarla. No se conecta ningún servicio externo.', 'smalltxt'));
    const keyForm = element('form', undefined, 'platform-key-request-form');
    const reasonLabel = element('label', 'Motivo de cambio de keyring'); const reasonSelect = element('select'); reasonSelect.name = 'reasonCode';
    for (const [value,labelText] of [['initial_setup','Configuración inicial'],['planned_rotation','Rotación planificada'],['recovery_restore','Recuperación/restauración']]) { const option=element('option',labelText);option.value=value;reasonSelect.append(option); }
    reasonLabel.append(reasonSelect); keyForm.append(reasonLabel);
    const requestKeyButton = element('button', state.saving ? 'Guardando…' : 'Solicitar registro de claves', 'btn'); requestKeyButton.type='submit';requestKeyButton.disabled=state.saving||state.status==='loading';keyForm.append(requestKeyButton);
    keyForm.addEventListener('submit', async (event) => {
      event.preventDefault(); state={...state,saving:true,message:'Creando solicitud local…'};render();
      try { await client.requestKeyRegistration({reasonCode:reasonSelect.value});state={...state,saving:false,status:'ready',message:'Solicitud creada; requiere revisión por otra persona operadora.'};await load(); }
      catch(error){state={...state,saving:false,status:error.status===401?'unauthenticated':'error',message:error.message};render();}
    });
    keyPanel.append(keyForm);
    const keyList = element('div', undefined, 'platform-key-request-list');
    if (!state.keyRequests.length) keyList.append(element('p', 'No hay solicitudes de registro para mostrar.', 'ocs-staff-auth-note'));
    for (const item of state.keyRequests) {
      const card=element('article',undefined,'platform-key-request card');
      card.append(element('h3',`Solicitud ${item.id}`));
      const expired=item.status==='requested'&&Date.parse(item.expiresAt)<=Date.now();
      const displayStatus=expired?'expired':item.status;
      card.append(element('p',`Estado: ${displayStatus} · versión ${item.version} · motivo: ${item.reasonCode}`,'smalltxt'));
      card.append(element('p',`Solicitó: ${item.requesterId} · claves: ${item.keyIds.join(', ')}`,'smalltxt'));
      card.append(element('p',`Vence: ${new Date(item.expiresAt).toLocaleString()}${item.decisionReason?` · decisión: ${item.decisionReason}`:''}`,'smalltxt'));
      if(item.status==='requested'&&!expired){
        const controls=element('div',undefined,'actions');
        if(item.requesterId===state.session.principalId){
          const cancel=element('button','Cancelar mi solicitud','btn');cancel.type='button';cancel.disabled=state.saving||state.status==='loading';
          cancel.addEventListener('click',async()=>{
            if(!globalThis.confirm(`¿Confirmas cancelar tu solicitud ${item.id}?`))return;
            state={...state,saving:true,message:'Cancelando solicitud…'};render();
            try{await client.cancelKeyRegistration(item);state={...state,saving:false,status:'ready',message:'Solicitud cancelada y auditada.'};await load();}
            catch(error){state={...state,saving:false,status:error.status===401?'unauthenticated':'error',message:error.message};render();}
          });controls.append(cancel);
        }
        if(item.requesterId!==state.session.principalId)for(const [decision,labelText,reason] of [['approved','Aprobar solicitud','Revisión independiente completada; el keyring coincide con la solicitud.'],['rejected','Rechazar solicitud','El operador revisor rechazó la solicitud de cambio.']]){
          const button=element('button',labelText,decision==='approved'?'btn primary':'btn');button.type='button';button.disabled=state.saving||state.status==='loading';
          button.addEventListener('click',async()=>{
            if(!globalThis.confirm(`¿Confirmas ${decision==='approved'?'aprobar':'rechazar'} la solicitud ${item.id} en el API local?`))return;
            state={...state,saving:true,message:'Registrando decisión independiente…'};render();
            try{await client.decideKeyRegistration(item,{decision,reason});state={...state,saving:false,status:'ready',message:'Decisión guardada y auditada.'};await load();}
            catch(error){state={...state,saving:false,status:error.status===401?'unauthenticated':'error',message:error.message};render();}
          });controls.append(button);
        }
        card.append(controls);
      }
      keyList.append(card);
    }
    keyPanel.append(keyList);root.append(keyPanel);

    }

    if (state.session.capabilities.includes('platform.operators.manage')) {
    const list = element('div', undefined, 'platform-operator-list');
    if (!state.operators.length) list.append(element('p', 'No hay operadores para mostrar.', 'ocs-staff-auth-note'));
    for (const operator of state.operators) {
      const card = element('article', undefined, 'card platform-operator-card');
      const title = element('h3', operator.principalId);
      const meta = element('p', `Estado: ${operator.status} · versión ${operator.version} · actualizado ${new Date(operator.updatedAt).toLocaleString()}`);
      card.append(title, meta);
      const editForm = element('form');
      const currentStatus = element('select'); currentStatus.name = 'status';
      for (const [value, labelText] of [['active','Activo'],['suspended','Suspendido'],['revoked','Revocado']]) { const option = element('option', labelText); option.value = value; option.selected = value === operator.status; currentStatus.append(option); }
      const statusLabel = element('label', 'Estado'); statusLabel.append(currentStatus); editForm.append(statusLabel);
      const capGroup = element('fieldset'); capGroup.append(element('legend', 'Capacidades'));
      for (const capability of PLATFORM_OPERATOR_CAPABILITIES) { const label = element('label'); const checkbox = element('input'); checkbox.type='checkbox';checkbox.name='capabilities';checkbox.value=capability;checkbox.checked=operator.capabilities.includes(capability);label.append(checkbox,document.createTextNode(CAPABILITY_LABELS[capability]));capGroup.append(label); }
      editForm.append(capGroup);
      const save = element('button', state.saving && state.editing === operator.principalId ? 'Guardando…' : 'Guardar cambios', 'btn'); save.type='submit'; save.disabled=state.saving; editForm.append(save);
      editForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const statusValue = currentStatus.value;
        if (['suspended','revoked'].includes(statusValue) && statusValue !== operator.status
          && !globalThis.confirm(`¿Confirmas cambiar el operador ${operator.principalId} a ${statusValue}?`)) return;
        const capabilities = [...editForm.querySelectorAll('input[name="capabilities"]:checked')].map((input) => input.value);
        state = { ...state, saving: true, editing: operator.principalId, message: 'Guardando cambios versionados…' }; render();
        try { await client.update(operator, { status: statusValue, capabilities });state={...state,saving:false,editing:null,status:'ready',message:'Cambios guardados y auditados por el servidor.'};await load(); }
        catch (error) { state={...state,saving:false,editing:null,status:error.status===401?'unauthenticated':'error',message:error.message};render(); }
      });
      card.append(editForm); list.append(card);
    }
    root.append(list);
    }
  };
  async function load() {
    state = { ...state, status: 'loading', message: 'Verificando autoridad global…' }; render();
    try {
      const session = await client.readSession();
      const canManageOperators=session.capabilities.includes('platform.operators.manage');
      const canManageKeys=session.capabilities.includes('platform.contact_keys.manage');
      if (!canManageOperators&&!canManageKeys) {
        state = { ...state, status: 'denied', session, operators: [], keyRequests: [], message: 'Sesión verificada; faltan capacidades globales para esta vista.' }; render(); return;
      }
      const [operators,keyRequests] = await Promise.all([
        canManageOperators?client.list():Promise.resolve([]),
        canManageKeys?client.listKeyRegistrationRequests():Promise.resolve([]),
      ]);
      state = { ...state, status: 'ready', session, operators, keyRequests, message: `${canManageOperators?`${operators.length} operador${operators.length===1?'':'es'}`:''}${canManageOperators&&canManageKeys?' · ':''}${canManageKeys?`${keyRequests.length} solicitud${keyRequests.length===1?'':'es'} de claves`:''} cargados según tus capacidades.` };
    } catch (error) {
      state = { ...state, status: error.status === 401 ? 'unauthenticated' : 'error', session: null, operators: [], keyRequests: [], message: error.message };
    }
    render();
  }
  render();
  return () => root.replaceChildren();
}
