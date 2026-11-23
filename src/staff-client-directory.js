import{createStaffCarrierCatalog}from'./staff-carrier-catalog.js';
import{carrierText}from'./staff-carrier-i18n.js';
import {createStaffClientDirectoryEdit} from './staff-client-directory-edit.js';
import{createStaffClientRelations}from'./staff-client-relations.js';
import {sharedViewsBlocked} from './staff-shared-view-launcher.js';
import {createStaffClientIntakeController} from './staff-client-intake-controller.js';
import {createClientIntakeJournal} from './staff-client-create-recovery.js';
import {beginClientIntakeRender,renderClientIntake,clientIntakeText} from './staff-client-intake-view.js';
import {createRecordCustomValuesController} from './staff-record-custom-values-controller.js';
import {beginRecordCustomValuesRender,renderRecordCustomValues} from './staff-record-custom-values-view.js';
import {recordCustomValuesText} from './staff-record-custom-values-i18n.js';
import {renderStaffClientTable} from './staff-client-table.js';
import {clientTableText} from './staff-client-table-i18n.js';
import {createStaffClientPersonalViewController} from './staff-client-personal-view-controller.js';
import {beginPersonalViewRender,renderPersonalViewPanel} from './staff-personal-view-panel.js';
import {STAFF_CLIENT_VIEW_COLUMNS,isStaffClientCustomColumn,staffClientViewCustomKeys} from '../packages/ocs-domain/src/staff-client-views.js';
import {clientPersonalViewText} from './staff-client-personal-view-i18n.js';
const CONTEXT_CHANGED_NOTICE='Cambió la agencia, el rol o la sesión; se descartaron los clientes anteriores.';
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const message = (node, text, role = 'status') => {
  node.textContent = text;
  node.setAttribute('role', role);
};

export function createStaffClientDirectory({ client, role = '', onAuthError = () => {}, getContext = () => '', personalViewOptions = {}, intakeOptions = {}, sharedViewOptions = {}, onOpenRelated = async()=>false, onPendingChange=()=>{}, assetWriteOptions={},clientUpdateOptions={},carrierOptions={} } = {}) {
  if (!client || typeof client.readClients !== 'function' || typeof client.capabilities !== 'function') {
    throw new TypeError('The authenticated client workspace is required.');
  }
  const state = {
    columns:[...STAFF_CLIENT_VIEW_COLUMNS], capabilities: [], query: '', status: 'all', sort: 'name_asc', cursor: null, page: null, loading: false, saving: false,
    readVerified:false, readAuthority:null, identity:null, error: '', notice: '', editor: null, detail: null, recentlyDeleted: null, generation: 0, contextKey: null,
  };
  let container;
  let carrierCatalog=null,carrierOpen=false;
  function dropCarrier(){carrierOpen=false;carrierCatalog?.dispose();carrierCatalog=null;}
  let personalViews=null;let sharedHost=null;
  let editFlow=null;
  function dropEdit(){editFlow?.dispose();editFlow=null;}
  let customValues=null;let relations=null;
  function dropRelations(){relations?.dispose();relations=null;}
  let intake=null;
  let mounted = false;
  let detailGeneration = 0;
  let renderGeneration = 0;
  const deleteAttempts = new Map();

  function currentContext() { try { return getContext() ?? ''; } catch { return ''; } }
  function captureIdentity(){const context=currentContext(),a=context?.selectedAgency,agencyId=a?.agencyId,member=a?.membershipId,roleValue=a?.role,mode=context?.mode;return {context,agencyId,membershipId:member,mode,role:roleValue||role,current:()=>currentContext()===context&&context?.selectedAgency?.agencyId===agencyId&&context?.selectedAgency?.membershipId===member&&context?.selectedAgency?.role===roleValue&&context?.mode===mode&&(!mode||mode==='workspace-unavailable')}}
  function canAct(){return !carrierOpen&&state.readVerified&&!state.loading&&!state.saving&&!personalViews?.state.busy&&!sharedViewsBlocked(personalViews)&&!customValues?.blocked&&!intake?.blocked&&!relations?.locked()&&!editFlow?.locked()&&isCurrentContext(state.contextKey)}
  function captureAction(){const render=renderGeneration,generation=state.generation;return ()=>render===renderGeneration&&generation===state.generation&&canAct()}
  function currentRole() { return currentContext()?.selectedAgency?.role || role; }
  function isCurrentContext(context) { return context === currentContext() && context === state.contextKey && Boolean(state.identity?.current()); }
  function discardStaleContext(context) { if (isCurrentContext(context)) return false; discardForContextChange(); render(); return true; }
  function dropIntake(){intake?.dispose();intake=null;}
  function dropCustomValues(){customValues?.dispose();customValues=null;}
  function dropPersonalViews(){personalViews?.dispose();personalViews=null;sharedHost=null;}
  function discardForContextChange() {
    dropCarrier();dropEdit();dropRelations();dropIntake();dropCustomValues();dropPersonalViews();state.columns=[...STAFF_CLIENT_VIEW_COLUMNS];
    deleteAttempts.clear();
    state.generation++; detailGeneration++; state.contextKey = currentContext(); state.identity=captureIdentity();state.readVerified=false;state.readAuthority=null; state.capabilities = []; state.query = ''; state.status = 'all'; state.sort = 'name_asc'; state.cursor = null; state.page = null; state.loading = false; state.saving = false; state.error = ''; state.editor = null; state.detail = null; state.recentlyDeleted = null; state.notice = CONTEXT_CHANGED_NOTICE;
  }

  function denyRead(){
    dropCarrier();dropEdit();dropRelations();dropIntake();dropCustomValues();dropPersonalViews();state.columns=[...STAFF_CLIENT_VIEW_COLUMNS];
    state.generation++;detailGeneration++;state.readVerified=false;state.readAuthority=null;state.capabilities=[];state.page=null;state.detail=null;state.editor=null;state.recentlyDeleted=null;state.cursor=null;state.query='';state.loading=false;
    if(state.notice!==CONTEXT_CHANGED_NOTICE)state.notice='';
    state.error='Tu rol no tiene permiso para leer clientes en esta agencia.';render();
  }

  function ensurePersonalViews(){
    if(personalViews&&!personalViews.current())dropPersonalViews();
    const methods=['listPersonalClientViews','readPersonalClientView','createPersonalClientView','updatePersonalClientView','deletePersonalClientView','readPersonalClientViewCreationIntent','cancelPersonalClientViewCreationIntent'];
    if(!personalViews&&state.readVerified&&!state.loading&&!state.saving&&methods.every(key=>typeof client[key]==='function')){
      const identity=state.identity,authority=state.readAuthority;
      const current=()=>mounted&&identity===state.identity&&identity.current()&&(!state.readVerified||state.readAuthority===authority);
      const configuration=()=>({schemaVersion:state.columns.some(isStaffClientCustomColumn)?2:1,q:state.query,status:state.status,sort:state.sort,columns:[...state.columns]});
      const controller=createStaffClientPersonalViewController({identity,client,current,allowed:()=>current()&&state.readVerified&&!state.loading&&!state.saving&&!customValues?.blocked&&!intake?.blocked&&!relations?.locked()&&!editFlow?.locked()&&state.capabilities.includes('clients.read'),generation:()=>state.generation,configuration,
        apply:c=>{state.query=c.q;state.status=c.status;state.sort=c.sort;state.columns=[...c.columns];state.cursor=null;void load({personalRead:true})},
        showColumns:columns=>{const before=state.columns.filter(isStaffClientCustomColumn);state.columns=[...columns];if(JSON.stringify(before)!==JSON.stringify(columns.filter(isStaffClientCustomColumn)))void load({personalRead:true});else render()},
        onDenied:error=>{denyRead();if(error.status===401)try{void Promise.resolve(onAuthError(error)).catch(()=>{})}catch{}}
      },{...personalViewOptions,externallyBlocked:()=>sharedViewsBlocked(personalViews)});
      if(controller&&typeof client.sharedViews==='function')sharedHost={entityType:'client',identity,current,ready:()=>current()&&state.readVerified&&!state.loading&&!state.saving&&!controller.busy&&!customValues?.blocked&&!intake?.blocked&&!relations?.locked()&&!editFlow?.locked()&&state.capabilities.includes('clients.read'),generation:()=>state.generation,client:async()=>client,configuration,columns:()=>[...STAFF_CLIENT_VIEW_COLUMNS,...(state.page?.customFieldColumns??[]).map(f=>({key:'custom:'+f.fieldKey,label:f.label}))],options:sharedViewOptions,apply:async c=>{if(!current())return;state.query=c.q;state.status=c.status;state.sort=c.sort;state.columns=[...c.columns];state.cursor=null;await load({personalRead:true,sharedRead:true})},onDenied:error=>{denyRead();if(error.status===401)try{void Promise.resolve(onAuthError(error)).catch(()=>{})}catch{}}};
      if(controller){personalViews=controller;controller.subscribe(()=>render());queueMicrotask(()=>{if(personalViews===controller&&controller.allowed())void controller.refresh()});}
    }
  }

  function render() {
    if (!container) return;
    if (state.contextKey !== null && !isCurrentContext(state.contextKey)) discardForContextChange();
    if(carrierOpen&&carrierCatalog){renderGeneration++;return;}
    const finishRelations=relations?.beginRender?.()??(()=>{});
    const finishIntake=beginClientIntakeRender(intake);
    const finishValues=beginRecordCustomValuesRender(customValues);
    ensurePersonalViews();const finishPersonal=beginPersonalViewRender(personalViews,document);
    renderGeneration++;
    container.replaceChildren();
    const busy=state.editor?.mode==='edit'||Boolean(relations?.locked())||state.saving||Boolean(personalViews?.state.busy)||sharedViewsBlocked(personalViews)||Boolean(customValues?.blocked)||Boolean(intake?.blocked)||Boolean(editFlow?.locked());
    
    const currentAction=captureAction();
    const root = el('section', 'staff-client-directory');
    root.setAttribute('aria-label', 'Cartera de clientes autenticada');
    root.append(el('p', 'staff-client-directory-note', 'Clientes de la agencia seleccionada. La API aplica permisos, visibilidad y aislamiento de tenant; los cambios se guardan en el servidor local.'));
    if (state.notice) {
      const notice = el('p', 'staff-client-directory-status', state.notice);
      if(state.notice==='intakeRecovered'){notice.setAttribute('data-client-intake-copy','recovered');notice.setAttribute('data-portal-translate','off');notice.textContent=clientIntakeText('recovered',document.documentElement?.lang);}
      if (state.recentlyDeleted && currentRole() === 'agency_admin' && state.capabilities.includes('agency.access.manage')) {
        const undo = el('button', 'btn', 'Restaurar cliente'); undo.type = 'button'; undo.addEventListener('click', () => {if(currentAction())void restoreRecentlyDeleted()}); notice.append(' ', undo);
      }
      root.append(notice);
    }
    if(state.loading||!state.readVerified){
      const status=el('p','staff-client-directory-status',state.loading?'Verificando acceso y leyendo clientes…':state.error||'Tu rol no tiene permiso para leer clientes en esta agencia.');status.setAttribute('role',state.error?'alert':'status');root.append(status);
      if(!state.loading){const retry=el('button','btn primary','Reintentar lectura de clientes');retry.type='button';const generation=state.generation,render=renderGeneration;retry.addEventListener('click',()=>{if(generation===state.generation&&render===renderGeneration&&isCurrentContext(state.contextKey))void load()});root.append(retry)}
      container.append(root);finishPersonal();finishValues();finishIntake();finishRelations();return;
    }
    if (state.error) root.append(el('p','staff-client-directory-error',state.error));
    const action=captureAction();
    const toolbar = el('form', 'staff-client-directory-toolbar');
    const searchLabel = el('label', 'staff-client-directory-search', 'Buscar cliente');
    const search = el('input'); search.type = 'search'; search.name = 'q'; search.maxLength = 100; search.value = state.query; search.setAttribute('aria-label', 'Buscar cliente');
    searchLabel.append(search); toolbar.append(searchLabel);
    const statusLabel = el('label', 'staff-client-directory-filter', 'Estado'); const status = el('select'); status.setAttribute('aria-label', 'Filtrar clientes por estado');
    for (const [value, label] of [['all', 'Todos'], ['active', 'Activos'], ['archived', 'Archivados']]) { const option = el('option', '', label); option.value = value; status.append(option); }
    status.value = state.status; status.addEventListener('change', () => { if(!action())return;state.status = status.value; state.cursor = null; void load(); }); statusLabel.append(status); toolbar.append(statusLabel);
    const sortLabel = el('label', 'staff-client-directory-sort', 'Ordenar'); const sort = el('select'); sort.setAttribute('aria-label', 'Ordenar clientes');
    for (const [value, label] of [['name_asc', 'Nombre A–Z'], ['name_desc', 'Nombre Z–A'], ['newest', 'Más recientes']]) { const option = el('option', '', label); option.value = value; sort.append(option); }
    sort.value = state.sort; sort.addEventListener('change', () => { if(!action())return;state.sort = sort.value; state.cursor = null; void load(); }); sortLabel.append(sort); toolbar.append(sortLabel);
    const searchButton = el('button', 'btn primary', 'Buscar'); searchButton.type = 'submit'; toolbar.append(searchButton);
    if (state.capabilities.includes('clients.write')) {
      const add = el('button', 'btn', state.editor?.mode === 'create' ? 'Cerrar formulario' : '＋ Nuevo cliente');
      add.type = 'button';add.disabled=busy; add.setAttribute('aria-expanded', String(state.editor?.mode === 'create'));
      add.addEventListener('click', () => { if(!action())return;dropIntake();state.editor = state.editor?.mode === 'create' ? null : { mode: 'create', item: null }; state.notice = ''; render(); });
      toolbar.append(add);
    }
    for(const control of [search,status,sort,searchButton])control.disabled=busy;
    toolbar.addEventListener('submit', (event) => { event.preventDefault();if(!action())return; state.query = search.value.trim(); state.cursor = null; void load(); });
    if(typeof client.carriers==='function'){
      const carriers=el('button','btn',carrierText('title'));carriers.type='button';carriers.disabled=busy;
      carriers.addEventListener('click',()=>{if(!action())return;dropEdit();dropRelations();dropIntake();dropCustomValues();dropPersonalViews();state.editor=null;state.detail=null;renderGeneration++;carrierOpen=true;
        const identity=state.identity,current=()=>mounted&&carrierOpen&&state.identity===identity&&identity.current()&&isCurrentContext(state.contextKey)&&state.readVerified;
        const child=createStaffCarrierCatalog({...carrierOptions,client,getContext,current,onPendingChange,onClose:()=>{if(!current()||child.navigationBlocked())return;dropCarrier();state.page=null;state.cursor=null;state.readVerified=false;void load()},onDenied:error=>{if(!current())return;denyRead();if(error.status===401)try{void Promise.resolve(onAuthError(error)).catch(()=>{})}catch{}}});carrierCatalog=child;container.replaceChildren();void child.mount(container);
      });toolbar.append(carriers);
    }
    root.append(toolbar);
    const views=renderPersonalViewPanel(personalViews,{document,columns:[...STAFF_CLIENT_VIEW_COLUMNS,...(state.page?.customFieldColumns??[]).map(f=>({key:'custom:'+f.fieldKey,label:f.label}))],text:clientPersonalViewText,sharedHost});if(views){if(state.editor?.mode==='edit')for(const control of views.querySelectorAll('button,input,select,textarea'))control.disabled=true;root.append(views);}
    if (state.editor) root.append(renderEditor());
    if (state.detail) root.append(renderDetail());
    const list=renderStaffClientTable({page:state.page,columns:state.columns,sort:state.sort,loading:state.loading,error:!state.page&&Boolean(state.error),readVerified:state.readVerified,filtered:Boolean(state.query||state.status!=='all'),current:()=>isCurrentContext(state.contextKey),renderActions:(item,referenceId)=>{
      const actions = el('div', 'staff-client-directory-actions');
      const view = el('button', 'btn', clientTableText('open')); view.type = 'button';view.disabled=busy; view.addEventListener('click', () => {if(action())void openDetail(item.id)}); view.setAttribute('data-staff-client-table-copy','open');view.setAttribute('data-portal-translate','off');view.setAttribute('aria-describedby',referenceId);actions.append(view);
      if (state.capabilities.includes('clients.write') && item.status !== 'archived') {
        const edit = el('button', 'btn', clientTableText('edit')); edit.type = 'button';edit.disabled=busy; edit.addEventListener('click', () => { if(!action())return;dropIntake();state.editor = { mode: 'edit', item }; state.notice = ''; render(); }); edit.setAttribute('data-staff-client-table-copy','edit');edit.setAttribute('data-portal-translate','off');edit.setAttribute('aria-describedby',referenceId);actions.append(edit);
        const remove = el('button', 'btn', clientTableText('remove')); remove.type = 'button';remove.disabled=busy; remove.addEventListener('click', () => {if(action())void deleteClient(item)}); remove.setAttribute('data-staff-client-table-copy','remove');remove.setAttribute('data-portal-translate','off');remove.setAttribute('aria-describedby',referenceId);actions.append(remove);
      }
      return actions;
    }});root.append(list);
    if (state.page?.nextCursor) {
      const pagination = el('div', 'staff-client-directory-pagination');
      const more = el('button', 'btn', state.loading ? 'Cargando…' : 'Cargar más'); more.type = 'button'; more.disabled = state.loading||busy;
      more.addEventListener('click', () => { if(!action())return;state.cursor = state.page.nextCursor; void load({ append: true }); }); pagination.append(more); root.append(pagination);
    }
    container.append(root);finishPersonal();finishValues();finishIntake();finishRelations();
  }

  function ensureIntake(){
    if(intake&&!intake.current())dropIntake();
    if(intake){const active=intake;queueMicrotask(()=>{if(intake===active&&active.current())void active.resume()});return;}
    if(state.editor?.mode!=='create'||typeof client.readCustomFields!=='function')return;
    const editor=state.editor,identity=state.identity,generation=state.generation,context=state.contextKey;
    const current=()=>mounted&&identity===state.identity&&identity.current()&&generation===state.generation&&state.editor===editor&&isCurrentContext(context)&&state.readVerified;
    const controller=createStaffClientIntakeController({client,identity,current,canWrite:()=>current()&&state.capabilities.includes('clients.write'),ready:()=>!relations?.locked()&&!state.saving&&!personalViews?.state.busy&&!sharedViewsBlocked(personalViews)&&!customValues?.blocked,
      onStateChange:()=>{if(current())render()},onDenied:error=>{if(!current())return;denyRead();if(error.status===401)try{void Promise.resolve(onAuthError(error)).catch(()=>{})}catch{}},
      onCreated:(_row,info)=>{if(!current())return;dropIntake();state.editor=null;state.notice=info?.recovered?'intakeRecovered':'Cliente creado.';state.cursor=null;void load({afterMutation:true})},
      onCancel:()=>{if(!current())return;dropIntake();state.editor=null;state.error='';render()}
    },intakeOptions);intake=controller;queueMicrotask(()=>{if(intake===controller&&current())void controller.load()});
  }

  function renderEditor() {
    if(state.editor.mode==='edit'){
      if(!editFlow){
        const editor=state.editor,identity=state.identity,generation=state.generation;
        const current=()=>mounted&&state.editor===editor&&state.identity===identity&&identity.current()&&state.generation===generation&&isCurrentContext(state.contextKey)&&state.readVerified;
        editFlow=createStaffClientDirectoryEdit({client,item:editor.item,identity,current,getContext,updateOptions:clientUpdateOptions,blocked:()=>Boolean(state.saving||state.loading||relations?.locked()||personalViews?.state.busy||sharedViewsBlocked(personalViews)||customValues?.blocked||intake?.blocked),onChange:()=>{if(current()){render();onPendingChange(true)}},onCancel:()=>{if(!current())return;dropEdit();state.editor=null;state.error='';render();onPendingChange(false)},onSaved:async()=>{if(!current())return;dropEdit();state.editor=null;state.notice='Cliente actualizado.';state.cursor=null;await load({afterMutation:true});onPendingChange(false)},onDenied:async error=>{if(!current())return;denyRead();onPendingChange(false);if(error.status===401)try{await onAuthError(error)}catch{}}});
        queueMicrotask(()=>{if(current())onPendingChange(true)});
      }
      const mount=el('div');editFlow.mount(mount);return mount;
    }
    if(state.editor.mode==='create'&&typeof client.readCustomFields==='function'){ensureIntake();const form=renderClientIntake(intake);if(form)return form;}

    const action=captureAction();
    const editing = state.editor.mode === 'edit' ? state.editor.item : null;
    const form = el('form', 'staff-client-directory-form');
    form.append(el('h3', '', editing ? 'Editar cliente' : 'Crear cliente'));
    const fields = [
      ['displayName', 'Nombre completo', 'text', editing?.displayName || '', true],
      ['email', 'Correo electrónico', 'email', editing?.email || '', false],
      ['phone', 'Teléfono', 'tel', editing?.phone || '', false],
    ];
    for (const [name, labelText, type, value, required] of fields) {
      const label = el('label', '', labelText); const input = el('input'); input.name = name; input.type = type; input.value = value;
      const draftValue = state.editor?.draft?.[name];
      if (draftValue !== undefined) input.value = draftValue;
      input.maxLength = name === 'displayName' ? 200 : name === 'email' ? 254 : 40; input.required = required; input.autocomplete = name === 'displayName' ? 'name' : name;
      label.append(input); form.append(label);
    }
    const actions = el('div', 'staff-client-directory-actions');
    const save = el('button', 'btn primary', state.saving ? 'Guardando…' : editing ? 'Guardar cambios' : 'Crear cliente'); save.type = 'submit'; save.disabled = state.saving;
    const cancel = el('button', 'btn', 'Cancelar'); cancel.type = 'button'; cancel.addEventListener('click', () => {if(!action())return; state.editor = null; state.error = ''; render(); });
    actions.append(save, cancel); form.append(actions);
    form.addEventListener('submit', (event) => {
      event.preventDefault();if(!action())return; if (!form.reportValidity() || state.saving) return;
      const data = new FormData(form);
      if (state.editor) state.editor.draft = Object.fromEntries(['displayName', 'email', 'phone'].map((name) => [name, String(data.get(name) || '')]));
      void saveClient(data, editing);
    });
    return form;
  }

  async function recoverUnavailableCustomValues(id){
    // A subresource 404 does not prove core access. Clear the previous read and
    // recover only through a new capability snapshot, list and profile read.
    const identity=state.identity,context=state.contextKey,generation=state.generation+1;
    dropCustomValues();
    await load({afterMutation:true});
    if(!mounted||identity!==state.identity||!identity.current()||generation!==state.generation||!isCurrentContext(context)||state.detail||!canAct())return;
    await openDetail(id,{customFieldsUnavailable:true});
  }

  function ensureCustomValues(){
    if(customValues&&!customValues.current())dropCustomValues();
    const item=state.detail?.item;if(customValues||state.detail?.customFieldsUnavailable||!item||typeof client.readCustomFieldValues!=='function'||typeof client.updateCustomFieldValues!=='function')return;
    const identity=state.identity,context=state.contextKey,generation=state.generation,detail=detailGeneration;
    const current=()=>identity===state.identity&&identity.current()&&generation===state.generation&&detail===detailGeneration&&isCurrentContext(context)&&state.readVerified&&state.detail?.item?.id===item.id;
    const controller=createRecordCustomValuesController({client,entityType:'client',entityId:item.id,version:item.version,current,canWrite:()=>current()&&!relations?.locked()&&!state.saving&&!personalViews?.state.busy&&!sharedViewsBlocked(personalViews)&&!intake?.blocked&&state.capabilities.includes('clients.write')&&state.detail.item.status==='active',
      onStateChange:()=>{if(current())render()},onDenied:error=>{if(!current())return;if(error.status===404){void recoverUnavailableCustomValues(item.id);return;}denyRead();if(error.status===401)try{void Promise.resolve(onAuthError(error)).catch(()=>{})}catch{}},
      onChanged:()=>{if(!current()||relations?.locked())return;dropCustomValues();state.notice=recordCustomValuesText('saved');state.detail=null;state.cursor=null;void load({afterMutation:true})},
      onReload:()=>{if(!current()||relations?.locked())return;dropCustomValues();state.detail=null;state.cursor=null;void load({afterMutation:true})}
    });customValues=controller;queueMicrotask(()=>{if(customValues===controller&&controller.current())void controller.load()});
  }

  function ensureRelations(){
    if(relations&&!relations.controller.current())dropRelations();
    const methods=['readCapabilitiesSnapshot','readClient','list','readTasks','readDocuments','readProperties','readPolicies','readClientNotes','readClientMortgages','readClientActivity','readPolicyholders'];
    const owner=state.detail,identity=state.identity,detail=detailGeneration;
    if(relations||!owner?.item||!methods.every(k=>typeof client[k]==='function'))return;
    const current=()=>mounted&&state.detail===owner&&identity===state.identity&&identity.current()&&detailGeneration===detail&&isCurrentContext(state.contextKey)&&state.readVerified;
    relations=createStaffClientRelations({client,clientId:owner.item.id,getContext,current,blocked:()=>!current()||state.saving||state.loading||Boolean(state.editor)||Boolean(owner.verification?.busy)||Boolean(customValues?.blocked)||Boolean(intake?.blocked)||Boolean(personalViews?.state.busy)||sharedViewsBlocked(personalViews),
      onProfile:(item,snapshot)=>{if(!current())return;owner.item=item;state.capabilities=[...snapshot.capabilities];render()},
      onDenied:async error=>{if(!current())return;denyRead();if(error.status===401)try{await onAuthError(error)}catch{}},onOpenSource:onOpenRelated,assetWriteOptions,onPendingChange:pending=>{if(current()){render();onPendingChange(pending)}}});
  }

  function renderDetail() {
    const action=captureAction();
    const panel = el('section'); panel.setAttribute('aria-labelledby', 'staff-client-directory-detail-title');
    const heading = el('h3', '', 'Perfil del cliente'); heading.id = 'staff-client-directory-detail-title'; panel.append(heading);
    if (state.detail.loading) panel.append(el('p', 'staff-client-directory-status', 'Cargando perfil autorizado…'));
    else if (state.detail.error) panel.append(el('p', 'staff-client-directory-error', state.detail.error));
    else if (state.detail.item) {
      const details = el('dl', 'staff-client-directory-detail');
      for (const [label, value] of [['Nombre', state.detail.item.displayName], ['Correo', state.detail.item.email || 'No disponible para esta sesión'], ['Teléfono', state.detail.item.phone || 'No disponible para esta sesión'], ['Estado', state.detail.item.status === 'active' ? 'Activo' : state.detail.item.status], ['Versión', String(state.detail.item.version)]]) {
        const field=el('dd','',value);if(label==='Nombre'||label==='Correo'&&state.detail.item.email||label==='Teléfono'&&state.detail.item.phone)field.setAttribute('data-portal-translate','off');details.append(el('dt','',label),field);
      }
      panel.append(details);
      if(state.detail.customFieldsUnavailable)panel.append(el('p','staff-client-directory-status','Los campos configurables no están disponibles en esta lectura.'));
      else {ensureCustomValues();const fields=renderRecordCustomValues(customValues);if(fields){if(relations?.locked())for(const control of fields.querySelectorAll('button,input,select,textarea'))control.disabled=true;panel.append(fields);}}
      if (state.capabilities.includes('clients.write')) panel.append(renderContactVerification(state.detail.item));
    }
    if(state.detail?.item){ensureRelations();if(relations){const mount=el('div');panel.append(mount);relations.mount(mount)}}
    const close = el('button', 'btn', 'Cerrar perfil'); close.type = 'button';close.disabled=!canAct(); close.addEventListener('click', () => {if(!action())return; dropRelations();detailGeneration++;dropCustomValues(); state.detail = null; render(); }); panel.append(close);
    return panel;
  }

  function renderContactVerification(item) {
    const action=captureAction();
    const verification=state.detail.verification??{busy:false,error:'',message:'',challenge:null};
    const section=el('section','staff-client-verification');section.setAttribute('aria-label','Verificación simulada de contacto');
    section.append(el('h4','','Verificación de contacto · DEMO'));
    section.append(el('p','staff-client-directory-note','Simulación local. No se envía email ni SMS y este resultado no confirma control del destino.'));
    if(verification.error){const error=el('p','staff-client-directory-error',verification.error);error.setAttribute('role','alert');section.append(error)}
    if(verification.message){const messageNode=el('p','staff-client-directory-status',verification.message);messageNode.setAttribute('role','status');section.append(messageNode)}
    const channels=el('div','staff-client-verification-channel');
    for(const [channel,label,available] of [['email','Simular por email',item.email],['sms','Simular por SMS',item.phone]]){
      if(!available)continue;
      const start=el('button','btn sm',verification.busy?'Preparando…':label);start.type='button';start.disabled=verification.busy||Boolean(relations?.locked());
      start.addEventListener('click',()=>{if(action())void startContactVerification(item,channel)});channels.append(start);
    }
    if(channels.childNodes.length)section.append(channels);
    if(verification.challenge){
      const challenge=verification.challenge;
      const status=el('p','staff-client-directory-status',`Estado: ${challenge.status} · vence ${new Date(challenge.expiresAt).toLocaleTimeString()}`);section.append(status);
      if(challenge.demoCode){const code=el('p','staff-client-verification-code',`Código local: ${challenge.demoCode}`);code.setAttribute('aria-label','Código de verificación de demostración');section.append(code)}
      if(challenge.demoCode&&challenge.status==='pending'){
        const form=el('form','staff-client-verification-form');const label=el('label','','Código de seis dígitos');const input=el('input');input.name='code';input.inputMode='numeric';input.pattern='[0-9]{6}';input.maxLength=6;input.required=true;input.autocomplete='one-time-code';label.append(input);form.append(label);
        const verify=el('button','btn primary',verification.busy?'Verificando…':'Confirmar simulación');verify.type='submit';verify.disabled=verification.busy||Boolean(relations?.locked());input.disabled=Boolean(relations?.locked());form.append(verify);
        form.addEventListener('submit',event=>{event.preventDefault();if(!action()||!form.reportValidity()||verification.busy)return;void completeContactVerification(item,challenge,input.value)});section.append(form);
      }
    }
    return section;
  }

  async function startContactVerification(item,channel){
    if(!state.capabilities.includes('clients.write')||!state.detail?.item||state.detail.item.id!==item.id)return;
    const requestContext=state.contextKey;const generation=detailGeneration;
    state.detail.verification={busy:true,error:'',message:'',challenge:null};render();
    if(discardStaleContext(requestContext))return;
    try{const challenge=await client.createLocalContactVerificationChallenge(item.id,channel);if(generation!==detailGeneration||state.detail?.item?.id!==item.id)return;if(discardStaleContext(requestContext))return;state.detail.verification={busy:false,error:'',message:challenge.demoCode?'Código disponible solo en esta pantalla demo.':'Este desafío ya se había creado; solicita uno nuevo para mostrar el código.',challenge}}
    catch(error){if(generation!==detailGeneration||state.detail?.item?.id!==item.id)return;if(discardStaleContext(requestContext))return;if(error.status===401)onAuthError(error);state.detail.verification={busy:false,error:error.message,message:'',challenge:null}}
    render();
  }

  async function completeContactVerification(item,challenge,code){
    if(!state.capabilities.includes('clients.write')||!state.detail?.item||state.detail.item.id!==item.id)return;
    const requestContext=state.contextKey;const generation=detailGeneration;
    state.detail.verification={...state.detail.verification,busy:true,error:'',message:''};render();
    if(discardStaleContext(requestContext))return;
    try{const result=await client.verifyLocalContactChallenge(item.id,challenge.id,code);if(generation!==detailGeneration||state.detail?.item?.id!==item.id)return;if(discardStaleContext(requestContext))return;state.detail.verification={busy:false,error:'',message:result.outcome==='simulated'?'Verificación simulada. El contacto continúa sin verificación real.':`Resultado de la simulación: ${result.outcome}.`,challenge:{...challenge,status:result.outcome,demoCode:result.outcome==='pending'?challenge.demoCode:null}}}
    catch(error){if(generation!==detailGeneration||state.detail?.item?.id!==item.id)return;if(discardStaleContext(requestContext))return;if(error.status===401)onAuthError(error);state.detail.verification={...state.detail.verification,busy:false,error:error.message}}
    render();
  }

  async function load({ append = false, afterMutation=false, personalRead=false, sharedRead=false } = {}) {
    if(carrierOpen||editFlow?.locked()||relations?.locked()||state.saving&&!afterMutation||personalViews?.state.busy&&!personalRead||sharedViewsBlocked(personalViews)&&!sharedRead||customValues?.blocked&&!afterMutation||intake?.blocked&&!afterMutation)return;
    if(!isCurrentContext(state.contextKey)){discardForContextChange();render();return}
    const generation=++state.generation,requestContext=state.contextKey,identity=state.identity,previousPage=state.page,previousAuthority=state.readAuthority;
    const keys=staffClientViewCustomKeys({schemaVersion:state.columns.some(isStaffClientCustomColumn)?2:1,q:state.query,status:state.status,sort:state.sort,columns:state.columns});
    const filters={q:state.query,status:state.status,sort:state.sort,keys:JSON.stringify(keys)};
    const current=()=>generation===state.generation&&isCurrentContext(requestContext)&&identity.current()&&state.query===filters.q&&state.status===filters.status&&state.sort===filters.sort&&JSON.stringify(state.columns.filter(isStaffClientCustomColumn).map(k=>k.slice(7)))===filters.keys;
    dropEdit();dropRelations();dropIntake();dropCustomValues();detailGeneration++;state.page=null;state.detail=null;state.editor=null;state.capabilities=[];state.readVerified=false;state.readAuthority=null;state.loading=true;state.error='';if(!afterMutation&&!state.recentlyDeleted&&state.notice!==CONTEXT_CHANGED_NOTICE)state.notice='';render();
    try{
      const snapshot=typeof client.readCapabilitiesSnapshot==='function'?await client.readCapabilitiesSnapshot():{role:identity.role,capabilities:await client.capabilities(),accessPolicy:null};
      if(!current())return;
      if(snapshot.role!==identity.role||!Array.isArray(snapshot.capabilities)||!snapshot.capabilities.includes('clients.read'))throw Object.assign(Error(),{status:403});
      const authority=JSON.stringify([snapshot.role,[...snapshot.capabilities].sort(),snapshot.accessPolicy]);
      const retain=append&&previousPage&&previousAuthority===JSON.stringify([authority,previousPage?.customFieldColumns??null]);
      const options={q:state.query,status:state.status,sort:state.sort,cursor:retain?state.cursor:null,limit:25};
      const page=typeof client.readClientsWithCustomFields==='function'?await client.readClientsWithCustomFields(options,keys):await client.readClients(options);
      if(!current())return;
      const sameCatalog=JSON.stringify(previousPage?.customFieldColumns??null)===JSON.stringify(page.customFieldColumns??null);
      if(retain&&!sameCatalog)throw Object.assign(Error(),{status:409});
      state.page=retain&&sameCatalog?{...page,items:[...previousPage.items.filter(old=>!page.items.some(item=>item.id===old.id)),...page.items],nextCursor:page.nextCursor}:page;
      state.cursor=retain?state.cursor:null;state.capabilities=[...snapshot.capabilities];state.readAuthority=JSON.stringify([authority,page.customFieldColumns??null]);state.readVerified=true;
      if(!state.editor&&typeof client.readClientCreateAttempt==='function'&&typeof client.readCustomFields==='function'){const recovery=createClientIntakeJournal({agencyId:identity.agencyId,membershipId:identity.membershipId,role:identity.role,current,...(intakeOptions.storage?{storage:intakeOptions.storage}:{})}).read();if(recovery.marker||recovery.error)state.editor={mode:'create',item:null};}
    }catch(error){
      if(!current())return;
      if([401,403,404].includes(error.status)){denyRead();if(error.status===401){try{await onAuthError(error)}catch{}}return;}
      state.page=null;state.detail=null;state.editor=null;state.capabilities=[];state.readVerified=false;state.readAuthority=null;state.cursor=null;
      state.error='No se pudieron leer los clientes. Reintenta la lectura.';
    }finally{if(generation===state.generation&&isCurrentContext(requestContext)){state.loading=false;render()}}
  }

  async function saveClient(data) {
    if(!canAct()||!state.capabilities.includes('clients.write'))return;
    const requestContext=state.contextKey;
    state.saving = true; state.error = ''; state.notice = ''; render();
    if(discardStaleContext(requestContext))return;
    const fields = { displayName: String(data.get('displayName')).trim(), email: String(data.get('email')).trim() || null, phone: String(data.get('phone')).trim() || null };
    try {
      await client.createClient(fields);
      if(discardStaleContext(requestContext))return;
      state.editor = null; state.notice = 'Cliente creado.'; state.cursor = null; await load({afterMutation:true});
    } catch (error) { if(discardStaleContext(requestContext))return; state.error = error.message; if (error.status === 401) onAuthError(error); }
    finally { if(isCurrentContext(requestContext)){state.saving = false; render();} }
  }

  async function openDetail(id,{customFieldsUnavailable=false}={}) {
    if(!canAct())return;
    if (state.contextKey !== currentContext()) { discardForContextChange(); render(); return; }
    dropRelations();dropCustomValues();const generation=++detailGeneration;
    const requestContext = state.contextKey;
    state.detail = { loading: true, item: null, error: '' }; render();
    try { const item=await client.readClient(id);if(generation!==detailGeneration)return;if(requestContext!==currentContext()||requestContext!==state.contextKey){discardForContextChange();render();return}state.detail = { loading: false, item, error: '', customFieldsUnavailable }; }
    catch (error) { if(generation!==detailGeneration)return;if(discardStaleContext(requestContext))return;if([401,403,404].includes(error.status)){denyRead();if(error.status===401){try{await onAuthError(error)}catch{}}return;}if(customFieldsUnavailable){denyRead();state.error='No se pudieron leer los clientes. Reintenta la lectura.';render();return;}state.detail = { loading: false, item: null, error: error.message }; }
    render();
  }

  async function deleteClient(item) {
    if(!canAct()||!state.capabilities.includes('clients.write'))return;
    if (!globalThis.confirm?.(`¿Eliminar a ${item.displayName}? Se marcará como eliminado y dejará de aparecer en las carteras activas. El registro se puede restaurar con los controles de administración de la agencia.`)) return;
    const requestContext=state.contextKey;
    const attemptId=`${requestContext}:${item.id}:${item.version}`;
    let idempotencyKey=deleteAttempts.get(attemptId);
    if(!idempotencyKey){idempotencyKey=globalThis.crypto?.randomUUID?.();if(typeof idempotencyKey!=='string')throw new Error('No se pudo generar una clave segura para eliminar el cliente.');deleteAttempts.set(attemptId,idempotencyKey)}
    state.saving=true;state.error = ''; state.notice = '';render();
    if(discardStaleContext(requestContext))return;
    try {
      const deleted = await client.deleteClient(item.id, item.version, idempotencyKey);
      if(discardStaleContext(requestContext))return;
      deleteAttempts.delete(attemptId);
      state.recentlyDeleted = {id:deleted.id,status:deleted.status,version:deleted.version};
      state.notice = 'Cliente eliminado de la cartera activa.';
      await load({afterMutation:true});
    } catch (error) { if(discardStaleContext(requestContext))return; state.error = error.message; if (error.status === 401) onAuthError(error); else if (error.status === 412) state.notice = 'El cliente cambió en otra sesión; se actualizará la cartera.'; await load({afterMutation:true}); }
    finally{if(isCurrentContext(requestContext)){state.saving=false;render()}}
  }

  async function restoreRecentlyDeleted() {
    const deleted = state.recentlyDeleted;
    if (!canAct()||!deleted || currentRole() !== 'agency_admin' || !state.capabilities.includes('agency.access.manage')) return;
    const requestContext=state.contextKey;
    state.saving=true;state.error = ''; state.notice = 'Restaurando cliente…'; render();
    if(discardStaleContext(requestContext))return;
    try {
      await client.restoreClient(deleted.id, deleted.version);
      if(discardStaleContext(requestContext))return;
      state.recentlyDeleted = null; state.notice = 'Cliente restaurado.'; await load({afterMutation:true});
    } catch (error) { if(discardStaleContext(requestContext))return; state.error = error.message; if (error.status === 401) onAuthError(error); await load({afterMutation:true}); }
    finally{if(isCurrentContext(requestContext)){state.saving=false;render()}}
  }

  return Object.freeze({
    async mount(target) {
      if (!target?.append) throw new TypeError('A mount element is required.');
      const nextContext = currentContext();
      if (state.contextKey !== null && state.contextKey !== nextContext) discardForContextChange();
      if (mounted && target === container && state.contextKey === nextContext) { render(); return; }
      if (container && container !== target) container.replaceChildren();
      if(mounted&&state.contextKey===nextContext&&(carrierOpen||relations?.locked()||editFlow?.locked())){container=target;if(carrierOpen)await carrierCatalog.mount(target);else render();return;}
      mounted=true;container=target;state.contextKey=nextContext;state.identity=captureIdentity();
      await load();
    },
    blocked:()=>Boolean(carrierCatalog?.navigationBlocked()||relations?.locked()||editFlow?.locked()),
    refresh() { if(carrierOpen)return carrierCatalog?.refresh();if(editFlow?.locked()||relations?.locked()||state.saving||personalViews?.state.busy||sharedViewsBlocked(personalViews)||customValues?.blocked||intake?.blocked)return Promise.resolve();state.cursor = null; return load(); },
    dispose() { state.generation++; detailGeneration++;dropCarrier();dropEdit();dropRelations();dropIntake();dropCustomValues();dropPersonalViews();state.columns=[...STAFF_CLIENT_VIEW_COLUMNS];deleteAttempts.clear();state.recentlyDeleted=null;state.notice='';state.error='';state.query='';state.status='all';state.sort='name_asc';state.cursor=null;state.contextKey=null;state.readVerified=false;state.readAuthority=null;state.identity=null; state.capabilities = []; state.page = null; state.detail = null; state.editor = null; state.loading = false; state.saving = false; container?.replaceChildren(); container = null; mounted = false; },
  });
}
