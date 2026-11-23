export function preparePortalRequestScheduleRetry(current, {
  agencyId,
  actor,
  role,
  claimId,
  requestId,
  version,
  payload,
  formValues,
  makeId = () => crypto.randomUUID(),
} = {}) {
  if (typeof agencyId !== 'string' || !agencyId || typeof actor !== 'string' || !actor
    || typeof role !== 'string' || !role || typeof claimId !== 'string' || !claimId
    || typeof requestId !== 'string' || !requestId || !Number.isSafeInteger(version) || version < 1
    || !payload || typeof payload !== 'object' || Array.isArray(payload)
    || !formValues || typeof formValues !== 'object' || Array.isArray(formValues)) {
    throw new TypeError('La programación de cita necesita contexto, versión y valores válidos.');
  }
  const serialized = JSON.stringify(payload);
  if (current?.agencyId === agencyId && current?.actor === actor && current?.role === role
    && current?.claimId === claimId && current?.requestId === requestId && current?.version === version
    && current?.serialized === serialized && typeof current?.idempotencyKey === 'string') return current;
  return Object.freeze({
    agencyId,
    actor,
    role,
    claimId,
    requestId,
    version,
    serialized,
    payload: Object.freeze({ ...payload }),
    formValues: Object.freeze({ ...formValues }),
    idempotencyKey: makeId(),
  });
}
