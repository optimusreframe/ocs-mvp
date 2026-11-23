import { AI_MODEL_PROPOSALS, calculateAiWorstCaseReservationMicros } from '../packages/ocs-domain/src/ai-model-catalog.js';

const perMillionUsd = (rateMicros) => `$${(rateMicros / 1_000_000).toFixed(2)}`;
const usd = (microUsd) => `$${(microUsd / 1_000_000).toFixed(6)}`;

export function aiModelCatalogReviewRows() {
  return Object.freeze(AI_MODEL_PROPOSALS.map((proposal) => Object.freeze({
    provider: proposal.provider,
    model: proposal.model,
    label: proposal.label,
    status: proposal.status,
    enabled: proposal.enabled,
    sourceCheckedAt: proposal.sourceCheckedAt,
    maxInputTokens: proposal.maxInputTokens,
    maxOutputTokens: proposal.maxOutputTokens,
    inputRate: perMillionUsd(proposal.ratesPerMillionMicros.input),
    cachedInputRate: perMillionUsd(proposal.ratesPerMillionMicros.cachedInput),
    cacheWriteRate: perMillionUsd(proposal.ratesPerMillionMicros.cacheWrite),
    outputRate: perMillionUsd(proposal.ratesPerMillionMicros.output),
    maxRequestReservation: usd(calculateAiWorstCaseReservationMicros({
      pricing: proposal,
      maxInputTokens: proposal.maxInputTokens,
      maxOutputTokens: proposal.maxOutputTokens,
    })),
  })));
}

function appendCostLine(documentRef, list, label, value) {
  const term = documentRef.createElement('dt');
  term.textContent = label;
  const description = documentRef.createElement('dd');
  description.textContent = value;
  list.append(term, description);
}

/** Read-only candidate comparison. It deliberately renders no selection or activation controls. */
export function renderAiModelCatalogReview(documentRef = document, {
  modelApproval = null, monthlyBudget = 0, canManage = false, busy = false, onDecision = () => {},
} = {}) {
  const section = documentRef.createElement('section');
  section.className = 'ai-model-catalog-review';
  section.setAttribute('aria-labelledby', 'ai-model-catalog-title');

  const heading = documentRef.createElement('div');
  heading.className = 'ai-model-catalog-heading';
  const title = documentRef.createElement('h3');
  title.id = 'ai-model-catalog-title';
  title.textContent = 'Catálogo de modelos y costos de referencia';
  const status = documentRef.createElement('span');
  status.className = 'ai-model-catalog-status';
  status.textContent = modelApproval?.status === 'approved' ? 'Aprobado para configuración · ejecución apagada' : 'Propuestas · ejecución apagada';
  heading.append(title, status);

  const explanation = documentRef.createElement('p');
  explanation.className = 'smalltxt';
  explanation.textContent = 'Tarifas públicas revisadas el 4 nov 2026. La aprobación solo registra una propuesta de configuración para esta agencia; no conecta un proveedor ni ejecuta modelos.';

  const list = documentRef.createElement('div');
  list.className = 'ai-model-catalog-list';
  for (const row of aiModelCatalogReviewRows()) {
    const card = documentRef.createElement('article');
    card.className = 'ai-model-catalog-card';
    const cardHeading = documentRef.createElement('div');
    cardHeading.className = 'ai-model-catalog-card-heading';
    const model = documentRef.createElement('h4');
    model.textContent = row.label;
    const badge = documentRef.createElement('span');
    const selected = modelApproval?.provider === row.provider && modelApproval?.model === row.model;
    badge.textContent = selected ? (modelApproval.status === 'proposed' ? 'Pendiente de aprobación' : modelApproval.status === 'approved' ? 'Aprobado' : 'Rechazado') : 'Sin propuesta';
    cardHeading.append(model, badge);

    const rates = documentRef.createElement('dl');
    rates.className = 'ai-model-catalog-rates';
    appendCostLine(documentRef, rates, 'Entrada / 1M', row.inputRate);
    appendCostLine(documentRef, rates, 'Lectura cache / 1M', row.cachedInputRate);
    appendCostLine(documentRef, rates, 'Escritura cache / 1M', row.cacheWriteRate);
    appendCostLine(documentRef, rates, 'Salida / 1M', row.outputRate);

    const limit = documentRef.createElement('p');
    limit.className = 'ai-model-catalog-limit';
    limit.textContent = `Reserva máxima de referencia: ${row.maxRequestReservation} · caps ${row.maxInputTokens.toLocaleString('en-US')} entrada / ${row.maxOutputTokens.toLocaleString('en-US')} salida`;
    card.append(cardHeading, rates, limit);
    if (selected) {
      const decision = documentRef.createElement('p');
      decision.className = 'smalltxt';
      decision.textContent = modelApproval.status === 'proposed'
        ? `Propuesto por ${modelApproval.proposedBy} · ${new Date(modelApproval.proposedAt).toLocaleString()}`
        : `${modelApproval.status === 'approved' ? 'Decidido por' : 'Rechazado por'} ${modelApproval.decidedBy} · ${new Date(modelApproval.decidedAt).toLocaleString()}${modelApproval.decisionReason ? ` · ${modelApproval.decisionReason}` : ''}`;
      card.append(decision);
    }
    const actions = documentRef.createElement('div');
    actions.className = 'actions';
    const addAction = (action, label, disabled = false) => {
      const button = documentRef.createElement('button');
      button.type = 'button'; button.className = 'btn sm'; button.dataset.aiModelAction = action;
      button.dataset.aiModelProvider = row.provider; button.dataset.aiModelName = row.model;
      button.textContent = label; button.disabled = disabled;
      button.addEventListener('click', () => onDecision({ action, provider: row.provider, model: row.model }));
      actions.append(button);
    };
    if (canManage && selected && modelApproval.status === 'proposed') {
      const budgetCoversOneRequest = monthlyBudget > 0 && monthlyBudget * 1_000_000 >= Number(modelApproval.maxRequestCostMicros);
      addAction('approve', 'Aprobar configuración', busy || !budgetCoversOneRequest);
      addAction('reject', 'Rechazar propuesta', busy);
    } else if (canManage && (!modelApproval || modelApproval.status === 'rejected' || (!selected && modelApproval.status === 'approved'))) {
      addAction('propose', modelApproval?.status === 'approved' ? 'Proponer otro modelo' : 'Proponer para esta agencia', busy);
    }
    if (actions.childElementCount) card.append(actions);
    if (selected && modelApproval.status === 'approved') {
      const off = documentRef.createElement('p'); off.className = 'ai-model-catalog-limit';
      off.textContent = 'Aprobación registrada · el proveedor permanece desconectado y la ejecución permanece desactivada.';
      card.append(off);
    }
    list.append(card);
  }
  section.append(heading, explanation, list);
  return section;
}
