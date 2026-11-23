import { formatAiUsageUsdMicros } from './ai-usage-dashboard.js';

export const AI_USAGE_RECONCILIATION_DECISIONS = Object.freeze([
  Object.freeze({ value: 'provider_charge_observed', label: 'Se observó un cargo en el registro del proveedor', code: 'provider_record_matched' }),
  Object.freeze({ value: 'no_provider_charge_observed', label: 'No se encontró un cargo', code: 'no_record_found' }),
  Object.freeze({ value: 'follow_up_required', label: 'Requiere seguimiento', code: 'record_pending' }),
]);

export function aiUsageObservedCostMicros(value) {
  if (typeof value !== 'string' || !/^(?:0|[1-9][0-9]{0,6})(?:\.[0-9]{1,6})?$/.test(value)) {
    throw new TypeError('El importe debe ser USD con hasta seis decimales.');
  }
  const [dollars, fraction = ''] = value.split('.');
  const micros = BigInt(dollars) * 1_000_000n + BigInt(fraction.padEnd(6, '0'));
  if (micros < 1n || micros > 5_000_000_000n) throw new RangeError('El cargo observado debe ser mayor que cero y no superar USD 5,000.');
  return micros.toString();
}

export function aiUsageReconciliationPayload(decision, observedUsd = '') {
  const choice = AI_USAGE_RECONCILIATION_DECISIONS.find((item) => item.value === decision);
  if (!choice) throw new TypeError('Selecciona una decisión de conciliación válida.');
  return {
    decision: choice.value,
    decisionCode: choice.code,
    observedCostMicros: choice.value === 'provider_charge_observed' ? aiUsageObservedCostMicros(observedUsd) : null,
  };
}

function make(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function usdFromMicros(value) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(value)) return '—';
  return formatAiUsageUsdMicros(value);
}

export function renderAiUsageReconciliationDialog({ items = [], nextCursor = null, onLoadMore, onSave, onClose } = {}) {
  if (!Array.isArray(items) || typeof onSave !== 'function') throw new TypeError('La bandeja de conciliación no es válida.');
  const dialog = make('dialog', undefined, 'ocs-ai-usage-review');
  dialog.setAttribute('aria-labelledby', 'ocs-ai-review-title');
  const heading = make('h2', 'Revisión de uso de IA');
  heading.id = 'ocs-ai-review-title';
  dialog.append(heading, make('p', 'Registra lo observado por una persona. Esta decisión no confirma un cargo, no liquida ni libera la reserva y no contacta al proveedor.'));
  const status = make('p', '', 'ocs-ai-review-status');
  status.setAttribute('role', 'status');
  const list = make('div', undefined, 'ocs-ai-review-list');
  const empty = make('p', 'No hay reservas iniciadas pendientes de revisión.');
  if (!items.length) list.append(empty);
  const renderItem = (item) => {
    const article = make('article', undefined, 'ocs-ai-review-item');
    const title = make('h3', `${item.provider} · ${item.model}`);
    const metadata = make('p', `Reserva ${item.reservationId} · intento ${item.attempt} · retenido ${usdFromMicros(item.reservedCostMicros)}`);
    const job = make('p', `Trabajo de extracción ${item.jobId} · inicio ${item.providerStartedAt}`);
    let oldReview = item.review;
    const summary = make('p', oldReview
      ? `Última decisión registrada: ${oldReview.decision} · versión ${oldReview.version}${oldReview.observedCostMicros ? ` · observado ${usdFromMicros(oldReview.observedCostMicros)}` : ''}. La reserva sigue abierta.`
      : 'Sin decisión humana registrada.');
    const form = document.createElement('form');
    const decisionLabel = make('label', 'Decisión');
    const decision = document.createElement('select');
    decision.name = 'decision';
    for (const choice of AI_USAGE_RECONCILIATION_DECISIONS) decision.add(new Option(choice.label, choice.value));
    decision.value = oldReview?.decision || 'follow_up_required';
    decisionLabel.append(decision);
    const costLabel = make('label', 'Cargo observado en USD (máximo 6 decimales)');
    const cost = document.createElement('input');
    cost.name = 'observedUsd';
    cost.type = 'text';
    cost.inputMode = 'decimal';
    cost.autocomplete = 'off';
    cost.placeholder = '0.123456';
    cost.value = oldReview?.observedCostMicros ? (() => {
      const micros = BigInt(oldReview.observedCostMicros);
      return `${micros / 1_000_000n}.${(micros % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '') || '0'}`;
    })() : '';
    costLabel.append(cost);
    const updateCostEnabled = () => { cost.disabled = decision.value !== 'provider_charge_observed'; };
    decision.addEventListener('change', updateCostEnabled);
    updateCostEnabled();
    const save = make('button', 'Guardar revisión', 'btn sm primary');
    save.type = 'submit';
    form.append(decisionLabel, costLabel, save);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      status.textContent = '';
      try {
        const payload = aiUsageReconciliationPayload(decision.value, cost.value.trim());
        save.disabled = true;
        status.textContent = 'Guardando revisión y auditoría…';
        const result = await onSave({ item, payload, expectedVersion: oldReview?.version ?? 0 });
        oldReview = result.review;
        summary.textContent = `Última decisión registrada: ${oldReview.decision} · versión ${oldReview.version}${oldReview.observedCostMicros ? ` · observado ${usdFromMicros(oldReview.observedCostMicros)}` : ''}. La reserva sigue abierta.`;
        status.textContent = 'Revisión guardada. El ledger de costos permanece sin cambios.';
      } catch (error) {
        status.textContent = error?.message || 'No se pudo guardar la revisión.';
      } finally {
        save.disabled = false;
      }
    });
    article.append(title, metadata, job, summary, form);
    return article;
  };
  for (const item of items) list.append(renderItem(item));
  const loadMore = make('button', 'Cargar más', 'btn sm');
  loadMore.type = 'button';
  loadMore.hidden = !nextCursor || typeof onLoadMore !== 'function';
  loadMore.addEventListener('click', async () => {
    if (!nextCursor || typeof onLoadMore !== 'function') return;
    loadMore.disabled = true;
    status.textContent = 'Cargando más reservas…';
    try {
      const page = await onLoadMore(nextCursor);
      if (!Array.isArray(page?.items)) throw new Error('La página recibida no es válida.');
      empty.remove();
      for (const item of page.items) list.append(renderItem(item));
      nextCursor = page.nextCursor || null;
      loadMore.hidden = !nextCursor;
      status.textContent = page.items.length ? `${page.items.length} reservas adicionales cargadas.` : 'No hay más reservas.';
    } catch (error) {
      status.textContent = error?.message || 'No se pudieron cargar más reservas.';
    } finally {
      loadMore.disabled = false;
    }
  });
  const close = make('button', 'Cerrar', 'btn sm');
  close.type = 'button';
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { dialog.remove(); onClose?.(); });
  dialog.append(list, loadMore, status, close);
  return dialog;
}
