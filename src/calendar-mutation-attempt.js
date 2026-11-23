export function calendarEventIntervalFields({ editing = null, startsValue, endsValue, format, parse }) {
  if (editing && startsValue === format(editing.startsAt) && endsValue === format(editing.endsAt)) return {};
  const startsAt = editing && startsValue === format(editing.startsAt) ? editing.startsAt : parse(startsValue);
  const endsAt = editing && endsValue === format(editing.endsAt) ? editing.endsAt : parse(endsValue);
  if (!Number.isFinite(Date.parse(startsAt)) || !Number.isFinite(Date.parse(endsAt)) || Date.parse(endsAt) <= Date.parse(startsAt)) throw new TypeError('La hora final debe ser posterior a la hora inicial.');
  return { startsAt, endsAt };
}

export function captureCalendarMutation({ kind, scope, payload = {}, values = {}, eventId = null, version = null, createKey = () => globalThis.crypto.randomUUID() }) {
  if (!['create', 'edit', 'cancel'].includes(kind)) throw new TypeError('Operación de calendario inválida.');
  return Object.freeze({ kind, scope: Object.freeze({ ...scope }), payload: Object.freeze({ ...payload }), values: Object.freeze({ ...values }), eventId, version, key: createKey() });
}

export async function persistCalendarMutation(operation, { state, current, allowed, request, committed, refresh, denied, conflict, rejected, render, captureFocus }) {
  if (!operation || state.busy || state.pending && state.pending !== operation) return;
  if (!current(operation)) { if (state.pending === operation) state.pending = null; return; }
  if (!allowed()) { render(); return; }
  const focus = captureFocus?.(operation);
  state.pending = operation; state.busy = true; state.error = '';
  try {
    render();
    let confirmed = false;
    try {
    const result = await request(operation); confirmed = true;
    if (state.pending === operation) state.pending = null;
    await committed(operation, result);
    if (!current(operation)) return;
    await refresh(operation);
  } catch (error) {
    if (!current(operation)) return;
    if (confirmed) { state.error = 'El cambio se confirmó, pero no se pudo actualizar la vista. No repitas la escritura.'; return; }
    if (!Number.isInteger(error?.status) || [408, 429].includes(error.status) || error.status >= 500) {
      state.error = 'La respuesta pudo perderse. Reintenta la operación pendiente; sus datos permanecen bloqueados.'; return;
    }
    if (state.pending === operation) state.pending = null;
    if ([401, 403, 404].includes(error.status)) { await denied(error, operation); return; }
    if (error.status === 412) { await conflict(operation); return; }
    state.error = error.message || 'No se guardó el cambio del calendario.';
    await rejected?.(error, operation);
    }
  } finally {
    try { if (current(operation)) { state.busy = false; render(); focus?.restore(); } }
    finally { focus?.dispose(); }
  }
}
