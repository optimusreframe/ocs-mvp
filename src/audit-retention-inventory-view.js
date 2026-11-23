const AGE_BUCKETS = [
  ['last_24_hours', 'Últimas 24 horas'],
  ['1_to_30_days', '1–30 días'],
  ['31_to_90_days', '31–90 días'],
  ['over_90_days', 'Más de 90 días'],
];
const RESULTS = [['success', 'Correctos'], ['denied', 'Denegados'], ['failure', 'Fallidos']];
const REQUIRED_AGE_BUCKETS = new Set(AGE_BUCKETS.map(([key]) => key));
const REQUIRED_RESULTS = new Set(RESULTS.map(([key]) => key));

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function validateAuditRetentionInventory(inventory) {
  if (!inventory || typeof inventory !== 'object' || Array.isArray(inventory)
      || !isCount(inventory.eventCount)
      || inventory.previewOnly !== true
      || inventory.deletionEnabled !== false
      || inventory.externalServices !== false
      || !Array.isArray(inventory.ageBuckets)
      || inventory.ageBuckets.length !== REQUIRED_AGE_BUCKETS.size
      || !inventory.resultCounts || typeof inventory.resultCounts !== 'object' || Array.isArray(inventory.resultCounts)) {
    return false;
  }

  const ageBucketKeys = new Set();
  for (const bucket of inventory.ageBuckets) {
    if (!bucket || !REQUIRED_AGE_BUCKETS.has(bucket.bucket) || ageBucketKeys.has(bucket.bucket) || !isCount(bucket.count)) return false;
    ageBucketKeys.add(bucket.bucket);
  }
  const resultKeys = Object.keys(inventory.resultCounts);
  const ageBucketTotal = inventory.ageBuckets.reduce((total, bucket) => total + bucket.count, 0);
  const resultTotal = resultKeys.reduce((total, key) => total + inventory.resultCounts[key], 0);
  return ageBucketKeys.size === REQUIRED_AGE_BUCKETS.size
    && resultKeys.length === REQUIRED_RESULTS.size
    && resultKeys.every((key) => REQUIRED_RESULTS.has(key) && isCount(inventory.resultCounts[key]))
    && ageBucketTotal <= inventory.eventCount
    && resultTotal <= inventory.eventCount;
}

export async function loadAuditRetentionInventory({ apiMode, request }) {
  let inventory;
  if (apiMode) {
    const result = await request('/v1/agency/audit-retention-inventory');
    inventory = result?.body;
  } else {
    inventory = {
      eventCount: 24,
      ageBuckets: [
        { bucket: 'last_24_hours', count: 5 },
        { bucket: '1_to_30_days', count: 13 },
        { bucket: '31_to_90_days', count: 4 },
        { bucket: 'over_90_days', count: 2 },
      ],
      resultCounts: { success: 19, denied: 3, failure: 2 },
      previewOnly: true,
      deletionEnabled: false,
      externalServices: false,
    };
  }
  if (!validateAuditRetentionInventory(inventory)) throw new Error('La API devolvió un resumen de auditoría no válido.');
  return inventory;
}

export async function refreshAuditRetentionInventory({ state, actor, apiMode, request, isCurrentActor, render }) {
  const requestId = ++state.auditRequest;
  state.auditInventoryLoading = true;
  state.auditInventoryError = '';
  render();
  try {
    const inventory = await loadAuditRetentionInventory({ apiMode, request });
    if (requestId !== state.auditRequest || !isCurrentActor(actor)) return;
    state.auditInventory = inventory;
  } catch (error) {
    if (requestId === state.auditRequest && isCurrentActor(actor)) {
      state.auditInventoryError = error instanceof Error && error.message === 'La API devolvió un resumen de auditoría no válido.'
        ? error.message
        : 'No se pudo actualizar el resumen de auditoría.';
    }
  } finally {
    if (requestId === state.auditRequest && isCurrentActor(actor)) {
      state.auditInventoryLoading = false;
      render();
    }
  }
}

export function renderAuditRetentionInventory({ inventory, loading, error, apiMode, disabled, language = 'es', translate = (value) => value }) {
  const isEnglish = /^en(?:-|$)/i.test(String(language));
  const t = (value) => translate(value, language);
  const panel = document.createElement('section');
  panel.className = 'card retention-policy-card';
  panel.setAttribute('aria-label', t('Inventario agregado de auditoría'));
  const heading = document.createElement('h3');
  heading.className = 'cardtitle';
  heading.textContent = t('Auditoría · volumen agregado');
  panel.append(heading);
  const notice = document.createElement('p');
  notice.className = 'messagepreview';
  notice.textContent = t('Vista de observabilidad por agencia. Solo presenta cantidades por antigüedad y resultado; no incluye eventos, personas, objetos, identificadores ni contenido. No configura retención ni habilita borrado.');
  panel.append(notice);
  const refresh = document.createElement('button');
  refresh.type = 'button';
  refresh.className = 'btn sm';
  refresh.dataset.auditRetentionInventory = '';
  refresh.textContent = loading ? t('Consultando resumen de auditoría…') : t('Actualizar resumen de auditoría');
  refresh.disabled = loading || disabled;
  panel.append(refresh);
  if (error) {
    const message = document.createElement('p');
    message.className = 'smalltxt';
    message.setAttribute('role', 'alert');
    message.textContent = t(error === 'La API devolvió un resumen de auditoría no válido.' ? error : 'No se pudo actualizar el resumen de auditoría.');
    panel.append(message);
  }
  if (loading) {
    const status = document.createElement('p');
    status.className = 'smalltxt';
    status.setAttribute('role', 'status');
    status.textContent = t('Consultando el resumen agregado de auditoría…');
    panel.append(status);
  }
  if (inventory && validateAuditRetentionInventory(inventory)) {
    const summary = document.createElement('p');
    summary.className = 'smalltxt';
    summary.setAttribute('role', 'status');
    const source = apiMode ? t('API local con alcance de agencia') : t('datos sintéticos de demo');
    summary.textContent = isEnglish
      ? `${inventory.eventCount} audit events · read-only · no deletion · ${source}.`
      : `${inventory.eventCount} eventos de auditoría · solo lectura · sin borrado · ${source}.`;
    panel.append(summary);
    const groups = [
      ['Antigüedad', AGE_BUCKETS.map(([key, label]) => [t(label), inventory.ageBuckets.find((item) => item.bucket === key).count])],
      ['Resultado', RESULTS.map(([key, label]) => [t(label), inventory.resultCounts[key]])],
    ];
    for (const [label, rows] of groups) {
      const groupHeading = document.createElement('h4');
      groupHeading.className = 'smalltxt';
      groupHeading.textContent = t(label);
      panel.append(groupHeading);
      const list = document.createElement('ul');
      list.className = 'smalltxt';
      for (const [name, count] of rows) {
        const row = document.createElement('li');
        row.textContent = `${name}: ${count}`;
        list.append(row);
      }
      panel.append(list);
    }
  }
  return panel;
}
