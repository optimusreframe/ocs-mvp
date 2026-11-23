export function prepareClaimCreateRelationshipRetry(current, { agencyId, clientId, kind, values, makeId = () => crypto.randomUUID() }) {
  if (!['property', 'policyholder'].includes(kind) || typeof agencyId !== 'string' || typeof clientId !== 'string'
    || !values || typeof values !== 'object' || Array.isArray(values)) {
    throw new TypeError('La operación de relación necesita agencia, cliente, tipo y valores válidos.');
  }
  const serialized = JSON.stringify(values);
  if (current?.agencyId === agencyId && current?.clientId === clientId && current?.kind === kind
    && current?.serialized === serialized) return current;
  return Object.freeze({
    agencyId,
    clientId,
    kind,
    serialized,
    values: Object.freeze({ ...values }),
    primaryKey: makeId(),
    mortgageKey: kind === 'property' ? makeId() : null,
  });
}

export function restoreClaimCreateRelationshipForm(form, draft) {
  if (!form || !draft?.values || typeof form.querySelectorAll !== 'function') return;
  for (const control of form.querySelectorAll('input[name],select[name],textarea[name]')) {
    if (!Object.hasOwn(draft.values, control.name)) continue;
    control.value = draft.values[control.name];
  }
}

export function prepareClaimCreateRetry(current, { agencyId, values, makeId = () => crypto.randomUUID() }) {
  if (typeof agencyId !== 'string' || !agencyId || !values || typeof values !== 'object' || Array.isArray(values)) {
    throw new TypeError('La creación del claim necesita agencia y valores válidos.');
  }
  const serialized = JSON.stringify(values);
  if (current?.agencyId === agencyId && current?.serialized === serialized && typeof current?.idempotencyKey === 'string') return current;
  return Object.freeze({ agencyId, serialized, idempotencyKey: makeId() });
}

export function prepareClaimCreateClientRetry(current, { agencyId, actorId, role, values, makeId = () => crypto.randomUUID() }) {
  if (typeof agencyId !== 'string' || !agencyId || typeof actorId !== 'string' || !actorId
    || typeof role !== 'string' || !role || !values || typeof values !== 'object' || Array.isArray(values)) {
    throw new TypeError('La creación del cliente necesita agencia, actor, rol y valores válidos.');
  }
  const serialized = JSON.stringify(values);
  if (current?.agencyId === agencyId && current?.actorId === actorId && current?.role === role
    && current?.serialized === serialized && typeof current?.idempotencyKey === 'string') return current;
  return Object.freeze({ agencyId, actorId, role, serialized, values: Object.freeze({ ...values }), idempotencyKey: makeId() });
}

export function prepareWelcomeTemplateRetry(current, { agencyId, actorId, role, version, payload, makeId = () => crypto.randomUUID() }) {
  if (typeof agencyId !== 'string' || !agencyId || typeof actorId !== 'string' || !actorId
    || typeof role !== 'string' || !role || !Number.isSafeInteger(version) || version < 0
    || !payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TypeError('La plantilla Welcome necesita agencia, actor, rol, versión y valores válidos.');
  }
  const serialized = JSON.stringify(payload);
  if (current?.agencyId === agencyId && current?.actorId === actorId && current?.role === role
    && current?.version === version && current?.serialized === serialized && typeof current?.idempotencyKey === 'string') return current;
  return Object.freeze({ agencyId, actorId, role, version, serialized, payload: Object.freeze({ ...payload }), idempotencyKey: makeId() });
}
