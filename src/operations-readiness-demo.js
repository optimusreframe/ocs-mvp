const checks = [
  ['application.configuration', 'blocked', 'configuration_missing_or_invalid'],
  ['application.tenant_deployment_manifest', 'blocked', 'control_plane_manifest_not_registered'],
  ['application.worker_runtime_leases', 'blocked', 'worker_runtime_lease_inventory_unavailable'],
  ['application.resource_readiness_attestation', 'blocked', 'resource_readiness_authority_not_registered'],
  ['application.resource_attestation_policy', 'blocked', 'resource_attestation_freshness_policy_not_approved'],
  ['application.resource_attestation_key_lifecycle', 'blocked', 'per_agency_attestation_key_registry_not_registered'],
  ['application.resource_attestation_recovery_authority', 'blocked', 'independent_agency_recovery_authority_not_registered'],
  ['tenant_backup_restore.provider_coverage', 'blocked', 'active_agency_inventory_unavailable'],
  ['application.static_composition', 'blocked', 'production_configuration_unavailable'],
  ['worker.document-scanner', 'blocked', 'worker_configuration_missing_or_invalid'],
  ['worker.policy-extraction', 'blocked', 'worker_configuration_missing_or_invalid'],
  ['worker.claim-export', 'blocked', 'worker_configuration_missing_or_invalid'],
  ['worker.portal-delivery', 'blocked', 'worker_configuration_missing_or_invalid'],
  ['worker.automation-schedule', 'blocked', 'worker_configuration_missing_or_invalid'],
  ['worker.provider-sync', 'blocked', 'worker_configuration_missing_or_invalid'],
  ['maintenance.idempotency-retention', 'blocked', 'worker_configuration_missing_or_invalid'],
  ['maintenance.rate-limit-retention', 'blocked', 'worker_configuration_missing_or_invalid'],
  ['maintenance.policy-job-retention', 'blocked', 'worker_configuration_missing_or_invalid'],
  ['maintenance.oidc-login-transaction-retention', 'blocked', 'worker_configuration_missing_or_invalid'],
  ['maintenance.claim-export-retention', 'blocked', 'worker_configuration_missing_or_invalid'],
  ['maintenance.contact-challenge-expiry', 'blocked', 'worker_configuration_missing_or_invalid'],
  ['maintenance.backup-restore-session-reconciliation', 'blocked', 'worker_configuration_missing_or_invalid'],
  ['worker.backup', 'blocked', 'worker_configuration_missing_or_invalid'],
  ['lease.agency-api', 'blocked', 'runtime_lease_policy_missing_or_invalid'],
  ['lease.document-scanner', 'blocked', 'runtime_lease_policy_missing_or_invalid'],
  ['lease.policy-extraction', 'blocked', 'runtime_lease_policy_missing_or_invalid'],
  ['lease.claim-export', 'blocked', 'runtime_lease_policy_missing_or_invalid'],
  ['lease.portal-delivery', 'blocked', 'runtime_lease_policy_missing_or_invalid'],
  ['lease.automation-schedule', 'blocked', 'runtime_lease_policy_missing_or_invalid'],
  ['lease.provider-sync', 'blocked', 'runtime_lease_policy_missing_or_invalid'],
  ['lease.backup', 'blocked', 'runtime_lease_policy_missing_or_invalid'],
  ['lease.idempotency-retention', 'blocked', 'runtime_lease_policy_missing_or_invalid'],
  ['lease.rate-limit-retention', 'blocked', 'runtime_lease_policy_missing_or_invalid'],
  ['lease.policy-job-retention', 'blocked', 'runtime_lease_policy_missing_or_invalid'],
  ['lease.oidc-login-transaction-retention', 'blocked', 'runtime_lease_policy_missing_or_invalid'],
  ['lease.claim-export-retention', 'blocked', 'runtime_lease_policy_missing_or_invalid'],
  ['lease.contact-challenge-expiry', 'blocked', 'runtime_lease_policy_missing_or_invalid'],
  ['lease.backup-restore-session-reconciliation', 'blocked', 'runtime_lease_policy_missing_or_invalid'],
  ['database.schema_parity', 'not_verified', 'database_connection_deliberately_not_attempted'],
  ['identity_provider', 'not_verified', 'provider_connection_deliberately_not_attempted'],
  ['secret_custody', 'not_verified', 'secret_service_deliberately_not_attempted'],
  ['private_storage', 'not_verified', 'storage_connection_deliberately_not_attempted'],
  ['tenant_backup_restore', 'not_verified', 'real_data_restore_not_verified'],
  ['runtime_operations', 'not_verified', 'monitoring_and_operator_review_not_verified'],
  ['deployment_authorization', 'not_verified', 'human_release_approval_not_verified'],
].map(([name, status, code]) => Object.freeze({ name, status, code }));

export const OPERATIONS_READINESS_SNAPSHOT = Object.freeze({
  capturedAt: '2026-11-10',
  externalConnectionsAttempted: false,
  checks: Object.freeze(checks),
  workerLeaseExample: Object.freeze({
    expectedWorkerCount: 14,
    matchedWorkerCount: 11,
    missingWorkerCount: 1,
    mismatchedWorkerCount: 2,
    inactiveLeaseCount: 0,
    expiredLeaseCount: 1,
    deploymentMismatchCount: 1,
    leaseDurationMismatchCount: 0,
    unexpectedActiveLeaseCount: 1,
  }),
  humanDecisionGates: Object.freeze([
    Object.freeze({ id: 'D-14', title: 'Autoridad global de operadores', titleEn: 'Global operator authority', topic: 'global_operator_authority' }),
    Object.freeze({ id: 'D-15', title: 'Identidad del equipo y step-up', titleEn: 'Staff identity and step-up', topic: 'staff_identity_and_step_up' }),
    Object.freeze({ id: 'D-16', title: 'Vigencia de attestations y reloj', titleEn: 'Attestation freshness and clock', topic: 'attestation_freshness_and_clock' }),
    Object.freeze({ id: 'D-17', title: 'Jurisdicción cloud y aislamiento', titleEn: 'Cloud jurisdiction and isolation', topic: 'cloud_jurisdiction_and_resource_isolation' }),
    Object.freeze({ id: 'D-18', title: 'Continuidad, retención y on-call', titleEn: 'Continuity, retention and on-call', topic: 'continuity_retention_and_on_call' }),
    Object.freeze({ id: 'D-19', title: 'Proveedores y presupuesto', titleEn: 'Providers and budget', topic: 'service_providers_and_budget' }),
  ]),
});

export function normalizeOperationsReadinessSnapshot(value) {
  if (!value || typeof value !== 'object' || value.externalConnectionsAttempted !== false
    || !Array.isArray(value.checks) || !Array.isArray(value.humanDecisionGates)
    || typeof value.capturedAt !== 'string') throw new Error('Invalid offline readiness snapshot.');
  const checks = value.checks.map(({ name, status, code }) => {
    if (typeof name !== 'string' || typeof code !== 'string' || !['passed', 'blocked', 'not_verified'].includes(status)) {
      throw new Error('Invalid offline readiness check.');
    }
    return Object.freeze({ name, status, code });
  });
  const knownDecisions = new Map(OPERATIONS_READINESS_SNAPSHOT.humanDecisionGates.map((decision) => [decision.id, decision]));
  const humanDecisionGates = value.humanDecisionGates.map(({ id, topic }) => {
    const known = knownDecisions.get(id);
    if (!known || typeof topic !== 'string') throw new Error('Invalid offline readiness decision.');
    return Object.freeze({ ...known, topic });
  });
  return Object.freeze({
    capturedAt: value.capturedAt,
    source: value.source === 'local_offline_checker' ? value.source : 'static_local_demo_fixture',
    status: value.status === 'ready' ? 'ready' : 'blocked',
    ready: value.ready === true,
    externalConnectionsAttempted: false,
    checks: Object.freeze(checks),
    workerLeaseExample: OPERATIONS_READINESS_SNAPSHOT.workerLeaseExample,
    humanDecisionGates: Object.freeze(humanDecisionGates),
  });
}

const knownStatuses = new Set(['all', 'blocked', 'not_verified', 'passed']);
const knownSorts = new Set(['name', 'status']);
const pageSize = 10;
const statusOrder = { blocked: 0, not_verified: 1, passed: 2 };

export function getOperationsReadinessView({ filter = 'all', query = '', sort = 'name', page = 0, snapshot = OPERATIONS_READINESS_SNAPSHOT } = {}) {
  const safeFilter = knownStatuses.has(filter) ? filter : 'all';
  const safeSort = knownSorts.has(sort) ? sort : 'name';
  const needle = String(query).trim().toLowerCase();
  const filtered = snapshot.checks.filter((check) => {
    const matchesStatus = safeFilter === 'all' || check.status === safeFilter;
    const matchesQuery = !needle || `${check.name} ${check.code} ${check.status}`.toLowerCase().includes(needle);
    return matchesStatus && matchesQuery;
  }).sort((left, right) => safeSort === 'status'
    ? statusOrder[left.status] - statusOrder[right.status] || left.name.localeCompare(right.name)
    : left.name.localeCompare(right.name));
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(Math.max(0, Number.isSafeInteger(page) ? page : 0), pageCount - 1);
  const statusCounts = Object.freeze(snapshot.checks.reduce((counts, check) => {
    counts[check.status] += 1;
    return counts;
  }, { passed: 0, blocked: 0, not_verified: 0 }));
  return Object.freeze({
    filter: safeFilter,
    query: String(query),
    sort: safeSort,
    page: currentPage,
    pageCount,
    total: filtered.length,
    statusCounts,
    checks: Object.freeze(filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize)),
  });
}

const normalizedLanguage = (value) => String(value || '').toLowerCase().startsWith('en') ? 'en' : 'es';
const copy = (language, spanish, english) => normalizedLanguage(language) === 'en' ? english : spanish;
const statusLabel = (status, language) => ({
  passed: copy(language, 'Lista', 'Ready'), blocked: copy(language, 'Bloqueada', 'Blocked'),
  not_verified: copy(language, 'No verificada', 'Not verified'),
})[status] || copy(language, 'Estado desconocido', 'Unknown status');

function element(documentObject, tag, className, text) {
  const node = documentObject.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function downloadSnapshot(snapshot) {
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'ocs-readiness-demo-snapshot.json';
  link.click();
  URL.revokeObjectURL(url);
}

export function mountOperationsReadinessDemo(root, { onExport = downloadSnapshot, getLanguage = () => root.ownerDocument?.documentElement?.lang, refreshSnapshot = null } = {}) {
  const documentObject = root?.ownerDocument;
  if (!root || !documentObject) return null;
  const state = { tab: 'summary', filter: 'all', query: '', sort: 'name', page: 0, snapshot: OPERATIONS_READINESS_SNAPSHOT, refreshing: false };
  root.replaceChildren();

  const tabs = element(documentObject, 'div', 'readiness-tabs');
  tabs.setAttribute('role', 'tablist');
  const tabSpecs = [['summary', 'Resumen', 'Overview'], ['checks', 'Gates (45)', 'Gates (45)'], ['leases', 'Worker leases', 'Worker leases'], ['decisions', 'Decisiones humanas', 'Human decisions']];
  for (const [id, label] of tabSpecs) {
    const button = element(documentObject, 'button', 'readiness-tab', label);
    button.type = 'button';
    button.dataset.readinessTab = id;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', String(state.tab === id));
    tabs.append(button);
  }
  const view = element(documentObject, 'section', 'readiness-view');
  view.setAttribute('role', 'tabpanel');
  view.setAttribute('aria-live', 'polite');
  const message = element(documentObject, 'p', 'readiness-feedback');
  message.setAttribute('role', 'status');
  root.append(tabs, message, view);

  const render = () => {
    const language = normalizedLanguage(getLanguage());
    tabs.setAttribute('aria-label', copy(language, 'Secciones de readiness', 'Readiness sections'));
    for (const button of tabs.querySelectorAll('[data-readiness-tab]')) {
      const active = button.dataset.readinessTab === state.tab;
      const spec = tabSpecs.find(([id]) => id === button.dataset.readinessTab);
      button.textContent = spec?.[language === 'en' ? 2 : 1] || '';
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
    }
    view.replaceChildren();
    if (state.tab === 'summary') renderSummary(view, documentObject, state, language, Boolean(refreshSnapshot));
    else if (state.tab === 'checks') renderChecks(view, documentObject, state, language);
    else if (state.tab === 'leases') renderLeases(view, documentObject, state.snapshot, language);
    else renderDecisions(view, documentObject, state.snapshot, language);
  };

  tabs.addEventListener('click', (event) => {
    const button = event.target.closest('[data-readiness-tab]');
    if (!button) return;
    state.tab = button.dataset.readinessTab;
    message.textContent = '';
    render();
    tabs.querySelector(`[data-readiness-tab="${state.tab}"]`)?.focus();
  });
  view.addEventListener('input', (event) => {
    if (!event.target.matches('[data-readiness-search]')) return;
    state.query = event.target.value;
    state.page = 0;
    renderChecks(view, documentObject, state, normalizedLanguage(getLanguage()));
    const search = view.querySelector('[data-readiness-search]');
    search?.focus();
    search?.setSelectionRange(state.query.length, state.query.length);
  });
  view.addEventListener('change', (event) => {
    if (event.target.matches('[data-readiness-filter]')) state.filter = event.target.value;
    else if (event.target.matches('[data-readiness-sort]')) state.sort = event.target.value;
    else return;
    state.page = 0;
    renderChecks(view, documentObject, state, normalizedLanguage(getLanguage()));
  });
  view.addEventListener('click', (event) => {
    const button = event.target.closest('[data-readiness-action]');
    if (!button) return;
    const action = button.dataset.readinessAction;
    if (action === 'previous') state.page = Math.max(0, state.page - 1);
    else if (action === 'next') state.page += 1;
    else if (action === 'export') {
      onExport({ ...state.snapshot, source: state.snapshot.source === 'local_offline_checker' ? 'local offline checker; not live production readiness' : 'static local demo fixture; not live production readiness' });
      message.textContent = copy(normalizedLanguage(getLanguage()), 'Se descargó una copia local. No se transmitió información.', 'A local copy was downloaded. No information was transmitted.');
      return;
    } else if (action === 'refresh' && refreshSnapshot && !state.refreshing) {
      state.refreshing = true;
      message.textContent = copy(normalizedLanguage(getLanguage()), 'Ejecutando el checker offline local…', 'Running the local offline checker…');
      button.disabled = true;
      void refreshSnapshot().then((snapshot) => {
        state.snapshot = normalizeOperationsReadinessSnapshot(snapshot);
        state.page = 0;
        message.textContent = copy(normalizedLanguage(getLanguage()), `Captura local actualizada · ${state.snapshot.capturedAt}. Sin conexiones externas.`, `Local capture refreshed · ${state.snapshot.capturedAt}. No external connections.`);
      }).catch(() => {
        message.textContent = copy(normalizedLanguage(getLanguage()), 'No se pudo actualizar la captura local; se conserva la última vista. No se consultaron servicios externos.', 'The local capture could not be refreshed; the previous view is retained. No external services were queried.');
      }).finally(() => {
        state.refreshing = false;
        render();
      });
      return;
    } else if (action === 'show-checks') state.tab = 'checks';
    else if (action === 'show-leases') state.tab = 'leases';
    else return;
    render();
  });
  render();
  return Object.freeze({ render, get snapshot() { return state.snapshot; } });
}

function renderSummary(root, documentObject, state, language, refreshEnabled) {
  const snapshot = state.snapshot;
  const counts = getOperationsReadinessView({ snapshot }).statusCounts;
  const capturedAt = snapshot.source === 'local_offline_checker' ? snapshot.capturedAt : '2026-11-10';
  const sourceLabel = snapshot.source === 'local_offline_checker'
    ? copy(language, 'Resultado recién generado por el checker offline local', 'Fresh local offline checker result')
    : copy(language, 'Captura estática de demostración', 'Static demo capture');
  const callout = element(documentObject, 'div', 'readiness-callout', copy(language, `Sin conexiones externas · captura ${capturedAt}`, `No external connections · capture ${capturedAt}`));
  const notice = element(documentObject, 'p', 'smalltxt readiness-demo-note', `${sourceLabel}. ${copy(language, 'No equivale a readiness productiva en vivo.', 'This is not live production readiness.')}`);
  const metrics = element(documentObject, 'div', 'readiness-metrics');
  for (const [key, label] of [['passed', copy(language, 'Listas', 'Ready')], ['blocked', copy(language, 'Bloqueadas', 'Blocked')], ['not_verified', copy(language, 'No verificadas', 'Not verified')]]) {
    const card = element(documentObject, 'article', `readiness-metric readiness-${key}`);
    card.append(element(documentObject, 'span', '', label), element(documentObject, 'strong', '', String(counts[key])));
    metrics.append(card);
  }
  const actions = element(documentObject, 'div', 'readiness-actions');
  const gates = element(documentObject, 'button', 'btn', copy(language, 'Revisar los 45 gates', 'Review all 45 gates'));
  gates.type = 'button'; gates.dataset.readinessAction = 'show-checks';
  const leases = element(documentObject, 'button', 'btn', copy(language, 'Ver diagnóstico de leases', 'View lease diagnostics'));
  leases.type = 'button'; leases.dataset.readinessAction = 'show-leases';
  const exportButton = element(documentObject, 'button', 'btn primary', copy(language, 'Descargar instantánea demo', 'Download demo snapshot'));
  exportButton.type = 'button'; exportButton.dataset.readinessAction = 'export';
  actions.append(gates, leases, exportButton);
  if (refreshEnabled) {
    const refresh = element(documentObject, 'button', 'btn', state.refreshing ? copy(language, 'Actualizando…', 'Refreshing…') : copy(language, 'Actualizar desde checker local', 'Refresh from local checker'));
    refresh.type = 'button'; refresh.dataset.readinessAction = 'refresh'; refresh.disabled = state.refreshing; actions.append(refresh);
  }
  const summary = element(documentObject, 'p', 'readiness-summary', language === 'en'
    ? `${snapshot.checks.length} gates inventoried · ${counts.passed} ready · ${counts.blocked} blocked · ${counts.not_verified} not verified.`
    : `${snapshot.checks.length} gates inventariados · ${counts.passed} listos · ${counts.blocked} bloqueados · ${counts.not_verified} no verificados.`);
  root.append(callout, notice, metrics, actions, summary);
}

function renderChecks(root, documentObject, state, language) {
  const model = getOperationsReadinessView({ ...state, snapshot: state.snapshot });
  const controls = element(documentObject, 'div', 'readiness-controls');
  const searchLabel = element(documentObject, 'label', 'field', copy(language, 'Buscar gate o causa', 'Search gate or reason'));
  const search = element(documentObject, 'input');
  search.type = 'search'; search.value = state.query; search.dataset.readinessSearch = ''; search.setAttribute('aria-label', copy(language, 'Buscar gate o causa', 'Search gate or reason'));
  searchLabel.append(search);
  const filterLabel = element(documentObject, 'label', 'field', copy(language, 'Estado', 'Status'));
  const filter = element(documentObject, 'select'); filter.dataset.readinessFilter = ''; filter.setAttribute('aria-label', copy(language, 'Filtrar gates por estado', 'Filter gates by status'));
  for (const [value, label] of [['all', copy(language, 'Todos', 'All')], ['blocked', copy(language, 'Bloqueadas', 'Blocked')], ['not_verified', copy(language, 'No verificadas', 'Not verified')], ['passed', copy(language, 'Listas', 'Ready')]]) {
    const option = element(documentObject, 'option', '', label); option.value = value; filter.append(option);
  }
  filter.value = state.filter; filterLabel.append(filter);
  const sortLabel = element(documentObject, 'label', 'field', copy(language, 'Ordenar', 'Sort'));
  const sort = element(documentObject, 'select'); sort.dataset.readinessSort = ''; sort.setAttribute('aria-label', copy(language, 'Ordenar gates', 'Sort gates'));
  for (const [value, label] of [['name', copy(language, 'Nombre', 'Name')], ['status', copy(language, 'Estado', 'Status')]]) { const option = element(documentObject, 'option', '', label); option.value = value; sort.append(option); }
  sort.value = state.sort; sortLabel.append(sort);
  controls.append(searchLabel, filterLabel, sortLabel);
  const result = element(documentObject, 'p', 'readiness-result-count', language === 'en' ? `${model.total} gates · page ${model.page + 1} of ${model.pageCount}` : `${model.total} gates · página ${model.page + 1} de ${model.pageCount}`);
  const list = element(documentObject, 'div', 'readiness-check-list');
  if (!model.checks.length) list.append(element(documentObject, 'p', 'readiness-empty', copy(language, 'No hay gates que coincidan. Cambia la búsqueda o el estado.', 'No matching gates. Change the search or status filter.')));
  for (const check of model.checks) {
    const row = element(documentObject, 'article', `readiness-check-row readiness-status-${check.status}`);
    const heading = element(documentObject, 'div', 'readiness-check-heading');
    heading.append(element(documentObject, 'code', 'readiness-check-name', check.name), element(documentObject, 'span', 'readiness-status', statusLabel(check.status, language)));
    row.append(heading, element(documentObject, 'p', 'readiness-check-code', check.code.replaceAll('_', ' ')));
    list.append(row);
  }
  const pager = element(documentObject, 'div', 'readiness-pager');
  const previous = element(documentObject, 'button', 'btn sm', copy(language, 'Anterior', 'Previous')); previous.type = 'button'; previous.dataset.readinessAction = 'previous'; previous.disabled = model.page === 0;
  const next = element(documentObject, 'button', 'btn sm', copy(language, 'Siguiente', 'Next')); next.type = 'button'; next.dataset.readinessAction = 'next'; next.disabled = model.page + 1 >= model.pageCount;
  pager.append(previous, next);
  root.append(controls, result, list, pager);
}

function renderLeases(root, documentObject, snapshot, language) {
  const example = snapshot.workerLeaseExample;
  root.append(
    element(documentObject, 'div', 'readiness-callout', copy(language, 'Ejemplo didáctico · datos completamente ficticios · sin worker IDs ni consulta al control plane.', 'Teaching example · entirely fictional data · no worker IDs and no control plane query.')),
    element(documentObject, 'p', 'smalltxt readiness-demo-note', copy(language, 'Este escenario muestra cómo se leen los contadores introducidos en T1770. No forma parte de la instantánea de 45 gates de arriba.', 'This scenario demonstrates the lease counters introduced in T1770. It is separate from the 45-gate snapshot above.')),
  );
  const metrics = element(documentObject, 'div', 'readiness-metrics readiness-lease-metrics');
  const items = [
    ['expectedWorkerCount', copy(language, 'Workers esperados', 'Expected workers')], ['matchedWorkerCount', copy(language, 'Lease vigente', 'Current lease')], ['missingWorkerCount', copy(language, 'Lease ausente', 'Missing lease')],
    ['inactiveLeaseCount', copy(language, 'Lease inactiva', 'Inactive lease')], ['expiredLeaseCount', copy(language, 'Lease vencida', 'Expired lease')], ['deploymentMismatchCount', copy(language, 'Deployment distinto', 'Deployment mismatch')],
    ['leaseDurationMismatchCount', copy(language, 'Duración distinta', 'Duration mismatch')], ['unexpectedActiveLeaseCount', copy(language, 'Lease activa inesperada', 'Unexpected active lease')],
  ];
  for (const [key, label] of items) {
    const card = element(documentObject, 'article', 'readiness-metric'); card.append(element(documentObject, 'span', '', label), element(documentObject, 'strong', '', String(example[key]))); metrics.append(card);
  }
  const invariant = element(documentObject, 'p', 'readiness-summary', language === 'en'
    ? `${example.matchedWorkerCount} current + ${example.missingWorkerCount} missing + ${example.mismatchedWorkerCount} mismatched = ${example.expectedWorkerCount} expected workers. Mismatch reasons total ${example.inactiveLeaseCount + example.expiredLeaseCount + example.deploymentMismatchCount + example.leaseDurationMismatchCount}.`
    : `${example.matchedWorkerCount} correctas + ${example.missingWorkerCount} ausente + ${example.mismatchedWorkerCount} divergentes = ${example.expectedWorkerCount} workers esperados. Las causas divergentes suman ${example.inactiveLeaseCount + example.expiredLeaseCount + example.deploymentMismatchCount + example.leaseDurationMismatchCount}.`);
  root.append(metrics, invariant);
}

function renderDecisions(root, documentObject, snapshot, language) {
  root.append(element(documentObject, 'div', 'readiness-callout', copy(language, 'Gates humanos futuros · propuestas sin aprobar · requieren evidencia y aprobación explícita antes de release.', 'Future human gates · proposals are not approvals · evidence and explicit approval are required before release.')));
  const list = element(documentObject, 'div', 'readiness-decision-list');
  for (const decision of snapshot.humanDecisionGates) {
    const row = element(documentObject, 'article', 'readiness-decision');
    row.append(element(documentObject, 'strong', '', decision.id), element(documentObject, 'span', '', normalizedLanguage(language) === 'en' ? decision.titleEn : decision.title), element(documentObject, 'code', '', decision.topic), element(documentObject, 'span', 'readiness-status readiness-status-blocked', copy(language, 'Gate pendiente', 'Gate pending')));
    list.append(row);
  }
  root.append(list);
}
