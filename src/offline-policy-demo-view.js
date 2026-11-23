import { normalizeOfflineDemoPolicy, updateOfflineDemoPolicyPreference } from './offline-policy-demo.js';

const fields = [
  ['assignedClaims', 'Claims assigned to the current role · preference only'],
  ['selectedClaims', 'Allow manual claim selection · preference only'],
  ['notesTasks', 'Claim notes, events and tasks · preference only'],
  ['documentsPhotos', 'Documents and photos · preference only'],
  ['financialChecks', 'Financial details and checks · blocked pending security review'],
  ['automaticDownload', 'Allow automatic download · preference only; download is disabled'],
];

export function createOfflinePolicyDemoView({ getPolicy, getRole, setPolicy, persist, now, toast }) {
  function render(screen) {
    if (!screen) return;
    const card = screen.querySelector('.grid.detailgrid > div > .card');
    if (!card) return;
    const policy = normalizeOfflineDemoPolicy(getPolicy());
    const rows = card.querySelectorAll(':scope > .kv');
    fields.forEach(([key, label], index) => {
      const row = rows[index];
      if (!row) return;
      row.replaceChildren();
      const text = document.createElement('span');
      text.textContent = label;
      row.append(text);
      if (key === 'financialChecks') {
        const blocked = document.createElement('span');
        blocked.className = 'pill red';
        blocked.textContent = 'Bloqueado';
        row.append(blocked);
        return;
      }
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.offlinePolicyKey = key;
      input.checked = policy[key];
      input.setAttribute('aria-label', label);
      row.append(input);
    });
    const saveButton = card.querySelector('button');
    if (saveButton) {
      saveButton.dataset.offlinePolicySave = '';
      saveButton.type = 'button';
    }
    let status = card.querySelector('[data-offline-policy-status]');
    if (!status) {
      status = document.createElement('p');
      status.className = 'smalltxt';
      status.dataset.offlinePolicyStatus = '';
      status.setAttribute('role', 'status');
      saveButton?.before(status);
    }
    status.textContent = getPolicy()?.savedAt
      ? 'Preferencias ficticias guardadas en este navegador. No se cifran ni guardan expedientes, y las descargas/sincronización permanecen desactivadas.'
      : 'Esta maqueta solo guarda preferencias ficticias en este navegador. No cifra, descarga, almacena expedientes ni sincroniza cambios.';
    const description = screen.querySelector('.screenhead .desc');
    if (description) description.textContent = 'Simulación local de preferencias para una futura política offline. No existe caché cifrada, descarga ni sincronización en este demo.';
    const metricRows = screen.querySelectorAll('.grid.detailgrid > div > .card.mt .kv');
    metricRows.forEach((row, index) => {
      const label = row.querySelector('span');
      const value = row.querySelector('b');
      if (!label || !value) return;
      if (index === 0) { label.textContent = 'Device cache'; value.textContent = 'Disabled · no files stored'; }
      else if (index === 1) { label.textContent = 'Sync'; value.textContent = 'Not run · no service connected'; }
      else if (index === 2) { label.textContent = 'Synthetic review items'; value.textContent = '3 · local demo only'; }
    });
    const note = screen.querySelector('.messagepreview.mt');
    if (note) note.textContent = 'No se cifra, copia, descarga ni sincroniza información. Las entradas de la cola y el conflicto son escenarios ficticios para probar el flujo de revisión.';
  }

  function save() {
    if (getRole() !== 'Admin') { toast('La política offline de demo está reservada para Admin.'); return; }
    const screen = document.getElementById('offline');
    if (!screen) return;
    const previous = getPolicy();
    let preferences = normalizeOfflineDemoPolicy(previous);
    screen.querySelectorAll('[data-offline-policy-key]').forEach((input) => {
      preferences = updateOfflineDemoPolicyPreference(preferences, input.dataset.offlinePolicyKey, input.checked);
    });
    const normalized = normalizeOfflineDemoPolicy({ preferences });
    const next = { preferences: normalized, savedAt: now(), status: 'Preferencias ficticias guardadas solo en este navegador · sin caché ni sincronización' };
    setPolicy(next);
    if (!persist()) {
      setPolicy(previous);
      const status = screen.querySelector('[data-offline-policy-status]');
      if (status) { status.textContent = 'No se pudieron guardar las preferencias en este navegador.'; status.setAttribute('role', 'alert'); }
      return;
    }
    render(screen);
    toast(next.status);
  }

  document.addEventListener('change', (event) => {
    const input = event.target.closest?.('#offline [data-offline-policy-key]');
    if (!input) return;
    const status = document.querySelector('#offline [data-offline-policy-status]');
    if (status) {
      status.textContent = 'Hay preferencias sin guardar. Guarda para conservarlas en la demo local; no se descargará ni sincronizará información.';
      status.setAttribute('role', 'status');
    }
  });

  return { render, save };
}
