import { createFinanceAnnotationAttempt, financeAnnotationAttemptMatchesRow, saveFinanceAnnotation } from './finance-annotation-client.js';

function ensureDialog(document) {
  let dialog = document.getElementById('financeAnnotationDialog');
  if (dialog) return dialog;
  dialog = document.createElement('dialog');
  dialog.id = 'financeAnnotationDialog';
  dialog.setAttribute('aria-labelledby', 'financeAnnotationTitle');
  dialog.innerHTML = '<form method="dialog" class="card" data-finance-form novalidate><div class="cardhead"><div><div class="cardtitle" id="financeAnnotationTitle">Anotación de conciliación</div><div class="cardsub" data-finance-source-label></div></div><button type="button" class="btn sm" data-finance-close aria-label="Cerrar">Cerrar</button></div><p class="smalltxt">Solo se guarda en OCS local. No modifica el archivo fuente ni envía información.</p><label>Claim asociado<select name="claimId"><option value="">Sin asociación</option></select></label><label>Nota local<textarea name="note" maxlength="500" rows="4"></textarea></label><label>Estado<select name="status"><option value="pending">Pendiente</option><option value="associated">Asociado</option><option value="review">Revisar</option></select></label><p class="smalltxt" role="status" data-finance-form-status></p><div class="actions"><button type="button" class="btn primary" data-finance-save>Guardar anotación</button></div></form>';
  document.body.append(dialog);
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  return dialog;
}

export function openFinanceAnnotationDialog({ document = globalThis.document, mirror, item, actor, agencyId, claimReference } = {}) {
  if (!item) return false;
  const dialog = ensureDialog(document);
  const form = dialog.querySelector('[data-finance-form]');
  delete form.dataset.financeAttemptKey;
  const saveButton = form.querySelector('[data-finance-save]');
  if (saveButton) saveButton.disabled = false;
  const pending = mirror.pendingAnnotationAttempt;
  const restorePending = mirror.mode === 'api' && pending && financeAnnotationAttemptMatchesRow(pending, {
    actor, agencyId, sourceRowId: item.id, sourceVersion: item.sourceVersion,
    annotationVersion: pending.annotationVersion, reviewedAnnotationId: pending.annotationVersion === 0 ? null : item.annotation?.id ?? null, payload: pending.payload,
  });
  mirror.editing = item;
  form.dataset.sourceRowId = item.id;
  form.dataset.version = String(restorePending ? pending.annotationVersion : item.annotation?.version || 0);
  form.dataset.annotationId = restorePending ? pending.reviewedAnnotationId ?? '' : item.annotation?.id ?? '';
  form.dataset.sourceVersion = item.sourceVersion;
  dialog.querySelector('[data-finance-source-label]').textContent = `${item.sourceReference} · ${item.sourceDate} · ${item.customerLabel} · ${item.sourceVersion}`;
  const claimSelect = form.elements.claimId;
  claimSelect.replaceChildren(new Option('Sin asociación', ''));
  for (const claim of mirror.claims) claimSelect.add(new Option(`${claimReference(claim)} · ${claim.clientLabel || claim.clientName || 'Cliente demo'}`, claim.id));
  claimSelect.value = restorePending ? pending.payload.claimId || '' : item.annotation?.claimId || '';
  form.elements.note.value = restorePending ? pending.payload.note : item.annotation?.note || '';
  form.elements.status.value = restorePending ? pending.payload.status : item.annotation?.status || (claimSelect.value ? 'associated' : 'pending');
  form.querySelector('[data-finance-form-status]').textContent = restorePending && mirror.pendingAnnotationUncertain
    ? 'La respuesta del último intento no llegó. Reintenta sin cambiar estos datos para confirmar el mismo guardado.' : '';
  if (saveButton) saveButton.textContent = restorePending && mirror.pendingAnnotationUncertain ? 'Reintentar guardado' : 'Guardar anotación';
  dialog.showModal();
  form.querySelector('[data-finance-close]').focus();
  return true;
}

export async function saveFinanceAnnotationDialog({
  document = globalThis.document, mirror, actor, agencyId, currentActor = () => actor,
  currentAgencyId = () => agencyId, currentContextToken = () => 0, request, errorMessage,
  saveDemo, onSaved,
} = {}) {
  const dialog = document.getElementById('financeAnnotationDialog');
  const form = dialog?.querySelector('[data-finance-form]');
  const item = mirror.items.find((row) => row.id === form?.dataset.sourceRowId);
  if (!form || !item) return false;
  const button = form.querySelector('[data-finance-save]');
  if (button?.disabled) return false;
  const claimId = form.elements.claimId.value || null;
  const status = form.elements.status.value;
  const note = form.elements.note.value.trim();
  const message = form.querySelector('[data-finance-form-status]');
  if (status === 'associated' && !claimId) {
    message.textContent = 'Selecciona un claim para usar el estado Asociado.';
    form.elements.claimId.focus();
    return false;
  }
  if (note.length > 500) {
    message.textContent = 'La nota no puede superar 500 caracteres.';
    form.elements.note.focus();
    return false;
  }
  button.disabled = true;
  message.textContent = 'Guardando anotación local…';
  if (mirror.mode === 'browser-demo') {
    await saveDemo({ item, claimId, note, status });
    return true;
  }
  const payload = { sourceVersion: item.sourceVersion, claimId, note, status };
  const input = { actor, agencyId, sourceRowId: item.id, sourceVersion: item.sourceVersion, annotationVersion: Number(form.dataset.version), reviewedAnnotationId: Number(form.dataset.version) === 0 ? null : form.dataset.annotationId || null, payload };
  const contextToken = currentContextToken();
  const isContextCurrent = () => currentActor() === input.actor
    && currentAgencyId() === input.agencyId
    && currentContextToken() === contextToken;
  const current = mirror.pendingAnnotationAttempt;
  if (mirror.pendingAnnotationUncertain && current && !financeAnnotationAttemptMatchesRow(current, input)) {
    message.textContent = 'Hay una escritura anterior sin confirmación. Reintenta sus datos exactos o vuelve a cargar el mirror antes de iniciar otro cambio.';
    button.disabled = false;
    return false;
  }
  let attempt;
  try { attempt = createFinanceAnnotationAttempt({ current, ...input }); }
  catch (error) { message.textContent = error.message; button.disabled = false; return false; }
  mirror.pendingAnnotationAttempt = attempt;
  mirror.pendingAnnotationUncertain = true;
  form.dataset.financeAttemptKey = attempt.idempotencyKey;
  try {
    const { response } = await saveFinanceAnnotation({ request, attempt });
    if (!response.ok) {
      mirror.pendingAnnotationUncertain = response.status >= 500;
      const error = new Error(errorMessage(response.status));
      error.status = response.status;
      throw error;
    }
    if (!isContextCurrent()) {
      if (mirror.pendingAnnotationAttempt === attempt) {
        mirror.pendingAnnotationAttempt = null;
        mirror.pendingAnnotationUncertain = false;
      }
      if (form.dataset.financeAttemptKey === attempt.idempotencyKey) {
        button.disabled = false;
        delete form.dataset.financeAttemptKey;
        dialog.close();
      }
      return false;
    }
    if (mirror.pendingAnnotationAttempt === attempt) {
      mirror.pendingAnnotationAttempt = null;
      mirror.pendingAnnotationUncertain = false;
    }
    delete form.dataset.financeAttemptKey;
    dialog.close();
    await onSaved();
    return true;
  } catch (error) {
    if (!isContextCurrent()) {
      if (error.status && error.status < 500 && mirror.pendingAnnotationAttempt === attempt) {
        mirror.pendingAnnotationAttempt = null;
        mirror.pendingAnnotationUncertain = false;
      }
      if (form.dataset.financeAttemptKey === attempt.idempotencyKey) {
        button.disabled = false;
        delete form.dataset.financeAttemptKey;
        dialog.close();
      }
      return false;
    }
    message.textContent = error.status >= 500 || !error.status
      ? 'La respuesta quedó incierta. Reintenta exactamente la misma anotación para resolverla sin duplicados.'
      : error.message;
    button.disabled = false;
    button.textContent = 'Reintentar guardado';
    return false;
  }
}
