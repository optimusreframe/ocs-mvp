function serializeFields(fields) {
  return JSON.stringify(Object.fromEntries(Object.keys(fields).sort().map((key) => [key, fields[key]])));
}

export function prepareClientProfileUpdateAttempt(current, { agencyId, actorId, role, clientId, version, fields, makeId = () => crypto.randomUUID() }) {
  if (typeof agencyId !== 'string' || !agencyId || typeof actorId !== 'string' || !actorId
    || typeof role !== 'string' || !role || typeof clientId !== 'string' || !clientId
    || !Number.isSafeInteger(version) || version < 1 || !fields || typeof fields !== 'object' || Array.isArray(fields)) {
    throw new TypeError('La edición del perfil requiere alcance, versión y campos válidos.');
  }
  const serialized = serializeFields(fields);
  if (current?.agencyId === agencyId && current?.actorId === actorId && current?.role === role
    && current?.clientId === clientId && current?.version === version && current?.serialized === serialized
    && typeof current?.idempotencyKey === 'string') return current;
  return Object.freeze({ agencyId, actorId, role, clientId, version, serialized, idempotencyKey: makeId() });
}
