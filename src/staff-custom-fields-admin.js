import{createDefinitionWriter}from'./staff-custom-field-definition-writer.js';
import {createStaffCustomFieldBackfillsAdmin} from './staff-custom-field-backfills-admin.js';
import {createBackfillWriteJournal} from './custom-field-backfill-journal.js';
import {bindStaffInterfaceLanguageLabel as bind} from './staff-interface-language-control.js';
import {backfillCopy} from './staff-custom-field-backfill-copy.js';
const ROLES = Object.freeze([
  ['adjuster', 'Adjuster'],
  ['assistant', 'Assistant'],
  ['accounting', 'Accounting'],
]);

function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function control(labelText, control) {
  const label = element('label', 'staff-custom-field-control');
  label.append(element('span', '', labelText), control);
  return label;
}

function selectControl(name, values, current) {
  const select = document.createElement('select');
  select.name = name;
  for (const [value, label] of values) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    select.append(option);
  }
  select.value = current;
  return select;
}

export function createStaffCustomFieldsAdmin({ client, getContext, getStorage, onAuthError = () => {}, confirm = (message) => globalThis.confirm?.(message) ?? false } = {}) {
  if (!client || typeof client.listCustomFields !== 'function' || typeof client.getCustomField !== 'function' || typeof client.createCustomField !== 'function'
    || typeof client.updateCustomField !== 'function' || typeof getContext!=='function' || typeof client.readCapabilitiesSnapshot!=='function' || typeof client.customFieldDefinitionIntent!=='function' || typeof client.cancelCustomFieldDefinitionIntent!=='function') throw new TypeError('The authenticated custom-fields client is required.');
  const state = { entityType: 'claim', status: 'active', query: '', items: [], cursor: null, loading: false,
    busy: false, loaded: false, error: '', pageError: '', message: '', editing: null, request: 0, detailRequest: 0, container: null };

  let disposed=false,authorized=true,backfills=null,mode='definitions';
  const backfillJournal=createBackfillWriteJournal({getContext,...(getStorage?{getStorage}:{})});
  const pendingBackfill=()=>{const p=backfillJournal.read();return Boolean(p.error||p.marker||backfills?.blocked());};
  const current=()=>!disposed&&authorized;
  const redact=()=>{state.request++;state.detailRequest++;state.items=[];state.cursor=null;state.editing=null;state.showCreate=false;state.message='';state.busy=false;authorized=false;backfills?.dispose();backfills=null;writer.dispose();render();};
  const writer=createDefinitionWriter({client,getContext,getStorage,current,onDenied:error=>{redact();void onAuthError(error);},onChange:()=>render(),onCommitted:async()=>{if(!current())return;state.loaded=false;await load();if(state.error)throw Error('Confirmed definition refresh unavailable.');}});
  const blocked=()=>state.busy||writer.view().locked||pendingBackfill();

  function showError(error) {
    state.error = error?.message || 'No se pudo completar la operación.';
    if ([401,403].includes(error?.status)){redact();void onAuthError(error);}
  }

  async function load({ append = false } = {}) {
    if(!current()||!writer.current())return;
    const request = ++state.request;
    const entityType = state.entityType;
    const status = state.status;
    const query = state.query.trim();
    const cursor = append ? state.cursor : null;
    state.loading = true;
    state.error = '';
    state.pageError = '';
    if (!append) { state.items = []; state.cursor = null; }
    render();
    try {
      const page = await client.listCustomFields(entityType, { status, q: query, cursor, limit: 50 });
      if(!current()||!writer.current()){redact();return;}
      if (request !== state.request || entityType !== state.entityType || status !== state.status || query !== state.query.trim()) return;
      const previous = append ? state.items : [];
      const ids = new Set(previous.map((item) => item.id));
      state.items = [...previous, ...page.items.filter((item) => !ids.has(item.id))];
      state.cursor = page.nextCursor;
      state.loaded = true;
    } catch (error) {
      if(!current()||!writer.current()){redact();return;}
      if (request !== state.request) return;
      if (append) state.pageError = error.message || 'No se pudo cargar la página siguiente.';
      else showError(error);
    } finally {
      if (current()&&writer.current()&&request === state.request) { state.loading = false; render(); }
    }
  }

  function buildForm() {
    const editing = state.editing;
    const form = element('form', 'staff-custom-field-form');
    form.dataset.staffCustomFieldForm = '';
    const entityType = selectControl('entityType', [['claim', 'Claim'], ['client', 'Cliente']], editing?.entityType || state.entityType);
    entityType.disabled = Boolean(editing);
    form.append(control('Entidad', entityType));
    const fieldKey = document.createElement('input');
    fieldKey.name = 'fieldKey'; fieldKey.required = true; fieldKey.maxLength = 48; fieldKey.pattern = '[a-z][a-z0-9_]{1,47}';
    fieldKey.value = editing?.fieldKey || ''; fieldKey.readOnly = Boolean(editing); fieldKey.autocomplete = 'off';
    form.append(control('Clave estable · minúsculas y guion bajo', fieldKey));
    const label = document.createElement('input'); label.name = 'label'; label.required = true; label.maxLength = 80; label.value = editing?.label || '';
    form.append(control('Nombre visible', label));
    const fieldType = selectControl('fieldType', [['text', 'Texto'], ['number', 'Número'], ['date', 'Fecha'], ['boolean', 'Sí / no'], ['select', 'Selección']], editing?.fieldType || 'text');
    form.append(control('Tipo de campo', fieldType));
    const options = document.createElement('input'); options.name = 'options'; options.maxLength = 4000; options.value = (editing?.options || []).join(', ');
    options.placeholder = 'Opción A, Opción B'; options.required = fieldType.value === 'select'; options.hidden = !options.required;
    fieldType.addEventListener('change', () => { options.required = fieldType.value === 'select'; options.hidden = !options.required; });
    form.append(control('Opciones · separadas por coma', options));
    const classification = selectControl('classification', [['internal', 'Interno'], ['sensitive', 'Sensible'], ['restricted', 'Restringido · solo Admin']], editing?.classification || 'internal');
    form.append(control('Clasificación', classification));
    const classificationNote = element('small', 'staff-custom-field-note');
    const updateClassificationNote = () => {
      classificationNote.textContent = classification.value === 'restricted'
        ? 'Restringido bloquea la lectura y edición para todos los roles excepto Admin; los alcances por rol configurados abajo no se aplican.'
        : 'Interno y Sensible usan los alcances de lectura y edición configurados abajo.';
    };
    classification.addEventListener('change', updateClassificationNote);
    updateClassificationNote();
    form.append(classificationNote);
    const required = document.createElement('input'); required.type = 'checkbox'; required.name = 'required'; required.checked = Boolean(editing?.required);
    form.append(control('Obligatorio para nuevos registros', required));
    const roles = (name, labelText, selected) => {
      const fieldset = element('fieldset', 'staff-custom-field-roles');
      fieldset.append(element('legend', '', labelText));
      for (const [value, roleLabel] of ROLES) {
        const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.name = name; checkbox.value = value;
        checkbox.checked = selected?.includes(value) || false;
        const option = element('label', 'staff-custom-field-role'); option.append(checkbox, document.createTextNode(roleLabel)); fieldset.append(option);
      }
      return fieldset;
    };
    form.append(roles('readRoles', 'Roles que pueden leer', editing?.readRoles || ROLES.map(([role]) => role)));
    form.append(roles('writeRoles', 'Roles que pueden editar', editing?.writeRoles || ROLES.map(([role]) => role)));
    const sortOrder = document.createElement('input'); sortOrder.type = 'number'; sortOrder.name = 'sortOrder'; sortOrder.min = '0'; sortOrder.max = '10000'; sortOrder.step = '1'; sortOrder.value = String(editing?.sortOrder ?? 0); sortOrder.required = true;
    form.append(control('Orden', sortOrder));
    const actions = element('div', 'staff-custom-field-actions');
    const save = element('button', 'btn primary', state.busy ? 'Guardando…' : editing ? 'Guardar cambios' : 'Crear campo'); save.type = 'submit'; save.disabled = state.busy;
    const cancel = element('button', 'btn', 'Cancelar'); cancel.type = 'button'; cancel.disabled = state.busy; cancel.addEventListener('click', () => { state.editing = null; state.showCreate = false; state.error = ''; render(); });
    actions.append(save, cancel); form.append(actions);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!form.reportValidity() || blocked()) return;
      const data = new FormData(form);
      const rolesFor = (name) => [...form.querySelectorAll(`input[name="${name}"]:checked`)].map((input) => input.value);
      const payload = {
        ...(editing ? {} : { entityType: data.get('entityType'), fieldKey: String(data.get('fieldKey')).trim() }),
        label: String(data.get('label')).trim(), fieldType: data.get('fieldType'),
        options: data.get('fieldType') === 'select' ? String(data.get('options')).split(',').map((value) => value.trim()).filter(Boolean) : [],
        required: data.get('required') === 'on', classification: data.get('classification'),
        readRoles: rolesFor('readRoles'), writeRoles: rolesFor('writeRoles'), sortOrder: Number(data.get('sortOrder')),
      };
      if (payload.writeRoles.some((role) => !payload.readRoles.includes(role))) {
        state.error = 'Todo rol que edita el campo también debe tener permiso de lectura.'; render(); return;
      }
      void saveField(payload, editing);
    });
    return form;
  }

  async function saveField(payload, editing) {
    if(blocked())return;
    state.busy=true;state.error='';state.message='';
    try{const pending=writer.submit(payload,editing,editing?.entityType??payload.entityType);state.editing=null;state.showCreate=false;render();await pending;}
    finally{if(current()&&writer.current()){state.busy=false;render();state.container?.querySelector('[data-definition-recovery] [role=status]')?.focus();}}
  }

  async function openEdit(summary) {
    if (blocked() || !summary) return;
    const request = ++state.detailRequest;
    state.busy = true; state.error = ''; state.message = 'Cargando la definición actual…'; render();
    try {
      const field = await client.getCustomField(summary.id, summary.entityType, summary.status);
      if(!current()||!writer.current()){redact();return;}
      if (request !== state.detailRequest) return;
      state.editing = field; state.showCreate = false; state.message = '';
    } catch (error) {
      if(!current()||!writer.current()){redact();return;}
      if (request !== state.detailRequest) return;
      state.message = '';
      showError(error);
    } finally {
      if (current()&&writer.current()&&request === state.detailRequest) {
        state.busy = false; render();
        if (state.editing?.id === summary.id) state.container?.querySelector('[data-staff-custom-field-form] input[name="label"]')?.focus();
      }
    }
  }

  async function setStatus(field) {
    if (blocked() || !field) return;
    const next = field.status === 'active' ? 'archived' : 'active';
    const action = next === 'archived' ? 'archivar' : 'restaurar';
    if (!confirm(`¿Quieres ${action} “${field.label}”? Los valores existentes se conservan.`)) return;
    await saveField({status:next},field);
  }

  function render() {
    const container = state.container;
    if (!container) return;
    container.replaceChildren();
    if(disposed||!authorized||!writer.current()){state.items=[];state.editing=null;state.showCreate=false;backfills?.dispose();backfills=null;writer.dispose();container.append(element('p','staff-custom-field-note','El acceso a la configuración cambió. Vuelve al espacio de agencia.'));return;}
    const recovery=writer.view(),locked=blocked();
    const tabs=element('nav','staff-custom-field-actions');
    for(const key of ['definitions','title']){const tab=element('button','btn');tab.type='button';bind(tab,{es:backfillCopy[key][0],en:backfillCopy[key][1]});tab.setAttribute('aria-pressed',String(mode===(key==='definitions'?'definitions':'backfills')));tab.disabled=state.busy||recovery.busy;tab.addEventListener('click',()=>{if(!current()||!tab.isConnected||tab.disabled)return;const next=key==='definitions'?'definitions':'backfills';if(mode===next)return;state.detailRequest++;state.editing=null;state.showCreate=false;backfills?.dispose();backfills=null;mode=next;render();});tabs.append(tab);}container.append(tabs);
    if(mode==='backfills'){
      const mount=element('div');container.append(mount);
      if(!backfills)backfills=createStaffCustomFieldBackfillsAdmin({client,getContext,getStorage,current,confirm,externalBlocked:()=>state.busy||writer.view().locked,onChange:()=>render(),onAuthError:error=>{redact();void onAuthError(error);}});
      backfills.mount(mount);return;
    }
    if(pendingBackfill()){const notice=element('p','staff-custom-field-note');bind(notice,{es:backfillCopy.pendingMarker[0],en:backfillCopy.pendingMarker[1]});container.append(notice);}
    
    const root = element('section', 'staff-custom-field-admin');
    const header = element('div', 'staff-custom-field-toolbar');
    const entity = selectControl('entity', [['claim', 'Claims'], ['client', 'Clientes']], state.entityType);
    entity.disabled = locked;
    entity.setAttribute('aria-label', 'Filtrar campos por entidad'); entity.addEventListener('change', () => { state.entityType = entity.value; state.loaded = false; void load(); });
    const status = selectControl('status', [['active', 'Activos'], ['archived', 'Archivados']], state.status);
    status.disabled = locked;
    status.setAttribute('aria-label', 'Filtrar campos por estado'); status.addEventListener('change', () => { state.status = status.value; state.loaded = false; void load(); });
    const searchForm = element('form', 'staff-custom-field-toolbar');
    const search = document.createElement('input'); search.type = 'search'; search.maxLength = 100; search.value = state.query; search.placeholder = 'Nombre o clave'; search.setAttribute('aria-label', 'Buscar campos configurables');
    search.disabled = locked;
    const searchLabel = control('Buscar', search); const applySearch = element('button', 'btn', 'Buscar'); applySearch.type = 'submit'; applySearch.disabled = locked; searchForm.append(searchLabel, applySearch);
    searchForm.addEventListener('submit', (event) => { event.preventDefault(); state.query = search.value.trim(); state.loaded = false; void load(); });
    const create = element('button', 'btn primary', '＋ Nuevo campo'); create.type = 'button'; create.disabled = locked||!state.loaded||state.loading; create.addEventListener('click', () => { openCreate(); container.querySelector('[data-staff-custom-field-form] input[name="fieldKey"]')?.focus(); });
    header.append(control('Entidad', entity), control('Estado', status), searchForm, create); root.append(header);
    const note = element('p', 'staff-custom-field-note', 'Los cambios se guardan en la agencia autenticada y requieren agency.access.manage. Archivar conserva el historial y los valores existentes.'); root.append(note);
    const messages={uncertain:'La operación no tiene confirmación. Consulta su resultado antes de repetir.',unknown:'Resultado desconocido: no demuestra que la operación se haya revertido.',legacy:'Existe un intento anterior sin recibo durable. Sólo puede repetirse el cuerpo original si sigue disponible.',rejected:'El comando fue rechazado. Consulta o cancela el intento futuro antes de iniciar otro.',storage:'No se pudo verificar el marcador guardado. Las escrituras están bloqueadas.',saved:'Operación confirmada.',cancelled:'Intento futuro cancelado; no se revirtió ninguna operación confirmada.',savedRefresh:'Operación confirmada; vuelve a cargar la lista.',changed:'La definición cambió. Vuelve a abrirla antes de editar.',invalid:'Revisa los campos antes de guardar.',failed:'No se pudo completar la operación.'};
    if(recovery.storageError||recovery.marker||recovery.message){const box=element('section','staff-custom-field-note');box.dataset.definitionRecovery='';const text=element('p','',messages[recovery.storageError?'storage':recovery.message]||'Hay un intento pendiente de resolver.');text.setAttribute('role','status');text.tabIndex=-1;box.append(text);if(recovery.marker){for(const[mode,label]of [['read','Consultar resultado'],['retry','Reintentar comando exacto'],['fence','Cancelar intento futuro']]){if(mode==='retry'&&!recovery.canRetry)continue;const button=element('button','btn',label);button.type='button';button.disabled=recovery.busy||state.busy||mode==='retry'&&pendingBackfill();button.dataset.definitionRecoveryAction=mode;button.addEventListener('click',async()=>{if(mode==='retry'&&pendingBackfill())return;await writer.recover(mode);state.container?.querySelector('[data-definition-recovery] [role=status]')?.focus();});box.append(button);}}root.append(box);}
    if (state.message) { const message = element('p', 'staff-custom-field-note', state.message); message.setAttribute('role', 'status'); root.append(message); }
    if (state.error) { const error = element('p', 'staff-custom-field-error', state.error); error.setAttribute('role', 'alert'); root.append(error); }
    if (!locked&&(state.editing || state.showCreate)) root.append(buildForm());
    if (state.loading && !state.items.length) { const loading = element('p', 'staff-custom-field-note', 'Cargando campos…'); loading.setAttribute('role', 'status'); root.append(loading); }
    else if (!state.loading && !state.items.length) {
      root.append(element('p', 'staff-custom-field-empty', state.error ? 'No se pudo cargar la lista.' : 'No hay campos para este filtro.'));
      if (state.error) { const retry = element('button', 'btn', 'Reintentar'); retry.type = 'button'; retry.addEventListener('click', () => { state.loaded = false; void load(); }); root.append(retry); }
    }
    const list = element('div', 'staff-custom-field-list');
    for (const field of state.items) {
      const item = element('article', 'staff-custom-field-item');
      const details = element('div'); details.append(element('strong', '', field.label));
      details.append(element('p', '', `${field.fieldKey} · ${field.entityType} · ${field.fieldType} · ${field.classification} · versión ${field.version}${field.required ? ' · obligatorio' : ''}`));
      const roles = element('p', '', field.classification === 'restricted'
        ? `Restringido: solo Admin · alcances guardados (sin efecto): lee ${field.readRoles.join(', ') || 'ninguno'} · edita ${field.writeRoles.join(', ') || 'ninguno'}`
        : `Lee: ${field.readRoles.join(', ') || 'solo Admin'} · Edita: ${field.writeRoles.join(', ') || 'solo Admin'}`); details.append(roles);
      if (field.options.length) details.append(element('p', '', `Opciones: ${field.options.join(', ')}`));
      const actions = element('div', 'staff-custom-field-actions');
      const edit = element('button', 'btn', 'Editar'); edit.type = 'button'; edit.disabled = locked; edit.addEventListener('click', () => void openEdit(field));
      const toggle = element('button', 'btn', field.status === 'active' ? 'Archivar' : 'Restaurar'); toggle.type = 'button'; toggle.disabled = locked; toggle.addEventListener('click', () => void setStatus(field));
      actions.append(edit, toggle); item.append(details, actions); list.append(item);
    }
    if (state.items.length) root.append(list);
    if (state.pageError) { const error = element('p', 'staff-custom-field-error', state.pageError); error.setAttribute('role', 'alert'); const retry = element('button', 'btn', 'Reintentar página'); retry.type = 'button'; retry.addEventListener('click', () => void load({ append: true })); root.append(error, retry); }
    if (state.cursor) { const page = element('div', 'staff-custom-field-page'); const more = element('button', 'btn', state.loading ? 'Cargando…' : 'Cargar más'); more.type = 'button'; more.disabled = state.loading || locked; more.addEventListener('click', () => void load({ append: true })); page.append(more); root.append(page); }
    container.append(root);
  }

  function openCreate() { if(blocked()||!state.loaded||state.loading)return;state.showCreate = true; state.editing = null; state.error = ''; render(); }

  return Object.freeze({
    mount(container) {
      if (!(container instanceof Element)) throw new TypeError('A custom-fields host element is required.');
      if(disposed)return;state.container = container;
      render();
      if (!state.loaded && !state.loading) void load();
    },
    reload() { if(blocked())return;state.loaded = false; return load(); },
    dispose(){if(disposed)return;backfills?.dispose();backfills=null;writer.dispose();disposed=true;state.request++;state.detailRequest++;state.items=[];state.editing=null;state.showCreate=false;state.container?.replaceChildren();},
    openCreate,
  });
}
