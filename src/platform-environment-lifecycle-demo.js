import {
  canTransitionTenantDeployment,
  isTenantDeploymentStatus,
  tenantDeploymentNextStatuses,
} from '../packages/ocs-domain/src/tenant-deployment-lifecycle.js';

export const PLATFORM_ENVIRONMENT_DEMO_STORAGE_KEY = 'ocs-demo-tenant-environment-lifecycle-v1';
const DEFAULT_RELEASE = 'ocs-demo-2026.11.05';
const MAX_DEPLOYMENTS = 100;
const MAX_EVENTS = 500;

const uuidLikeId = () => globalThis.crypto?.randomUUID?.() ?? `local-${Date.now()}-${Math.random().toString(16).slice(2)}`;
const text = (value, maximum = 120) => typeof value === 'string' ? value.trim().slice(0, maximum) : '';

export function createInitialDemoEnvironmentState() {
  return {
    schemaVersion: 1,
    deployments: [
      {
        deploymentId: 'demo-deployment-coastal-active', agencyId: 'demo-agency-coastal', agencyName: 'Coastal Adjusting · ficticia',
        generation: 5, status: 'active', releaseId: 'ocs-demo-2026.11.05', hostingMode: 'ocs_managed_dedicated',
        previousDeploymentId: 'demo-deployment-coastal-draining',
        syntheticOnly: true, createdAt: '2026-11-05T12:00:00.000Z',
      },
      {
        deploymentId: 'demo-deployment-coastal-draining', agencyId: 'demo-agency-coastal', agencyName: 'Coastal Adjusting · ficticia',
        generation: 4, status: 'draining', releaseId: 'ocs-demo-2026.10.30', hostingMode: 'ocs_managed_dedicated',
        previousDeploymentId: null,
        syntheticOnly: true, createdAt: '2026-10-30T12:00:00.000Z',
      },
      {
        deploymentId: 'demo-deployment-palmetto-provisioning', agencyId: 'demo-agency-palmetto', agencyName: 'Palmetto Claims · ficticia',
        generation: 2, status: 'provisioning', releaseId: 'ocs-demo-2026.11.05', hostingMode: 'agency_managed_dedicated',
        previousDeploymentId: null,
        syntheticOnly: true, createdAt: '2026-11-04T12:00:00.000Z',
      },
    ],
    events: [
      { id: 'demo-event-palmetto-provisioning', deploymentId: 'demo-deployment-palmetto-provisioning', agencyId: 'demo-agency-palmetto', type: 'provisioning', fromStatus: 'draft', toStatus: 'provisioning', generation: 2, occurredAt: '2026-11-05T12:10:00.000Z', syntheticOnly: true },
      { id: 'demo-event-coastal-draining', deploymentId: 'demo-deployment-coastal-draining', agencyId: 'demo-agency-coastal', type: 'draining', fromStatus: 'active', toStatus: 'draining', generation: 4, occurredAt: '2026-11-05T12:05:00.000Z', syntheticOnly: true },
      { id: 'demo-event-coastal-active', deploymentId: 'demo-deployment-coastal-active', agencyId: 'demo-agency-coastal', type: 'activated', fromStatus: 'provisioned', toStatus: 'active', generation: 3, occurredAt: '2026-11-05T12:00:00.000Z', syntheticOnly: true },
    ],
  };
}

function normalizeDemoEnvironmentState(state) {
  return {
    ...state,
    deployments: state.deployments.map((deployment) => {
      if (deployment.previousDeploymentId !== undefined) return deployment;
      const prior = deployment.status === 'active'
        ? state.deployments.filter((item) => item.agencyId === deployment.agencyId && item.status === 'draining' && item.generation < deployment.generation).sort((a, b) => b.generation - a.generation)[0]
        : null;
      return { ...deployment, previousDeploymentId: prior?.deploymentId ?? null };
    }),
  };
}

function validDeployment(item) {
  return item && typeof item === 'object' && typeof item.deploymentId === 'string' && item.deploymentId.length <= 100
    && typeof item.agencyId === 'string' && item.agencyId.length <= 100 && typeof item.agencyName === 'string' && item.agencyName.length <= 120
    && Number.isSafeInteger(item.generation) && item.generation >= 1 && isTenantDeploymentStatus(item.status)
    && typeof item.releaseId === 'string' && item.releaseId.length <= 64
    && ['ocs_managed_dedicated', 'agency_managed_dedicated'].includes(item.hostingMode)
    && (item.previousDeploymentId === undefined || item.previousDeploymentId === null
      || (typeof item.previousDeploymentId === 'string' && item.previousDeploymentId.length <= 100))
    && item.syntheticOnly === true && Number.isFinite(Date.parse(item.createdAt));
}

function validEvent(event, deployments) {
  if (!event || typeof event !== 'object' || typeof event.id !== 'string' || event.id.length < 1 || event.id.length > 100
    || typeof event.deploymentId !== 'string' || typeof event.agencyId !== 'string'
    || typeof event.type !== 'string' || event.type.length < 1 || event.type.length > 40
    || (event.fromStatus !== null && !isTenantDeploymentStatus(event.fromStatus))
    || !isTenantDeploymentStatus(event.toStatus) || !Number.isSafeInteger(event.generation) || event.generation < 1
    || !Number.isFinite(Date.parse(event.occurredAt)) || event.syntheticOnly !== true) return false;
  const deployment = deployments.find(item => item.deploymentId === event.deploymentId);
  if (!deployment || deployment.agencyId !== event.agencyId || event.generation > deployment.generation) return false;
  if (event.fromStatus === null) return event.type === 'onboarding_draft_created' && event.toStatus === 'draft';
  return event.fromStatus === event.toStatus
    ? event.fromStatus === 'draft' && event.type === 'draft_updated'
    : canTransitionTenantDeployment(event.fromStatus, event.toStatus);
}

function validState(value) {
  return value && value.schemaVersion === 1 && Array.isArray(value.deployments) && value.deployments.length <= MAX_DEPLOYMENTS
    && value.deployments.every(validDeployment)
    && new Set(value.deployments.map(item => item.deploymentId)).size === value.deployments.length
    && new Set(value.deployments.filter(item => item.status === 'active').map(item => item.agencyId)).size === value.deployments.filter(item => item.status === 'active').length
    && value.deployments.every(item => item.previousDeploymentId == null || value.deployments.some(target => target.deploymentId === item.previousDeploymentId && target.deploymentId !== item.deploymentId && target.agencyId === item.agencyId))
    && Array.isArray(value.events) && value.events.length <= MAX_EVENTS
    && new Set(value.events.map(event => event?.id)).size === value.events.length
    && value.events.every(event => validEvent(event, value.deployments));
}

export function readDemoEnvironmentState(storage = globalThis.localStorage) {
  try {
    const parsed = JSON.parse(storage?.getItem(PLATFORM_ENVIRONMENT_DEMO_STORAGE_KEY) || 'null');
    if (validState(parsed)) return { state: normalizeDemoEnvironmentState(parsed), recovered: false };
    return { state: createInitialDemoEnvironmentState(), recovered: parsed !== null };
  } catch {
    return { state: createInitialDemoEnvironmentState(), recovered: true };
  }
}

export function writeDemoEnvironmentState(state, storage = globalThis.localStorage) {
  if (!validState(state)) return false;
  try {
    storage.setItem(PLATFORM_ENVIRONMENT_DEMO_STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

function appendEvent(state, deployment, { type, fromStatus, toStatus, occurredAt, id }) {
  return {
    id: id ?? uuidLikeId(), deploymentId: deployment.deploymentId, agencyId: deployment.agencyId,
    type, fromStatus, toStatus, generation: deployment.generation, occurredAt, syntheticOnly: true,
  };
}

export function createDemoDeployment(state, { agencyName, hostingMode, releaseId = DEFAULT_RELEASE, deploymentId = uuidLikeId(), agencyId = uuidLikeId(), allowExistingAgency = false, occurredAt = new Date().toISOString() } = {}) {
  const name = text(agencyName, 120);
  const release = text(releaseId, 64);
  if (!validState(state) || state.deployments.length >= MAX_DEPLOYMENTS || name.length < 3
    || !['ocs_managed_dedicated', 'agency_managed_dedicated'].includes(hostingMode)
    || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(release) || !Number.isFinite(Date.parse(occurredAt))
    || state.deployments.some(item => item.deploymentId === deploymentId)
    || (!allowExistingAgency && state.deployments.some(item => item.agencyId === agencyId))) return null;
  const deployment = {
    deploymentId, agencyId, agencyName: name, generation: 1, status: 'draft', releaseId: release,
    hostingMode, previousDeploymentId: null, syntheticOnly: true, createdAt: new Date(occurredAt).toISOString(),
  };
  return { ...state, deployments: [...state.deployments, deployment], events: [appendEvent(state, deployment, { type: 'onboarding_draft_created', fromStatus: null, toStatus: 'draft', occurredAt: deployment.createdAt })] .concat(state.events).slice(0, MAX_EVENTS) };
}

export function updateDemoDeploymentDraft(state, deploymentId, { agencyName, releaseId, hostingMode, expectedGeneration, occurredAt = new Date().toISOString() } = {}) {
  if (!validState(state) || !Number.isSafeInteger(expectedGeneration) || !Number.isFinite(Date.parse(occurredAt))) return null;
  const current = state.deployments.find(item => item.deploymentId === deploymentId);
  const name = text(agencyName, 120); const release = text(releaseId, 64);
  if (!current || current.status !== 'draft' || current.generation !== expectedGeneration || name.length < 3
    || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(release)
    || !['ocs_managed_dedicated', 'agency_managed_dedicated'].includes(hostingMode)) return null;
  const next = { ...current, agencyName: name, releaseId: release, hostingMode, generation: current.generation + 1 };
  return {
    ...state,
    deployments: state.deployments.map(item => item.deploymentId === deploymentId ? next : item),
    events: [appendEvent(state, next, { type: 'draft_updated', fromStatus: 'draft', toStatus: 'draft', occurredAt: new Date(occurredAt).toISOString() }), ...state.events].slice(0, MAX_EVENTS),
  };
}

export function transitionDemoDeployment(state, deploymentId, nextStatus, { expectedGeneration, occurredAt = new Date().toISOString() } = {}) {
  if (!validState(state) || !Number.isSafeInteger(expectedGeneration) || !Number.isFinite(Date.parse(occurredAt))) return null;
  const current = state.deployments.find(item => item.deploymentId === deploymentId);
  if (!current || current.generation !== expectedGeneration || !canTransitionTenantDeployment(current.status, nextStatus)) return null;
  if (nextStatus === 'active' && state.deployments.some(item => item.agencyId === current.agencyId && item.status === 'active')) return null;
  const next = { ...current, status: nextStatus, generation: current.generation + 1 };
  return {
    ...state,
    deployments: state.deployments.map(item => item.deploymentId === deploymentId ? next : item),
    events: [appendEvent(state, next, { type: nextStatus, fromStatus: current.status, toStatus: nextStatus, occurredAt: new Date(occurredAt).toISOString() }), ...state.events].slice(0, MAX_EVENTS),
  };
}

export function isImmediateRollbackDemoDeployment(state, candidateId, activeId) {
  if (!validState(state) || candidateId === activeId) return false;
  const candidate = state.deployments.find(item => item.deploymentId === candidateId);
  const active = state.deployments.find(item => item.deploymentId === activeId);
  return Boolean(candidate && active && candidate.status === 'draining' && active.status === 'active'
    && candidate.agencyId === active.agencyId && candidate.deploymentId === active.previousDeploymentId
    && canTransitionTenantDeployment(candidate.status, 'active') && canTransitionTenantDeployment(active.status, 'draining'));
}

export function promoteDemoDeployment(state, candidateId, activeId, { candidateGeneration, activeGeneration, occurredAt = new Date().toISOString() } = {}) {
  if (!validState(state) || candidateId === activeId || !Number.isSafeInteger(candidateGeneration)
    || !Number.isSafeInteger(activeGeneration) || !Number.isFinite(Date.parse(occurredAt))) return null;
  const candidate = state.deployments.find(item => item.deploymentId === candidateId);
  const active = state.deployments.find(item => item.deploymentId === activeId);
  if (!candidate || !active || candidate.agencyId !== active.agencyId || active.status !== 'active'
    || active.generation !== activeGeneration || candidate.generation !== candidateGeneration
    || !['provisioned', 'draining'].includes(candidate.status)
    || (candidate.status === 'draining' && !isImmediateRollbackDemoDeployment(state, candidateId, activeId))
    || !canTransitionTenantDeployment(candidate.status, 'active')
    || !canTransitionTenantDeployment(active.status, 'draining')) return null;
  const promoted = { ...candidate, status: 'active', generation: candidate.generation + 1, previousDeploymentId: active.deploymentId };
  const drained = { ...active, status: 'draining', generation: active.generation + 1 };
  const stamp = new Date(occurredAt).toISOString();
  return {
    ...state,
    deployments: state.deployments.map(item => item.deploymentId === candidateId ? promoted : item.deploymentId === activeId ? drained : item),
    events: [
      appendEvent(state, promoted, { type: 'atomic_promotion', fromStatus: candidate.status, toStatus: 'active', occurredAt: stamp }),
      appendEvent(state, drained, { type: 'atomic_promotion', fromStatus: active.status, toStatus: 'draining', occurredAt: stamp }),
      ...state.events,
    ].slice(0, MAX_EVENTS),
  };
}

function locale() { return document.documentElement.lang?.toLowerCase().startsWith('en') ? 'en' : 'es'; }
const copy = {
  es: {
    title: 'Ciclo de vida de entornos por agencia · DEMO', note: 'Simulación local. No crea cuentas, recursos cloud, claves, bases de datos ni workers; no llama al API de producción.',
    create: '＋ Simular onboarding', agency: 'Agencia ficticia', release: 'Release demo', mode: 'Operación', managed: 'Gestionado por OCS · dedicado', agencyManaged: 'Infraestructura de agencia · dedicada', save: 'Crear borrador local', cancel: 'Cancelar',
    status: 'Estado', generation: 'Generación', releaseLabel: 'Release', actions: 'Acciones locales', edit: 'Editar borrador', start: 'Iniciar provisión simulada', ready: 'Marcar lista · attestation ficticia', activate: 'Activar localmente', promote: 'Promover y drenar anterior', update: 'Crear candidata de upgrade', suspend: 'Suspender localmente', drain: 'Iniciar drenaje', resume: 'Reactivar localmente', rollback: 'Rollback local', retire: 'Finalizar retiro simulado', retry: 'Reintentar provisión', cancelDraft: 'Cancelar borrador',
    empty: 'No hay entornos en la demo.', saveFailed: 'No se pudo guardar el estado local. La pantalla conserva el último estado leído.', saved: 'Cambio simulado guardado localmente.', invalid: 'Revisa el nombre, release y modalidad.', confirm: '¿Confirmas esta transición simulada para el entorno demo?',
    eventTitle: 'Historial sintético reciente', event: 'evento', generationShort: 'gen.', noEvents: 'No hay eventos.', loading: 'Leyendo estado demo…',
    draft: 'Borrador', provisioning: 'Provisionando · simulado', provisioned: 'Listo · simulado', failed: 'Fallido · simulado', active: 'Activo · demo', draining: 'Drenando · simulado', suspended: 'Suspendido · demo', decommissioned: 'Retirado · simulado',
  },
  en: {
    title: 'Agency environment lifecycle · DEMO', note: 'Local simulation. It creates no cloud accounts/resources, keys, databases, or workers; it never calls a production API.',
    create: '＋ Simulate onboarding', agency: 'Fictional agency', release: 'Demo release', mode: 'Operation', managed: 'OCS managed · dedicated', agencyManaged: 'Agency infrastructure · dedicated', save: 'Create local draft', cancel: 'Cancel',
    status: 'Status', generation: 'Generation', releaseLabel: 'Release', actions: 'Local actions', edit: 'Edit draft', start: 'Start simulated provisioning', ready: 'Mark ready · fictional attestation', activate: 'Activate locally', promote: 'Promote and drain prior', update: 'Create upgrade candidate', suspend: 'Suspend locally', drain: 'Start draining', resume: 'Reactivate locally', rollback: 'Local rollback', retire: 'Finish simulated retirement', retry: 'Retry provisioning', cancelDraft: 'Cancel draft',
    empty: 'No environments in the demo.', saveFailed: 'Could not save local state. The screen retains the last read state.', saved: 'Simulated change saved locally.', invalid: 'Check the name, release, and operation mode.', confirm: 'Confirm this simulated transition for the demo environment?',
    eventTitle: 'Recent synthetic history', event: 'event', generationShort: 'gen.', noEvents: 'No events.', loading: 'Reading demo state…',
    draft: 'Draft', provisioning: 'Provisioning · simulated', provisioned: 'Ready · simulated', failed: 'Failed · simulated', active: 'Active · demo', draining: 'Draining · simulated', suspended: 'Suspended · demo', decommissioned: 'Retired · simulated',
  },
};

export function mountPlatformEnvironmentLifecycleDemo(root, { storage = globalThis.localStorage, confirm = globalThis.confirm?.bind(globalThis) ?? (() => true), now = () => new Date().toISOString(), makeId = uuidLikeId } = {}) {
  if (!root) throw new TypeError('A mount element is required.');
  let { state, recovered } = readDemoEnvironmentState(storage);
  let message = recovered ? 'Estado local inválido; se cargaron los ejemplos ficticios iniciales.' : '';
  let form = '';
  let editingId = '';
  let draftValues = { agencyName: '', releaseId: DEFAULT_RELEASE, hostingMode: 'ocs_managed_dedicated' };
  let disposed = false;

  const saveState = (next) => {
    if (!writeDemoEnvironmentState(next, storage)) { message = copy[locale()].saveFailed; render(); return false; }
    state = next; message = copy[locale()].saved; render(); return true;
  };
  const el = (tag, content, className) => { const node = document.createElement(tag); if (content !== undefined) node.textContent = content; if (className) node.className = className; return node; };
  const button = (label, action, deployment, className = 'btn sm') => {
    const node = el('button', label, className); node.type = 'button'; node.dataset.environmentAction = action;
    if (deployment) { node.dataset.deploymentId = deployment.deploymentId; node.dataset.expectedGeneration = String(deployment.generation); }
    return node;
  };
  function render() {
    if (disposed || !root.isConnected) return;
    const t = copy[locale()];
    root.replaceChildren();
    const section = el('section', undefined, 'card mt'); section.setAttribute('aria-labelledby', 'environmentLifecycleTitle');
    const head = el('div', undefined, 'cardhead'); const heading = el('div');
    heading.append(el('h2', t.title, 'cardtitle'), el('p', t.note, 'cardsub'));
    head.append(heading, button(t.create, 'show-create', null, 'btn sm primary')); section.append(head);
    const demoLabel = el('p', t.note, 'messagepreview'); demoLabel.setAttribute('role', 'note'); section.append(demoLabel);
    const status = el('p', message || t.loading, 'smalltxt'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); section.append(status);

    if (form === 'create' || form === 'edit' || form === 'upgrade') {
      const editor = el('form', undefined, 'formgrid'); editor.dataset.environmentForm = form;
      const name = el('input'); name.name = 'agencyName'; name.required = true; name.maxLength = 120; name.minLength = 3; name.value = draftValues.agencyName; name.autocomplete = 'organization';
      const nameLabel = el('label', t.agency); nameLabel.append(name);
      const release = el('input'); release.name = 'releaseId'; release.required = true; release.maxLength = 64; release.pattern = '[A-Za-z0-9][A-Za-z0-9._+-]{0,63}'; release.value = draftValues.releaseId;
      const releaseLabel = el('label', t.release); releaseLabel.append(release);
      const mode = el('select'); mode.name = 'hostingMode';
      for (const [value, label] of [['ocs_managed_dedicated', t.managed], ['agency_managed_dedicated', t.agencyManaged]]) { const option = el('option', label); option.value = value; option.selected = value === draftValues.hostingMode; mode.append(option); }
      const modeLabel = el('label', t.mode); modeLabel.append(mode);
      const save = el('button', form === 'edit' ? (locale() === 'en' ? 'Save draft' : 'Guardar borrador') : t.save, 'btn sm primary'); save.type = 'submit';
      const cancel = button(t.cancel, 'cancel-form');
      editor.append(nameLabel, releaseLabel, modeLabel, save, cancel); section.append(editor);
    }

    const list = el('div', undefined, 'record-list');
    for (const deployment of state.deployments) {
      const article = el('article', undefined, 'card'); article.dataset.environmentDeployment = deployment.deploymentId;
      const title = el('h3', deployment.agencyName, 'cardtitle');
      article.append(title, el('p', `${t.status}: ${t[deployment.status]} · ${t.generation}: ${deployment.generation} · ${t.releaseLabel}: ${deployment.releaseId}`, 'smalltxt'));
      article.append(el('p', `ID ${deployment.deploymentId} · ${deployment.hostingMode === 'agency_managed_dedicated' ? t.agencyManaged : t.managed} · DEMO`, 'smalltxt'));
      const actions = el('div', undefined, 'actions');
      const active = state.deployments.find(item => item.agencyId === deployment.agencyId && item.status === 'active');
      if (deployment.status === 'draft') { actions.append(button(t.edit, 'edit', deployment), button(t.start, 'start', deployment), button(t.cancelDraft, 'decommissioned', deployment)); }
      if (deployment.status === 'provisioning') { actions.append(button(t.ready, 'provisioned', deployment, 'btn sm primary'), button(locale() === 'en' ? 'Mark failed' : 'Marcar fallido', 'failed', deployment), button(t.cancelDraft, 'decommissioned', deployment)); }
      if (deployment.status === 'provisioned') { actions.append(button(active ? t.promote : t.activate, active ? 'promote' : 'active', deployment, 'btn sm primary'), button(t.cancelDraft, 'decommissioned', deployment)); }
      if (deployment.status === 'failed') actions.append(button(t.retry, 'provisioning', deployment), button(t.cancelDraft, 'decommissioned', deployment));
      if (deployment.status === 'active') actions.append(button(t.update, 'create-upgrade', deployment), button(t.suspend, 'suspended', deployment), button(t.drain, 'draining', deployment));
      if (deployment.status === 'draining') {
        if (active && isImmediateRollbackDemoDeployment(state, deployment.deploymentId, active.deploymentId)) actions.append(button(t.rollback, 'rollback', deployment, 'btn sm primary'));
        else if (!active) actions.append(button(t.resume, 'active', deployment));
        actions.append(button(t.retire, 'decommissioned', deployment));
      }
      if (deployment.status === 'suspended') actions.append(active ? button(t.drain, 'draining', deployment) : button(t.resume, 'active', deployment, 'btn sm primary'), button(t.retire, 'decommissioned', deployment));
      if (actions.childElementCount) article.append(actions);
      list.append(article);
    }
    if (!state.deployments.length) list.append(el('p', t.empty, 'smalltxt'));
    section.append(list);
    const eventPanel = el('div', undefined, 'card mt'); eventPanel.append(el('h3', t.eventTitle, 'cardtitle'));
    for (const event of [...state.events].sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt)).slice(0, 12)) eventPanel.append(el('p', `${new Date(event.occurredAt).toLocaleString(locale())} · ${event.type} · ${event.fromStatus ?? '—'} → ${event.toStatus} · ${t.generationShort} ${event.generation} · ${event.deploymentId}`, 'smalltxt'));
    if (!state.events.length) eventPanel.append(el('p', t.noEvents, 'smalltxt'));
    section.append(eventPanel); root.append(section);
  }

  root.addEventListener('click', (event) => {
    const control = event.target.closest('[data-environment-action]'); if (!control || !root.contains(control)) return;
    const action = control.dataset.environmentAction; const deploymentId = control.dataset.deploymentId;
    const deployment = state.deployments.find(item => item.deploymentId === deploymentId);
    if (action === 'show-create') { form = 'create'; draftValues = { agencyName: '', releaseId: DEFAULT_RELEASE, hostingMode: 'ocs_managed_dedicated' }; render(); return; }
    if (action === 'cancel-form') { form = ''; editingId = ''; render(); return; }
    if (action === 'edit' && deployment?.status === 'draft') { form = 'edit'; editingId = deploymentId; draftValues = { agencyName: deployment.agencyName, releaseId: deployment.releaseId, hostingMode: deployment.hostingMode }; render(); return; }
    if (action === 'create-upgrade' && deployment?.status === 'active') { form = 'upgrade'; editingId = deploymentId; draftValues = { agencyName: deployment.agencyName, releaseId: '', hostingMode: deployment.hostingMode }; render(); return; }
    if (!deployment || Number(control.dataset.expectedGeneration) !== deployment.generation) { message = locale() === 'en' ? 'This deployment changed. Refresh the demo view.' : 'El entorno cambió. Actualiza la vista demo.'; render(); return; }
    const stamp = now();
    if (['promote', 'rollback'].includes(action)) {
      const other = state.deployments.find(item => item.agencyId === deployment.agencyId && item.status === 'active');
      if (!other || !confirm(copy[locale()].confirm)) return;
      const next = promoteDemoDeployment(state, deployment.deploymentId, other.deploymentId, { candidateGeneration: deployment.generation, activeGeneration: other.generation, occurredAt: stamp });
      if (next) saveState(next); else { message = locale() === 'en' ? 'The atomic transition was not valid.' : 'La transición atómica no es válida.'; render(); }
      return;
    }
    if (!tenantDeploymentNextStatuses(deployment.status).includes(action)) return;
    if (!confirm(copy[locale()].confirm)) return;
    const next = transitionDemoDeployment(state, deployment.deploymentId, action, { expectedGeneration: deployment.generation, occurredAt: stamp });
    if (next) saveState(next); else { message = locale() === 'en' ? 'The transition was rejected; no state changed.' : 'Se rechazó la transición; el estado no cambió.'; render(); }
  });

  root.addEventListener('submit', (event) => {
    const editor = event.target.closest('[data-environment-form]'); if (!editor || !root.contains(editor)) return;
    event.preventDefault();
    if (!editor.reportValidity()) return;
    const values = Object.fromEntries(new FormData(editor).entries());
    const stamp = now();
    let next = null;
    if (form === 'edit') {
      const current = state.deployments.find(item => item.deploymentId === editingId);
      next = updateDemoDeploymentDraft(state, editingId, { ...values, expectedGeneration: current?.generation, occurredAt: stamp });
    } else if (form === 'upgrade') {
      const active = state.deployments.find(item => item.deploymentId === editingId && item.status === 'active');
      next = active && values.releaseId ? createDemoDeployment(state, { agencyName: active.agencyName, agencyId: active.agencyId, deploymentId: makeId(), allowExistingAgency: true, hostingMode: values.hostingMode, releaseId: values.releaseId, occurredAt: stamp }) : null;
    } else {
      next = createDemoDeployment(state, { ...values, deploymentId: makeId(), agencyId: makeId(), occurredAt: stamp });
    }
    form = ''; editingId = '';
    if (next) saveState(next); else { message = copy[locale()].invalid; render(); }
  });

  const observer = new MutationObserver(() => { render(); });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  render();
  return () => { disposed = true; observer.disconnect(); root.replaceChildren(); };
}
