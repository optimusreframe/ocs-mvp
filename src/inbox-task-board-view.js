import {inboxLabel} from './staff-task-inbox-labels.js';
export const inboxBoardLabels = Object.freeze({
  view:['Vista de tareas','Task view'], list:['Lista','List'], board:['Tablero Kanban','Kanban board'],
  loaded:['Tareas cargadas','Loaded tasks'],
  scope:['Las columnas muestran las tareas cargadas para los filtros actuales.','Columns show the tasks loaded for the current filters.'],
  more:['Hay más tareas disponibles. Cárgalas para ampliar el tablero.','More tasks are available. Load them to expand the board.'],
  scroll:['Desplázate horizontalmente para ver todas las etapas.','Scroll horizontally to see all stages.'],
  emptyColumn:['Sin tareas cargadas en esta etapa.','No loaded tasks in this stage.'],
  unread:['Las tareas aún no se han consultado.','Tasks have not been read yet.'],
  pendingRead:['Resuelve el intento pendiente para cargar las tareas actuales.','Resolve the pending intent to load current tasks.'],
  preparing:['Leyendo la tarea y su checklist antes de revisar el cambio de etapa…','Reading the task and checklist before reviewing the stage change…'],
  changed:['La tarea cambió. Actualiza las tareas antes de moverla.','The task changed. Refresh tasks before moving it.'],
  read:['Relee la tarea antes de revisar el cambio de etapa.','Reread the task before reviewing the stage change.'],
  checklist:['Revisa y completa la checklist requerida antes de completar la tarea.','Review and complete the required checklist before completing the task.'],
  destination:['Etapa de destino','Destination stage'], choose:['Elige una etapa','Choose a stage'],
  reviewMove:['Revisar movimiento','Review move'], refresh:['Actualizar tareas','Refresh tasks'],
  open:['Abiertas','Open tasks only'], in_progress:['En curso','In progress'], blocked:['Bloqueadas','Blocked tasks'],
  done:['Completadas','Completed tasks'], cancelled:['Canceladas','Cancelled tasks'],
});
const stages = ['open','in_progress','blocked','done','cancelled'];
let sequence = 0;
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = inboxLabel(String(text));
  return node;
};
export const inboxBoardText = key => inboxBoardLabels[key]?.[globalThis.document?.documentElement?.lang === 'en' ? 1 : 0] ?? key;

export function appendInboxLayoutSwitch(root, {layout, disabled, current, onChange, onRefresh, refreshDisabled}) {
  const toolbar = el('div', 'staff-task-view-toolbar'), group = el('div', 'staff-task-view-switch');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', inboxBoardText('view'));
  for (const mode of ['list','board']) {
    const button = el('button', 'btn' + (layout === mode ? ' primary' : ''), inboxBoardText(mode));
    button.type = 'button'; button.disabled = disabled;
    button.setAttribute('data-inbox-layout', mode);
    button.setAttribute('aria-pressed', String(layout === mode));
    button.addEventListener('click', () => { if (!disabled && current()) onChange(mode, button); });
    group.append(button);
  }
  toolbar.append(group);
  if (layout === 'board') {
    const refresh = el('button', 'btn', inboxBoardText('refresh'));
    refresh.type = 'button'; refresh.disabled = refreshDisabled;
    refresh.addEventListener('click', () => { if (!refreshDisabled && current()) void onRefresh(); });
    toolbar.append(refresh);
  }
  root.append(toolbar);
}

export function appendInboxTaskCollection(root, {state, pending, renderTask, transitions, allowed, onMove, current}) {
  const region = el('section', state.layout === 'board' ? 'staff-task-board-region' : 'staff-task-list');
  region.setAttribute('aria-live', 'polite'); region.setAttribute('aria-busy', String(state.loading));
  if (state.boardPreparing || state.boardError) {
    const notice = el('p', 'staff-task-status', inboxBoardText(state.boardPreparing ? 'preparing' : state.boardError));
    notice.setAttribute('role', 'status'); notice.tabIndex = -1;
    notice.setAttribute('data-inbox-board-focus-target', '');
    region.append(notice);
  }
  const boardId = 'inbox-task-board-' + (++sequence);
  if (state.layout === 'board') {
    const title = el('h2', 'staff-task-board-heading', inboxBoardText('board'));
    title.id = boardId; title.tabIndex = -1; title.setAttribute('data-inbox-board-heading', '');
    region.append(title);
  }
  if (!state.page) {
    const text = state.loading ? 'Cargando tareas autorizadas…' : state.error ? state.error :
      inboxBoardText('unread');
    const notice = el('p', state.error ? 'staff-task-error' : 'staff-task-status', text);
    notice.setAttribute('role', state.error ? 'alert' : 'status'); region.append(notice);
    if(!state.loading&&!state.error&&pending)region.append(el('p','staff-task-status',inboxBoardText('pendingRead')));
    root.append(region); return;
  }
  if (!state.page.items.length) region.append(el('p', 'staff-task-status',
    state.query || state.status ? 'No hay tareas para estos filtros.' : 'No hay tareas visibles para este rol.'));
  if (state.layout !== 'board') {
    for (const task of state.page.items) region.append(renderTask(task));
    root.append(region); return;
  }
  const loaded = el('p', 'staff-task-note');
  loaded.append(el('span', '', inboxBoardText('loaded')), document.createTextNode(': ' + state.page.items.length));
  region.append(loaded, el('p', 'staff-task-note', inboxBoardText('scope')));
  if (state.page.nextCursor) region.append(el('p', 'staff-task-note', inboxBoardText('more')));
  const hint = el('p', 'staff-task-note', inboxBoardText('scroll')); hint.id = boardId + '-hint';
  const board = el('div', 'staff-task-board'); board.tabIndex = 0;
  board.setAttribute('role','region'); board.setAttribute('aria-labelledby',boardId);
  board.setAttribute('aria-describedby',hint.id); board.setAttribute('data-inbox-board','');
  region.append(hint, board);
  for (const stage of stages) {
    const column = el('section', 'staff-task-board-column'); column.setAttribute('data-inbox-stage',stage);
    const title = el('h3', 'staff-task-board-column-heading'); title.id = boardId + '-' + stage;
    const tasks = state.page.items.filter(task => task.status === stage);
    const count = el('span', '', ' · ' + tasks.length); count.setAttribute('data-portal-translate','off');
    title.append(el('span','',inboxBoardText(stage)),count);
    column.setAttribute('aria-labelledby',title.id); column.append(title);
    if (!tasks.length) column.append(el('p','staff-task-note',inboxBoardText('emptyColumn')));
    for (const task of tasks) {
      const card = renderTask(task, {board:true, current});
      card.setAttribute('data-inbox-task-id', task.id);
      const titleNode = card.querySelector?.('[data-inbox-task-title]');
      const description = boardId + '-task-' + task.id;
      if (titleNode) titleNode.id = description;
      if (state.capabilities.includes('tasks.write') && transitions[task.status]?.length) {
        const controls = el('div','staff-task-board-move'), label = el('label','',inboxBoardText('destination'));
        const select = el('select'); select.name = 'boardStage';
        select.setAttribute('aria-describedby',description); select.setAttribute('data-inbox-move-select','');
        const placeholder = el('option','',inboxBoardText('choose'));
        placeholder.value = ''; placeholder.disabled = true; placeholder.selected = true; select.append(placeholder);
        for (const status of transitions[task.status]) {
          const option = el('option','',inboxBoardText(status)); option.value = status; select.append(option);
        }
        select.disabled = !transitions[task.status].some(status => allowed(task,status));
        const move = el('button','btn',inboxBoardText('reviewMove'));
        move.type = 'button'; move.disabled = true; move.setAttribute('aria-describedby',description);
        move.setAttribute('data-inbox-review-move','');
        const active = () => current() && card.isConnected !== false && allowed(task,select.value);
        select.addEventListener('change', () => { move.disabled = !active(); });
        move.addEventListener('click', () => { if (active()) void onMove(task,select.value,active); });
        label.append(select); controls.append(label,move); card.append(controls);
      }
      column.append(card);
    }
    board.append(column);
  }
  root.append(region);
}
