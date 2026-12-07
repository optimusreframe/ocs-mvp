import {inboxLabel} from './staff-task-inbox-labels.js';
import {createInboxTaskActivity,appendInboxTaskActivity} from './inbox-task-activity.js';
import {createInboxBoardMoves} from './inbox-board-moves.js';
import {appendInboxLayoutSwitch,appendInboxTaskCollection} from './inbox-task-board-view.js';
import{createInboxCreationRecovery}from'./inbox-creation-recovery.js';
import{appendInboxCreationRecovery}from'./inbox-creation-view.js';
import{createInboxTaskWriteRecovery}from'./inbox-task-write-recovery.js';
import{appendInboxTaskWriteRecovery}from'./inbox-task-write-view.js';
import{captureStaffHomeClaimFocus}from'./staff-home-claim-focus.js';
import{appendTaskCreateFields}from'./task-create-fields.js';
import {taskReadAssigneeLabel} from './task-read-reference.js';
import {setTaskAssigneeChoiceLabel,taskAssigneeChoiceLabel} from './task-assignee-reference.js';
import {captureInboxPermissionFocus,captureInboxInitialTaskFocus,captureInboxFilterFocus} from './inbox-permission-focus.js';
import {createInboxCreateOptionsReader} from './inbox-create-options-reader.js';
import {createInboxCollectionReader} from './inbox-collection-reader.js';
import {createInboxTaskDetailReader} from './inbox-task-detail-reader.js';
import {createInboxTaskMutations} from './inbox-task-mutations.js';
import {createInboxChecklistMutations} from './inbox-checklist-mutations.js';
import { toDateTimeLocalValue } from './datetime-local-value.js';
import { taskCompletionReadiness, taskCompletionReadinessMessage } from './task-completion-readiness.js';

const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = inboxLabel(text); return node; };
const literal=(tag,cls,text)=>{const node=el(tag,cls);node.textContent=text;return node;};
const TASK_STATES = [['', 'Todos'], ['open', 'Abiertas'], ['in_progress', 'En curso'], ['blocked', 'Bloqueadas'], ['done', 'Completadas'], ['cancelled', 'Canceladas']];
const TRANSITIONS = { open: ['in_progress', 'blocked', 'done', 'cancelled'], in_progress: ['blocked', 'done', 'cancelled'], blocked: ['open', 'in_progress', 'done', 'cancelled'] };
const STATUS_LABELS = { open: 'Abierta', in_progress: 'En curso', blocked: 'Bloqueada', done: 'Completada', cancelled: 'Cancelada' };
const selectedTaskParent = selection => selection.startsWith('client:') ? { claimId: null, clientId: selection.slice(7) } : selection || null;
const taskParent = task => task.clientId ? { claimId: null, clientId: task.clientId } : task.claimId;
const PRIORITY_LABELS = { low: 'Baja', normal: 'Normal', high: 'Alta', urgent: 'Urgente' };

export function createStaffTaskInbox({ client, onAuthError = () => {}, onOpenClaim = () => {}, onOpenClient, onOpenClaimTask, initialFilters, openCreate = false, initialTaskId = null, initialLayout = 'list', getContext = () => '', commandStorage } = {}) {
  if (!client || typeof client.readTasks !== 'function' || typeof client.capabilities !== 'function') throw new TypeError('The authenticated task workspace is required.');
  const state = { layout:initialLayout==='board'?'board':'list',layoutEpoch:0,boardPreparing:false,boardError:'', capabilities: [], query: initialFilters?.query ?? '', status: initialFilters?.status ?? '', sort: initialFilters?.sort ?? 'updated_desc', cursor: null, page: null, loading: false, error: '', notice: '', detail: null, generation: 0, detailGeneration: 0, mutation: false, mutationRetry: null, createOpen: openCreate, createLoading: false, createSaving: false, createError: '', createAssigneeError: '', createClaims: [], createClaimsCursor: null, createClaimsQuery: '', createClaimId: '', createClients: [], createClientsCursor: null, createClientsQuery: '', createClientsLoading: false, createClientError: '', createClientsRequest: 0, createAssignees: [], createAssigneeCursor: null, createAssigneesLoading: false, createDraft: null, createRetry: null, createGeneration: 0, createClaimsRequest: 0, createAssigneeRequest: 0, contextKey: null };
  let commandFocus=null,commandFocusReady=false,boardFocusPending=false,renderToken=null;
  const commandFlow=createInboxTaskWriteRecovery({state,client,currentContext,isCurrentContext,render,onDenied:handleTaskAccessDenial,onWriteDenied(){checklistMutations.reset();taskMutations.reset();state.mutationRetry=null;if(state.detail)state.detail.reopenDraft=null},getStorage:commandStorage,onFocus(phase){if(phase==='show'&&boardFocusPending){boardFocusPending=false;commandFocusReady=true;return}if(['show','begin','cancel'].includes(phase)){commandFocus?.cancel();commandFocus=globalThis.document?captureStaffHomeClaimFocus(document,{selector:phase==='cancel'?'[data-inbox-detail-title]':'[data-task-command-heading]'}):null}commandFocusReady=phase!=='begin'},async onResolved(marker){checklistMutations.reset();taskMutations.reset();state.mutationRetry=null;state.detail=null;state.page=null;state.error='';state.generation++;state.detailGeneration++;await load();if(state.capabilities.includes('tasks.read'))await openTask(marker.taskId)}});
  const creationRecovery=createInboxCreationRecovery({state,client,currentContext,isCurrentContext,getStorage:commandStorage,render,onDenied:handleTaskAccessDenial,onFocus(phase){if(phase==='begin'){commandFocus?.cancel();commandFocus=globalThis.document?captureStaffHomeClaimFocus(document,{selector:'[data-inbox-creation-heading]'}):null}commandFocusReady=phase==='finish'},async onResolved(proof){checklistMutations.reset();taskMutations.reset();state.mutationRetry=null;state.createOpen=false;state.createDraft=null;state.checklistDraft=null;state.detail=null;state.page=null;state.error='';state.generation++;state.detailGeneration++;await load();const taskId=proof.task?.id??proof.info.taskId;if(taskId&&state.capabilities.includes('tasks.read'))await openTask(taskId)}});
  const commandRecovery=Object.freeze({...commandFlow,beginCreation:attempt=>creationRecovery.begin(attempt),reset(){commandFlow.reset();creationRecovery.reset()},reconcile(){commandFlow.reconcile();creationRecovery.reconcile()},blocked:()=>commandFlow.blocked()||creationRecovery.blocked(),writeBlocked:allow=>commandFlow.writeBlocked(allow)||creationRecovery.pending(),view(){const v=commandFlow.view(),refs=creationRecovery.view().refs;return{...v,coordinationOrigins:v.coordinationOrigins?.filter(origin=>!refs.some(ref=>ref.family===origin.family&&ref.storageKey===origin.storageKey&&ref.key===origin.key))}}});
  const checklistMutations=createInboxChecklistMutations({state,client,currentContext,isCurrentContext,render,onDenied:handleTaskAccessDenial,onIdentityChange:discardForContextChange,makeKey:makeIdempotencyKey,commandRecovery});
  const taskMutations=createInboxTaskMutations({state,client,currentContext,isCurrentContext,render,onDenied:handleTaskAccessDenial,onIdentityChange:discardForContextChange,makeKey:makeIdempotencyKey,transitions:TRANSITIONS,commandRecovery});
  function mutationsBlocked(){return commandRecovery.blocked()||checklistMutations.blocked()||taskMutations.blocked();}
  function commandResultHeading(kind){const v=commandRecovery.view();return !v.review&&!v.proof&&!v.message&&!v.journal.marker&&!v.journal.error&&(kind==='step'?v.focusKind==='checklist-update':v.focusKind!=='checklist-update')}

  const detailReader=createInboxTaskDetailReader({state,client,currentContext,isCurrentContext,blocked:mutationsBlocked,render,onDenied:handleTaskAccessDenial,onIdentityChange:discardForContextChange});
  const collectionReader=createInboxCollectionReader({state,client,currentContext,isCurrentContext,blocked:()=>checklistMutations.blocked(),blockedApply:mutationsBlocked,render,onDenied:handleTaskAccessDenial,onIdentityChange:discardForContextChange});
  const createOptions=createInboxCreateOptionsReader({state,client,identity:collectionReader.identity,blocked:mutationsBlocked,render,onDenied:handleTaskAccessDenial,onIdentityChange:discardForContextChange});
  const boardMoves=createInboxBoardMoves({state,collectionReader,detailReader,taskMutations,transitions:TRANSITIONS,blocked:mutationsBlocked,writeBlocked:()=>commandRecovery.writeBlocked(),render,onFocus(phase){
    if(phase==='prepare'){commandFocus?.cancel();commandFocus=captureStaffHomeClaimFocus(document,{selector:'[data-inbox-board-focus-target]'});boardFocusPending=true;commandFocusReady=false}
    else if(boardFocusPending){boardFocusPending=false;commandFocusReady=true}
    else if(document.activeElement?.isConnected!==false&&document.activeElement?.getAttribute?.('data-task-command-heading')!==null&&document.activeElement?.getAttribute?.('data-task-command-heading')!==undefined){commandFocus=captureStaffHomeClaimFocus(document,{selector:'[data-task-command-heading]'});commandFocusReady=true}
  }});
  let container;
  let taskActivity=null,activityLanguageObserver=null;
  function retireTaskActivity(){taskActivity?.reader.dispose();taskActivity=null;}
  function renderTaskActivityChange(){
    const active=document.activeElement,key=active?.dataset?.taskActivityFocus,focused=Boolean(key&&container?.contains(active));
    render();if(focused&&['toggle','refresh','more'].includes(key)){const target=container?.querySelector('[data-task-activity-focus="'+key+'"]');(target&&!target.disabled?target:container?.querySelector('[data-task-activity-focus="toggle"]'))?.focus();}
  }
  function appendTaskActivity(panel,detail){
    if(typeof client.readTaskActivity!=='function'||typeof client.readCapabilitiesSnapshot!=='function')return;
    if(taskActivity&&!taskActivity.reader.current())retireTaskActivity();
    if(mutationsBlocked()||state.detailReadBusy||!detailReader.visible(detail))return;
    if(!taskActivity){
      const generation=state.detailGeneration,task=detail.task,version=task.version;
      const current=()=>Boolean(mounted&&container&&state.detail===detail&&state.detailGeneration===generation&&detail.task===task&&task.version===version&&detailReader.visible(detail)&&!state.detailReadBusy&&!mutationsBlocked());
      taskActivity={reader:createInboxTaskActivity({client,taskId:task.id,getContext:currentContext,current,onChange:renderTaskActivityChange,onTaskDenied:handleTaskAccessDenial})};
    }
    appendInboxTaskActivity({doc:document,parent:panel,reader:taskActivity.reader});
  }
  let mounted = false;
  let initialTaskFocus=null,initialTaskFocusAbandoned=false;
  function currentContext() { try { return getContext() ?? ''; } catch { return ''; } }
  function isCurrentContext(context) { return context === currentContext() && context === state.contextKey; }
  function discardStaleContext(context) { if (isCurrentContext(context)) return false; if (state.contextKey !== currentContext()) { discardForContextChange(); render(); } return true; }
  function discardForContextChange() {
    retireTaskActivity();
    boardMoves.reset();boardFocusPending=false;commandRecovery.reset();commandFocus?.cancel();commandFocus=null;initialTaskId=null;initialTaskFocus?.cancel();initialTaskFocus=null;
    mounted=false;
    checklistMutations.reset();taskMutations.reset();detailReader.reset();collectionReader.reset();createOptions.reset();
    state.generation++; state.detailGeneration++; state.createGeneration++; state.contextKey = currentContext(); state.capabilities = []; state.query = ''; state.status = ''; state.sort = 'updated_desc'; state.cursor = null; state.page = null; state.loading = false; state.error = ''; state.detail = null; state.mutation = false; state.mutationRetry = null; state.createOpen = false; state.createLoading = false; state.createSaving = false; state.createError = ''; state.createAssigneeError = ''; state.createClients = []; state.createClientsCursor = null; state.createClientsQuery = ''; state.createClientsLoading = false; state.createClientError = ''; state.createClientsRequest++; state.createClaims = []; state.createClaimsCursor = null; state.createClaimsQuery = ''; state.createClaimId = ''; state.createAssignees = []; state.createAssigneeCursor = null; state.createAssigneesLoading = false; state.createDraft = null; state.createRetry = null; state.notice = 'Cambió la agencia, el rol o la sesión; se descartaron las tareas anteriores.';
  }

  function redactDeniedTaskRead(error) {
    retireTaskActivity();
    boardMoves.reset();boardFocusPending=false;commandRecovery.reset();commandFocus?.cancel();commandFocus=null;
    checklistMutations.reset();taskMutations.reset();detailReader.reset();collectionReader.reset();createOptions.reset();
    state.generation++; state.detailGeneration++; state.createGeneration++;
    state.capabilities = state.capabilities.filter(capability => capability !== 'tasks.read');
    state.page = null; state.loading = false; state.detail = null; state.mutationRetry = null; state.createDraft = null; state.createRetry = null;
    state.createClients = []; state.createClientsCursor = null; state.createClientsQuery = ''; state.createClientsLoading = false; state.createClientError = ''; state.createClientsRequest++; state.createClaims = []; state.createClaimsCursor = null; state.createAssignees = []; state.createAssigneeCursor = null;
    state.createLoading = false; state.createAssigneesLoading = false; state.createOpen = false;
    state.error = error?.message || 'El permiso para consultar tareas ya no está disponible; se ocultaron los datos cargados.';
    mounted = false;
  }

  function redactMissingTaskDetail(taskId) {
    retireTaskActivity();
    boardMoves.reset();boardFocusPending=false;commandRecovery.reset();commandFocus?.cancel();commandFocus=null;
    checklistMutations.reset();taskMutations.reset();detailReader.reset();collectionReader.reset({keepIdentity:true});
    state.generation++; state.detailGeneration++; state.detail = null; state.mutationRetry = null;
    if (state.page) state.page = { ...state.page, items: state.page.items.filter(task => task.id !== taskId) };
    state.notice = 'La tarea ya no está disponible para este rol; se actualizaron las tareas visibles.';
    render(); void load();
  }

  function handleTaskAccessDenial(error, taskId = null) {
    if (![401, 403, 404].includes(error.status)) return false;
    if (error.status === 404 && taskId) redactMissingTaskDetail(taskId);
    else { redactDeniedTaskRead(error); render(); if (error.status === 401) onAuthError(error); }
    return true;
  }

  function addSelect(form, name, labelText, options, value) {
    const label = el('label', '', labelText); const select = el('select'); select.name = name; select.setAttribute('aria-label', inboxLabel(labelText));
    for (const [optionValue, text] of options) { const option = (name==='assigneeMembershipId'&&optionValue?literal:el)('option', '', text); option.value = optionValue; option.selected = optionValue === value; select.append(option); }
    label.append(select); form.append(label); return select;
  }

  function render() {
    if (!container) return;
    const filterIdentity=state.collectionIdentity,finishFilterFocus=captureInboxFilterFocus(container,()=>Boolean(filterIdentity?.()&&state.capabilities.includes('tasks.read')));
    commandRecovery.reconcile();collectionReader.reconcile();createOptions.reconcile();detailReader.reconcile();taskMutations.reconcile();checklistMutations.reconcile();
    if (state.contextKey !== null && state.contextKey !== currentContext()) discardForContextChange();
    if(taskActivity&&!taskActivity.reader.current())retireTaskActivity();
    const token=renderToken=Symbol('Inbox render'),own=collectionReader.identity(),current=()=>renderToken===token&&own()&&state.capabilities.includes('tasks.read');
    container.replaceChildren();
    
    const root = el('section', 'staff-task-inbox'); root.setAttribute('aria-label', inboxLabel('Bandeja autenticada de tareas'));root.setAttribute('data-inbox-mode',state.layout);
    root.append(el('p', 'staff-task-note', 'Bandeja vinculada a la agencia seleccionada. El servidor filtra por permisos y alcance de tarea y de su claim o cliente asociado; completar sigue sujeto a checklist requerido.'));
    if (state.notice) { const status = el('p', 'staff-task-status', state.notice); status.setAttribute('role', 'status'); root.append(status); }
    if (state.error) { const error = el('p', 'staff-task-error', state.error); error.setAttribute('role', 'alert'); root.append(error); }
    const taskProof=taskMutations.proof();if(taskProof){const proof=el('p','staff-task-status');proof.setAttribute('role','status');if(commandResultHeading('task'))proof.setAttribute('data-task-command-heading','');proof.append(el('strong','','Tarea confirmada'),document.createTextNode(` · ${taskProof.title} · v${taskProof.version}`));root.append(proof)}
    if(state.taskReadBlocked&&state.taskRecovery){const recovery=state.taskRecovery,refresh=el('button','btn','Actualizar lecturas de tareas');refresh.type='button';refresh.disabled=state.mutation;refresh.addEventListener('click',()=>void taskMutations.recover(recovery));root.append(refresh)}
    const checklistProof=checklistMutations.proof();if(checklistProof){const proof=el('p','staff-task-status');proof.setAttribute('role','status');if(commandResultHeading('step'))proof.setAttribute('data-task-command-heading','');proof.append(el('strong','','Paso confirmado'),document.createTextNode(` · ${checklistProof.title} · v${checklistProof.version}`));root.append(proof)}
    if(state.checklistReadBlocked&&state.checklistRecovery){const recovery=state.checklistRecovery,refresh=el('button','btn','Actualizar lecturas de tareas');refresh.type='button';refresh.disabled=state.mutation;refresh.addEventListener('click',()=>void checklistMutations.recover(recovery));root.append(refresh)}

    appendInboxTaskWriteRecovery(root,commandRecovery);appendInboxCreationRecovery(root,creationRecovery);
    if (state.mutationRetry && creationRecovery.canReplay(state.mutationRetry) && !['task.update','task.status','task.reopen','task.checklist.update'].includes(state.mutationRetry.kind)) { const retryMessage = el('p', 'staff-task-error', `La respuesta de ${state.mutationRetry.label} pudo perderse. Reintenta la misma operación; sus campos están bloqueados.`); retryMessage.setAttribute('role', 'alert'); const retry = el('button', 'btn primary', state.mutation ? 'Reintentando…' : 'Reintentar guardado'); retry.type = 'button'; retry.disabled = state.mutation; retry.addEventListener('click', () => void retryTaskMutation()); root.append(retryMessage, retry); }
    if (!state.capabilities.includes('tasks.read')) {
      root.append(el('p', 'staff-task-note', 'Tu rol no tiene permiso para consultar tareas en esta agencia.'));
      const permissionAction=collectionReader.action({permission:true}),retry = el('button', 'btn', state.loading ? 'Verificando permisos…' : 'Volver a verificar permisos'); retry.type = 'button'; retry.disabled = state.loading;
      retry.setAttribute('data-inbox-permission-recheck','');retry.addEventListener('click',async()=>{if(!permissionAction())return;const own=collectionReader.identity(),focusContainer=container,finish=captureInboxPermissionFocus(focusContainer,retry,()=>container===focusContainer&&own());mounted=false;state.capabilities=[];state.error='';try{await mount(container)}finally{finish()}}); root.append(retry);
      container.append(root); finishFilterFocus();return;
    }
    appendInboxLayoutSwitch(root,{layout:state.layout,disabled:state.boardPreparing||state.detailReadBusy,current,onChange(mode){
      if(mode===state.layout)return;
      const draft=['q','status','sort'].map(name=>[name,container.querySelector('[name="'+name+'"]')?.value]);
      const focus=captureStaffHomeClaimFocus(document,{selector:'[data-inbox-layout="'+mode+'"]'});
      state.layout=mode;state.layoutEpoch++;state.boardError='';render();
      if(own()){for(const[name,value]of draft){const field=container.querySelector('[name="'+name+'"]');if(field&&value!==undefined)field.value=value}focus.finish(own,container)}else focus.cancel();
    },refreshDisabled:state.loading||state.boardPreparing||state.detailReadBusy||mutationsBlocked(),onRefresh:()=>load()});
    const filters = el('form', 'staff-task-filters'); filters.setAttribute('role', 'search'); filters.setAttribute('aria-label', inboxLabel('Buscar y filtrar tareas'));
    const queryLabel = el('label', 'staff-task-query', 'Buscar tareas'); const query = el('input'); query.type = 'search'; query.name = 'q'; query.disabled=mutationsBlocked()||state.boardPreparing;query.maxLength = 100; query.value = state.query; query.setAttribute('aria-label', inboxLabel('Buscar tareas')); queryLabel.append(query); filters.append(queryLabel);
    const status = addSelect(filters, 'status', 'Estado', TASK_STATES, state.status);
    const sort = addSelect(filters, 'sort', 'Ordenar por', [['updated_desc', 'Actualizadas recientemente'], ['title_asc', 'Título A–Z']], state.sort);
    status.disabled=sort.disabled=mutationsBlocked()||state.boardPreparing;const apply = el('button', 'btn primary', 'Aplicar filtros');apply.disabled=mutationsBlocked()||state.boardPreparing; apply.type = 'submit'; filters.append(apply);
    const filterAction=collectionReader.action();filters.addEventListener('submit', (event) => { event.preventDefault(); if(state.boardPreparing||!current()||!filterAction())return;state.query = query.value.trim(); state.status = status.value; state.sort = sort.value; state.cursor = null; state.page = null; state.detail = null; void load(); }); root.append(filters);
    if (state.detail&&detailReader.visible()) root.append(renderDetail());
    appendInboxTaskCollection(root,{state,pending:commandRecovery.writeBlocked(),renderTask,transitions:TRANSITIONS,allowed:boardMoves.allowed,onMove:boardMoves.move,current});
    if(state.collectionFailure&&state.error&&!state.loading&&(!state.page?.nextCursor||state.collectionRestart)){const retryAction=collectionReader.action(),retry=el('button','btn',state.collectionRestart?'Releer tareas':'Reintentar tareas');retry.type='button';retry.addEventListener('click',()=>{if(retryAction())void load()});root.append(retry)}
    if (state.page?.nextCursor) { const pageAction=collectionReader.action(),pageCursor=state.page.nextCursor,pager = el('div', 'staff-task-pager'); const more = el('button', 'btn', state.loading ? 'Cargando…' : 'Cargar más tareas'); more.type = 'button'; more.disabled = state.loading||mutationsBlocked()||state.boardPreparing; more.addEventListener('click', () => { if(state.boardPreparing||!current()||!pageAction())return;void load({append:true,cursor:pageCursor}); }); pager.append(more); root.append(pager); }
    if (state.capabilities.includes('tasks.write')) {
      const toggleCreate=createOptions.toggleAction(),create = el('button', 'btn primary', state.createOpen ? 'Cerrar alta de tarea' : 'Nueva tarea'); create.type = 'button'; create.disabled = Boolean(state.boardPreparing || state.mutation || state.mutationRetry || state.checklistReadBlocked || state.taskReadBlocked||state.detailReadBusy||state.detail?.readBlocked||commandRecovery.writeBlocked()); create.setAttribute('aria-expanded', String(state.createOpen)); create.addEventListener('click',()=>void createOptions.toggle(toggleCreate)); root.append(create);
      if (state.createOpen) root.append(renderCreateForm());
    }
    if(state.layout==='board')root.querySelector('[data-task-command-heading]')?.setAttribute('data-inbox-board-focus-target','');
    container.append(root);finishFilterFocus();if(commandFocusReady&&commandFocus){commandFocus.finish(()=>state.capabilities.includes('tasks.read')&&state.contextKey===currentContext(),container);commandFocus=null;commandFocusReady=false;}
  }

  function renderTask(task,{board=false,current:originCurrent=()=>true}={}) {
    const row = el('article', 'staff-task-item');row.setAttribute('data-inbox-task-id',task.id);
    const summary = el('div'),recordTitle=literal(board?'h4':'h3','',task.title);recordTitle.setAttribute('data-inbox-task-title','');recordTitle.setAttribute('data-portal-translate','off');summary.append(recordTitle, el('small', '', `${inboxLabel(STATUS_LABELS[task.status])} · ${inboxLabel(PRIORITY_LABELS[task.priority])}`));
    const ownerLine=el('small');const owner=literal('span','',taskReadAssigneeLabel(task,document.documentElement?.lang||'es'));owner.setAttribute('data-portal-translate','off');ownerLine.append(owner,el('span','',' · '),el('span','',task.dueAt?new Date(task.dueAt).toLocaleString():'Sin fecha límite')); const claim = el('div'); claim.append(el('p', '', task.clientId ? 'Tarea de cliente' : !task.claimId ? 'Tarea de agencia' : state.capabilities.includes('claims.read') ? `Claim ${task.claimId.slice(0, 8).toUpperCase()}` : 'Claim restringido'), ownerLine);
    const due = el('div'); due.append(el('small', '', task.checklistRequired ? 'Checklist requerida' : 'Checklist opcional'), el('p', '', `Versión ${task.version}`));
    if (task.claimId && state.capabilities.includes('claims.read')) { const claimAction=collectionReader.action({row:task,claim:true}),open = el('button', 'staff-task-claim-link', 'Abrir claim'); open.type = 'button'; open.disabled=mutationsBlocked()||state.boardPreparing; open.addEventListener('click', () => {if(originCurrent()&&!state.boardPreparing&&claimAction()){if(onOpenClaimTask)onOpenClaimTask(task.claimId,task.id,()=>originCurrent()&&claimAction());else onOpenClaim(task.claimId);}}); due.append(open); }
    if(task.clientId&&onOpenClient&&state.capabilities.includes('clients.read')){
      const available=collectionReader.action({row:task}),link=el('button','staff-task-client-link',document.documentElement?.lang==='en'?'Open client':'Abrir cliente');
      link.type='button';link.disabled=mutationsBlocked()||state.boardPreparing;
      link.addEventListener('click',()=>{if(originCurrent()&&!state.boardPreparing&&available())onOpenClient(task.clientId,task.id,()=>originCurrent()&&available());});due.append(link);
    }
    const actions = el('div', 'staff-task-item-actions'); const detail = el('button', 'btn', 'Ver tarea'); detail.type = 'button';detail.setAttribute('data-inbox-task-open',task.id);detail.disabled=mutationsBlocked()||state.boardPreparing; const current=detailReader.listAction(task),rowCurrent=collectionReader.action({row:task});detail.addEventListener('click', () => {if(originCurrent()&&!state.boardPreparing&&rowCurrent()&&current()){
      const focus=typeof container?.querySelector==='function'?captureStaffHomeClaimFocus(document,{selector:'[data-inbox-detail-title]'}):null;
      void openTask(task.id).finally(()=>focus?.finish(()=>mounted&&state.detail?.task?.id===task.id&&state.contextKey===currentContext(),container));
    }}); actions.append(detail);
    row.append(summary, claim, due, actions); return row;
  }

  function renderCreateForm() {
    const mutationBlocked = Boolean(state.mutation || state.mutationRetry || state.checklistReadBlocked || state.taskReadBlocked || state.detailReadBusy || state.createSaving||commandRecovery.writeBlocked());
    const canReadClaims = state.capabilities.includes('claims.read');
    const canReadClients = state.capabilities.includes('clients.read');
    const form = el('form', 'staff-task-create'),optionsCurrent=createOptions.bind(form),createSelection=state.createClaimId,claimsCursor=state.createClaimsCursor,clientsCursor=state.createClientsCursor,assigneesCursor=state.createAssigneeCursor; form.setAttribute('aria-label', inboxLabel('Crear tarea autenticada'));
    form.append(el('h3', '', 'Nueva tarea de agencia, claim o cliente'));
    form.append(el('p', 'staff-task-note', 'Elige una tarea de agencia o vincúlala a un claim o cliente autorizado. La asociación se conserva después de crearla.'));
    if (canReadClaims) {
    const searchRow = el('div', 'staff-task-create-search'); const searchLabel = el('label', '', 'Buscar claim'); const search = el('input'); search.type = 'search'; search.name = 'claimSearch'; search.maxLength = 100; search.value = state.createClaimsQuery; searchLabel.append(search); searchRow.append(searchLabel);
    const searchButton = el('button', 'btn', state.createLoading ? 'Buscando…' : 'Buscar'); searchButton.type = 'button'; searchButton.disabled = mutationBlocked || state.createLoading; searchButton.addEventListener('click', () => { if(optionsCurrent())void createOptions.search('claims',search.value.trim()); }); searchRow.append(searchButton); form.append(searchRow);
    if (state.createLoading && !state.createClaims.length) { const loading = el('p', 'staff-task-status', 'Cargando claims autorizados…'); loading.setAttribute('role', 'status'); form.append(loading); }
    }
    if (canReadClients) {
      const row = el('div', 'staff-task-create-search'); const label = el('label', '', 'Buscar cliente'); const search = el('input'); search.type = 'search'; search.name = 'clientSearch'; search.maxLength = 100; search.value = state.createClientsQuery; label.append(search); row.append(label);
      const button = el('button', 'btn', state.createClientsLoading ? 'Buscando clientes…' : 'Buscar clientes'); button.type = 'button'; button.disabled = mutationBlocked || state.createClientsLoading; button.addEventListener('click', () => { if(optionsCurrent())void createOptions.search('clients',search.value.trim()); }); row.append(button); form.append(row);
      if (state.createClientError) { const error = el('p', 'staff-task-error', state.createClientError); error.setAttribute('role', 'alert'); form.append(error); const retry = el('button', 'btn', 'Reintentar clientes'); retry.type = 'button'; retry.disabled = mutationBlocked || state.createClientsLoading; retry.addEventListener('click',()=>{if(optionsCurrent())void createOptions.retry('clients')}); form.append(retry); }
    }
    if(state.createClaimsError){const error=el('p','staff-task-error',state.createClaimsError),retry=el('button','btn','Reintentar claims');error.setAttribute('role','alert');retry.type='button';retry.disabled=state.createLoading||mutationBlocked;retry.addEventListener('click',()=>{if(optionsCurrent())void createOptions.retry('claims')});form.append(error,retry)}
    const claimLabel = el('label', '', 'Ámbito de la tarea'); const claimSelect = el('select'); claimSelect.name = 'claimId'; claimSelect.required = false; claimSelect.setAttribute('aria-label', inboxLabel('Asociación de tarea'));
    if(state.createParentUnavailable){const review=el('option','','Revisa la asociación de la tarea');review.value='__review__';review.disabled=true;review.selected=true;claimSelect.append(review)}
    const claimPlaceholder = el('option', '', 'Tarea de agencia (sin claim)'); claimPlaceholder.value = ''; claimPlaceholder.selected = !state.createClaimId&&!state.createParentUnavailable; claimSelect.append(claimPlaceholder);
    for (const claim of canReadClaims ? state.createClaims : []) { const option = el('option', '', `Claim · ${claim.claimNumber} · ${claim.clientName} · ${claim.region}`); option.value = claim.id; option.selected = claim.id === state.createClaimId; claimSelect.append(option); }
    for (const customer of canReadClients ? state.createClients : []) { const option = el('option', '', `Cliente · ${customer.displayName}`); option.value = `client:${customer.id}`; option.selected = option.value === state.createClaimId; claimSelect.append(option); }
    claimSelect.disabled = mutationBlocked || (!canReadClaims && !canReadClients&&!state.createParentUnavailable); claimSelect.addEventListener('change',()=>{if(optionsCurrent())void createOptions.select(claimSelect.value)}); claimLabel.append(claimSelect); form.append(claimLabel);
    if (canReadClaims && state.createClaimsCursor) { const moreClaims = el('button', 'btn', state.createLoading ? 'Cargando…' : 'Cargar más claims'); moreClaims.type = 'button'; moreClaims.disabled = mutationBlocked || state.createLoading; moreClaims.addEventListener('click', ()=>{if(optionsCurrent())void createOptions.page('claims',{append:true,cursor:claimsCursor})}); form.append(moreClaims); }
    if (canReadClients && state.createClientsCursor) { const more = el('button', 'btn', state.createClientsLoading ? 'Cargando clientes…' : 'Cargar más clientes'); more.type = 'button'; more.disabled = mutationBlocked || state.createClientsLoading; more.addEventListener('click', ()=>{if(optionsCurrent())void createOptions.page('clients',{append:true,cursor:clientsCursor})}); form.append(more); }
    const draft = state.createDraft || {};
    appendTaskCreateFields({doc:document,form,fields:draft,assignees:state.createAssignees,loading:state.createAssigneesLoading,disabled:mutationBlocked,lang:document.documentElement?.lang||'es',onAssigneeChange:value=>{if(optionsCurrent()&&state.createAssignees.some(row=>row.membershipId===value))state.createDraft={...(state.createDraft||{}),assigneeMembershipId:value}}});
    if (state.createAssigneeError) { const error = el('p', 'staff-task-error', state.createAssigneeError); error.setAttribute('role', 'alert'); form.append(error); const retry = el('button', 'btn', 'Reintentar responsables'); retry.type = 'button'; retry.addEventListener('click', ()=>{if(optionsCurrent())void createOptions.retry('assignees')}); form.append(retry); }
    if (state.createAssigneeCursor) { const moreAssignees = el('button', 'btn', 'Cargar más responsables'); moreAssignees.type = 'button'; moreAssignees.disabled = state.createAssigneesLoading; moreAssignees.addEventListener('click', ()=>{if(optionsCurrent())void createOptions.page('assignees',{selection:createSelection,cursor:assigneesCursor,append:true})}); form.append(moreAssignees); }
    const submit = el('button', 'btn primary', state.createSaving ? 'Guardando…' : 'Crear tarea'); submit.type = 'submit'; submit.disabled = mutationBlocked || state.createParentUnavailable || state.createSaving || !state.capabilities.includes('tasks.write') || (Boolean(state.createClaimId) && !(state.createClaimId.startsWith('client:') ? canReadClients : canReadClaims)) || state.createAssigneesLoading || !state.createAssignees.length; form.append(submit);
    if (state.createError) { const error = el('p', 'staff-task-error', state.createError); error.setAttribute('role', 'alert'); form.append(error); }
    const createCurrent=taskMutations.bind(form,'create');form.addEventListener('input', () => { if(!optionsCurrent())return;const values = new FormData(form); state.createDraft = { title: String(values.get('title') || ''), assigneeMembershipId: String(values.get('assigneeMembershipId') || ''), dueAt: String(values.get('dueAt') || ''), priority: String(values.get('priority') || 'normal'), checklistRequired: values.has('checklistRequired') }; });
    form.addEventListener('submit', event => { event.preventDefault(); if (optionsCurrent()&&createCurrent()&&form.reportValidity()) void submitCreateTask(form); });
    return form;
  }

  async function loadCreateOptions(){return createOptions.options();}

  function makeIdempotencyKey() { return globalThis.crypto?.randomUUID?.() || `ocs-task-${Date.now()}-${Math.random()}`; }
  function retryTaskMutation() {
    const operation = state.mutationRetry;
    if (!operation || !isCurrentContext(operation.requestContext)) { state.mutationRetry = null; render(); return; }
    if(operation.checklist){void checklistMutations.persist(operation,{retry:true});return;}
    void taskMutations.persist(operation,{retry:true});
  }

  async function submitCreateTask(form){
    const values=new FormData(form),due=String(values.get('dueAt')||''),selection=String(values.get('claimId')||'');
    const payload={title:String(values.get('title')||'').trim(),assigneeMembershipId:String(values.get('assigneeMembershipId')||''),dueAt:due?new Date(due).toISOString():null,priority:String(values.get('priority')||'normal'),checklistRequired:values.has('checklistRequired')};
    await taskMutations.create(form,payload,selection);
  }

  function renderDetail() {
    const renderedDetail=state.detail,readAction=detailReader.action(renderedDetail),readTaskId=renderedDetail.taskId;
    const mutationBlocked = Boolean(state.mutation || state.mutationRetry || state.checklistReadBlocked || state.taskReadBlocked ||state.detailReadBusy||state.detail?.readBlocked|| state.detail?.checklist?.loading||commandRecovery.writeBlocked());
    const detailAction=readAction;
    const panel = el('section', 'staff-task-detail'); panel.setAttribute('aria-labelledby', 'staff-task-detail-title');
    const header = el('div', 'staff-task-detail-head'); const recordTitle=literal('h3','',state.detail.task?.title||inboxLabel('Detalle de tarea'));recordTitle.id='staff-task-detail-title';recordTitle.tabIndex=-1;recordTitle.setAttribute('data-inbox-detail-title','');if(state.detail.task)recordTitle.setAttribute('data-portal-translate','off');header.append(recordTitle);
    const close = el('button', 'btn', 'Cerrar'); close.type = 'button';close.disabled=mutationsBlocked(); close.addEventListener('click', () => {if(readAction()){detailReader.close(renderedDetail);container?.querySelector?.('[data-inbox-task-open="'+readTaskId+'"]')?.focus();}}); header.append(close); panel.append(header);
    if (state.detail.loading) { panel.append(el('p', 'staff-task-status', 'Cargando detalle y checklist…')); return panel; }
    if (state.detail.error) { panel.append(el('p', 'staff-task-error', state.detail.error)); const retry = el('button', 'btn', 'Reintentar'); retry.type = 'button'; retry.addEventListener('click', () => {if(readAction())void openTask(readTaskId)}); panel.append(retry); return panel; }
    const task = state.detail.task; if (!task) return panel;const taskAction=taskMutations.action(task,'status'),reopenAction=taskMutations.action(task,'reopen'); const terminal = ['done', 'cancelled'].includes(task.status);
    const meta = el('div', 'staff-task-detail-meta');
    for (const [label, value] of [['Estado', STATUS_LABELS[task.status]], ['Prioridad', PRIORITY_LABELS[task.priority]], ['Asociación de tarea', task.clientId ? 'Tarea de cliente' : !task.claimId ? 'Tarea de agencia' : state.capabilities.includes('claims.read') ? task.claimId.slice(0, 8).toUpperCase() : 'Claim restringido'], ['Responsable', taskReadAssigneeLabel(task,document.documentElement?.lang||'es')]]) { const item = el('p'); const valueNode=(label==='Responsable'?literal:el)('span','',value);if(label==='Responsable')valueNode.setAttribute('data-portal-translate','off');item.append(el('strong', '', `${label}: `),valueNode);meta.append(item); }
    panel.append(meta);
    if (state.capabilities.includes('tasks.write') && !['done', 'cancelled'].includes(task.status)) panel.append(renderEditForm(task));
    const checklist = state.detail.checklist || { items: [], archived: false };
    const checklistMode = el('button', 'btn', checklist.archived ? 'Ver pasos activos' : 'Ver pasos archivados'); checklistMode.type = 'button'; checklistMode.disabled = mutationBlocked;
    checklistMode.addEventListener('click', () => { if (detailAction()) void refreshChecklist(!checklist.archived); }); panel.append(checklistMode);
    const readiness = taskCompletionReadiness(task, checklist);
    const actions = el('div', 'staff-task-inbox-actions');
    if (state.capabilities.includes('tasks.write')) {
      for (const nextStatus of (TRANSITIONS[task.status] || [])) {
        if (nextStatus === 'done' && !readiness.ready) continue;
        const button = el('button', `btn${nextStatus === 'done' ? ' primary' : ''}`, nextStatus === 'done' ? 'Completar tarea' : nextStatus === 'cancelled' ? 'Cancelar tarea' : `Mover a ${STATUS_LABELS[nextStatus]}`);
        button.type = 'button'; button.disabled = mutationBlocked; button.addEventListener('click', () => void updateTask(task, { status: nextStatus },taskAction)); actions.append(button);
      }
    }
    if (task.status === 'done' && state.capabilities.includes('tasks.write') && state.capabilities.includes('tasks.reopen')) {
      if (state.detail.reopenDraft) panel.append(renderReopenForm(task));
      else { const reopen = el('button', 'btn', 'Reabrir tarea'); reopen.type = 'button'; reopen.disabled = mutationBlocked; reopen.addEventListener('click', () => { if (!mutationBlocked && reopenAction() && state.detail?.taskId === task.id) { state.detail.reopenDraft = { reason: '', confirmed: false }; render(); } }); actions.append(reopen); }
    }
    panel.append(actions);
    if (task.checklistRequired && !readiness.ready) { const hint = el('p', 'staff-task-readiness', taskCompletionReadinessMessage(readiness.reason)); panel.append(hint); }
    if (state.detail.checklistError) {panel.append(el('p', 'staff-task-error', state.detail.checklistError));if(state.detail.checklistRestart){const expected=state.detail,reload=el('button','btn','Releer tarea');reload.type='button';reload.addEventListener('click',()=>{if(readAction()&&state.detail===expected)void openTask(task.id)});panel.append(reload)}}
    if (!checklist.loading && checklist.items.length) {
      const checks = el('section', 'staff-task-checklist'); checks.append(el('h4', '', 'Checklist'));
      for (const item of checklist.items) {
        const itemAction=checklistMutations.action(item);const row = el('div', 'staff-task-check-item'); const label = el('label'); const checkbox = el('input'); checkbox.type = 'checkbox'; checkbox.checked = item.isCompleted; checkbox.disabled = terminal || checklist.archived || !state.capabilities.includes('tasks.write') || mutationBlocked;
        checkbox.setAttribute('aria-label', `${item.isCompleted ? 'Desmarcar' : 'Completar'}: ${item.title}`); checkbox.addEventListener('change', () => void updateChecklist(item, { isCompleted: checkbox.checked },itemAction));
        label.append(checkbox, document.createTextNode(`${item.title}${item.isRequired ? ' · '+inboxLabel('Requerido') : ''}`)); row.append(label);
        if (state.capabilities.includes('tasks.write')) {
          const archive = el('button', 'btn', item.status === 'archived' ? 'Restaurar paso' : 'Archivar paso'); archive.type = 'button'; archive.disabled = terminal || mutationBlocked;
          archive.addEventListener('click', () => void updateChecklist(item, { status: item.status === 'archived' ? 'active' : 'archived' },itemAction)); row.append(archive);
        }
        checks.append(row);
      }
      panel.append(checks);
    }
    if(checklist.loading)panel.append(el('p','staff-task-status','Cargando checklist autorizado…'));
    if(checklist.nextCursor){const more=el('button','btn','Cargar más pasos');more.type='button';more.disabled=mutationBlocked||checklist.loading;more.addEventListener('click',()=>{if(detailAction()&&state.detail?.checklist===checklist)void refreshChecklist(checklist.archived,checklist.nextCursor)});panel.append(more)}
    if (!terminal && !checklist.archived && state.capabilities.includes('tasks.write')) panel.append(renderChecklistForm());
    appendTaskActivity(panel,state.detail);
    return panel;
  }

  function renderReopenForm(task) {
    const blocked = Boolean(state.boardPreparing || state.mutation || state.mutationRetry || state.checklistReadBlocked || state.taskReadBlocked||state.detailReadBusy||state.detail?.readBlocked||commandRecovery.writeBlocked()); const draft = state.detail.reopenDraft;
    const form = el('form', 'staff-task-reopen'); form.setAttribute('aria-label', inboxLabel('Reabrir tarea completada')); form.append(el('h4', '', 'Reabrir tarea'));
    const label = el('label', '', 'Motivo de reapertura'); const reason = el('textarea'); reason.name = 'reason'; reason.required = true; reason.maxLength = 500; reason.value = draft.reason; reason.disabled = blocked; label.append(reason); form.append(label);
    form.append(el('p', 'staff-task-note', 'El historial registra la reapertura; el motivo no se conserva.'));
    const confirmationLabel = el('label', 'staff-task-checklist-option'); const confirmation = el('input'); confirmation.type = 'checkbox'; confirmation.name = 'confirmReopen'; confirmation.required = true; confirmation.checked = draft.confirmed; confirmation.disabled = blocked; confirmationLabel.append(confirmation, document.createTextNode(inboxLabel('Confirmo que la tarea debe volver a estar abierta.'))); form.append(confirmationLabel);
    const reopenCurrent=taskMutations.bind(form,'reopen',task);form.addEventListener('input', () => {if(!reopenCurrent())return; reason.setCustomValidity(''); draft.reason = reason.value; draft.confirmed = confirmation.checked; });
    const submit = el('button', 'btn primary', state.mutation ? 'Guardando…' : 'Confirmar reapertura'); submit.type = 'submit'; submit.disabled = blocked; form.append(submit);
    const cancel = el('button', 'btn', 'Cancelar reapertura'); cancel.type = 'button'; cancel.disabled = blocked; cancel.addEventListener('click', () => { if (!blocked && reopenCurrent() && state.detail?.taskId === task.id) taskMutations.cancelReopen(form); }); form.append(cancel);
    form.addEventListener('submit', event => { event.preventDefault(); if (!reopenCurrent()||blocked || !form.reportValidity()) return; if (!reason.value.trim()) { reason.setCustomValidity('Escribe un motivo de reapertura.'); reason.reportValidity(); return; } if (confirmation.checked) void reopenTask(form,task,reason.value,confirmation.checked); });
    return form;
  }

  async function reopenTask(form,task,reason,confirmed){return taskMutations.reopen(form,task,reason,confirmed);}

  function renderEditForm(task) {
    const mutationBlocked = Boolean(state.boardPreparing || state.mutation || state.mutationRetry || state.checklistReadBlocked || state.taskReadBlocked||state.detailReadBusy||state.detail?.readBlocked||commandRecovery.writeBlocked());
    const form = el('form', 'staff-task-edit'); form.append(el('h4', '', 'Editar tarea'));
    const titleLabel = el('label', '', 'Título'); const title = el('input'); title.name = 'title'; title.maxLength = 200; title.required = true; title.value = task.title; title.disabled = mutationBlocked; titleLabel.append(title); form.append(titleLabel);
    const priority = addSelect(form, 'priority', 'Prioridad', [['low', 'Baja'], ['normal', 'Normal'], ['high', 'Alta'], ['urgent', 'Urgente']], task.priority);
    priority.disabled = mutationBlocked;
    const detail = state.detail,assigneeAction=detailReader.action(detail),assigneeCursor=detail?.assigneesCursor,assigneeRetry=detail?.assigneeRetryCursor;
    if (detail?.assigneeError) { const error = el('p', 'staff-task-error', `No se pueden cambiar responsables: ${detail.assigneeError}`); error.setAttribute('role', 'alert'); form.append(error);const retry=el('button','btn','Reintentar responsables');retry.type='button';retry.disabled=state.detailReadBusy;retry.addEventListener('click',()=>{if(assigneeAction())void loadDetailAssignees(task,{cursor:assigneeRetry??null})});form.append(retry); }
    else if (detail?.assigneesLoading) form.append(el('p', 'staff-task-status', 'Cargando responsables elegibles…'));
    else {
      const assigneeOptions = [['', 'Sin cambios']];
      for (const person of detail?.assignees || []) assigneeOptions.push([person.membershipId, taskAssigneeChoiceLabel(person,detail.assignees,document.documentElement?.lang||'es')]);
      const assignee = addSelect(form, 'assigneeMembershipId', 'Cambiar responsable', assigneeOptions, detail?.assigneeSelection || '');for(const option of assignee.children)if(option.value)option.setAttribute('data-portal-translate','off');assignee.disabled = mutationBlocked || !detail?.assignees?.length; assignee.addEventListener('change', () => { if (editCurrent()&&detail) detail.assigneeSelection = assignee.value; });
      if (detail?.assigneesCursor) { const more = el('button', 'btn', detail.assigneesLoading ? 'Cargando…' : 'Cargar más responsables'); more.type = 'button'; more.disabled = mutationBlocked || detail.assigneesLoading; more.addEventListener('click', () => {if(assigneeAction())void loadDetailAssignees(task,{cursor:assigneeCursor})}); form.append(more); }
    }
    const dueLabel = el('label', '', 'Fecha límite'); const due = el('input'); due.type = 'datetime-local'; due.name = 'dueAt'; due.value = toDateTimeLocalValue(task.dueAt); due.disabled = mutationBlocked; dueLabel.append(due); form.append(dueLabel);
    const save = el('button', 'btn primary', state.mutation ? 'Guardando…' : 'Guardar cambios'); save.type = 'submit'; save.disabled = mutationBlocked; form.append(save);
    const editCurrent=taskMutations.bind(form,'edit',task),draft=taskMutations.visibleEditDraft(task);if(draft){title.value=draft.title;priority.value=draft.priority;due.value=draft.dueAt;const assignee=form.querySelector?.('[name="assigneeMembershipId"]');if(assignee&&(!draft.assigneeMembershipId||detail.assignees?.some(member=>member.membershipId===draft.assigneeMembershipId)))assignee.value=draft.assigneeMembershipId;}
    form.addEventListener('input',()=>{if(editCurrent()){const fields=new FormData(form);taskMutations.editDraft(form,{title:title.value,priority:priority.value,dueAt:due.value,assigneeMembershipId:String(fields.get('assigneeMembershipId')||'')})}});
    form.addEventListener('submit', (event) => { event.preventDefault(); if (!editCurrent()||!form.reportValidity() || mutationBlocked) return; const data = new FormData(form); const dueAt = String(data.get('dueAt') || ''); const fields = { title: String(data.get('title')).trim(), priority: priority.value, dueAt: dueAt ? new Date(dueAt).toISOString() : null }; const assigneeMembershipId = String(data.get('assigneeMembershipId') || ''); if (assigneeMembershipId) fields.assigneeMembershipId = assigneeMembershipId; void updateTask(task,fields,null,form); });
    return form;
  }

  async function loadDetailAssignees(task,{cursor=null}={}){return detailReader.assignees(task,{cursor});}

  function renderChecklistForm() {
    const mutationBlocked = Boolean(state.boardPreparing || state.mutation || state.mutationRetry || state.checklistReadBlocked || state.taskReadBlocked||state.detailReadBusy||state.detail?.readBlocked||commandRecovery.writeBlocked());
    const form = el('form', 'staff-task-add-checklist'); form.append(el('h4', '', 'Agregar paso'));
    const label = el('label', '', 'Descripción'); const title = el('input'); title.name = 'title'; title.required = true; title.maxLength = 200; title.disabled = mutationBlocked; label.append(title); form.append(label);
    const requiredLabel = el('label'); const required = el('input'); required.type = 'checkbox'; required.name = 'isRequired'; required.disabled = mutationBlocked; requiredLabel.append(required, document.createTextNode('Paso requerido')); form.append(requiredLabel);
    const add = el('button', 'btn primary', state.mutation ? 'Agregando…' : 'Agregar paso'); add.type = 'submit'; add.disabled = mutationBlocked; form.append(add);
    const current=checklistMutations.bind(form),draft=checklistMutations.visibleDraft();if(draft){title.value=draft.title;required.checked=draft.isRequired}form.addEventListener('input',()=>{if(current())checklistMutations.draft(form,title.value,required.checked)});form.addEventListener('change',()=>{if(current())checklistMutations.draft(form,title.value,required.checked)});
    form.addEventListener('submit', (event) => { event.preventDefault(); if (!current()||!form.reportValidity() || mutationBlocked) return; void createChecklistItem(form,title.value.trim(), required.checked); });
    return form;
  }

  async function load(options={}){return collectionReader.load(options);}

  async function openTask(taskId){return detailReader.open(taskId);}

  async function updateTask(task,fields,current,form=null){return taskMutations.update(task,fields,current,form);}

  async function refreshChecklist(archived=false,cursor=null){return detailReader.checklist(archived,cursor);}

  async function updateChecklist(item,fields,current){return checklistMutations.update(item,fields,current);}

  async function createChecklistItem(form,title,isRequired){return checklistMutations.create(form,title,isRequired);}

  async function mount(target) {
    if (!target?.append) throw new TypeError('A mount element is required.');
    if(!activityLanguageObserver&&typeof globalThis.MutationObserver==='function'&&document.documentElement){activityLanguageObserver=new MutationObserver(()=>{if(mounted&&container&&taskActivity)renderTaskActivityChange()});activityLanguageObserver.observe(document.documentElement,{attributes:true,attributeFilter:['lang']});}
    collectionReader.reconcile();const nextContext = currentContext();
    if (state.contextKey !== null && state.contextKey !== nextContext) discardForContextChange();
    if (mounted && target === container && state.contextKey === nextContext) { render(); return; }
    if (container && container !== target) container.replaceChildren();
    mounted = true; container = target; state.contextKey = nextContext; state.generation++; const mountGeneration = state.generation,mountIdentity=collectionReader.identity();state.collectionIdentity=mountIdentity;if(!mountIdentity()){discardForContextChange();render();return;} state.loading = true; render();
    initialTaskFocus?.cancel();initialTaskFocus=null;
    const focusFrame=initialTaskId&&!initialTaskFocusAbandoned?{}:null;
    if(focusFrame){initialTaskFocus={frame:focusFrame,cancel(){},finish(){return false}};queueMicrotask(()=>{if(initialTaskFocus?.frame!==focusFrame||!mountIdentity()||container!==target)return;const watch=captureInboxInitialTaskFocus(target,()=>mounted&&container===target&&nextContext===currentContext()&&mountIdentity(),{onAbandon:()=>{initialTaskFocusAbandoned=true}});initialTaskFocus={...watch,frame:focusFrame}})}
    try { const capabilities = await client.capabilities(); if (mountGeneration !== state.generation) return; if (!mountIdentity() || nextContext !== currentContext() || nextContext !== state.contextKey) { discardForContextChange(); render(); return; } state.capabilities = capabilities; state.loading = false; if (!state.capabilities.includes('tasks.read')) { render(); return; } await load(); if(initialTaskId&&mountIdentity()&&nextContext===currentContext()&&container===target&&mounted&&state.page&&!state.error&&state.capabilities.includes('tasks.read')){const taskId=initialTaskId;initialTaskId=null;await openTask(taskId)} if (state.createOpen && state.capabilities.includes('tasks.write')&&!commandRecovery.writeBlocked()) await loadCreateOptions(); }
    catch (error) { if (mountGeneration !== state.generation) return; if (!mountIdentity() || nextContext !== currentContext() || nextContext !== state.contextKey) { discardForContextChange(); render(); return; } state.loading = false; state.error = error.message; state.capabilities = []; render(); if (error.status === 401) onAuthError(error); }
    finally{if(focusFrame&&initialTaskFocus?.frame===focusFrame){const watch=initialTaskFocus;initialTaskFocus=null;watch.finish()}}
  }

  return Object.freeze({
    mount,
    navigation(){return {layout:state.layout,query:state.query,status:state.status,sort:state.sort};},
    refresh() { return load(); },
    dispose() { retireTaskActivity();activityLanguageObserver?.disconnect();activityLanguageObserver=null;boardMoves.reset();boardFocusPending=false;commandRecovery.reset();commandFocus?.cancel();commandFocus=null;initialTaskId=null;initialTaskFocus?.cancel();initialTaskFocus=null;checklistMutations.reset();taskMutations.reset();detailReader.reset();collectionReader.reset();createOptions.reset();state.generation++; state.detailGeneration++; state.createGeneration++; state.capabilities = []; state.page = null; state.detail = null; state.mutationRetry = null; state.mutation = false; state.createClients = []; state.createClaims = []; state.createAssignees = []; container?.replaceChildren(); container = null; mounted = false; },
  });
}
