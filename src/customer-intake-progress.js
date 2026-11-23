const REQUIRED_STEPS = Object.freeze(['profile', 'property', 'policyholder', 'claim']);

export function invalidateCustomerIntakeProgress(snapshot = {}) {
  return { ...snapshot, status: 'idle', records: null, error: '' };
}

async function countRelationPages({ request, path, clientId, scoped, belongsToClient, isCurrent }) {
  let cursor = null;
  let count = 0;
  let pageCount = 0;
  const seenCursors = new Set();
  do {
    if (!isCurrent()) return null;
    const separator = path.includes('?') ? '&' : '?';
    const pagePath = cursor === null ? path : `${path}${separator}cursor=${encodeURIComponent(cursor)}`;
    const result = await request(pagePath);
    if (!isCurrent()) return null;
    const body = result?.body;
    const items = body?.items;
    const nextCursor = body?.nextCursor;
    if (!Array.isArray(items) || !(nextCursor === null || (typeof nextCursor === 'string' && nextCursor.length > 0 && nextCursor.length <= 2048))) {
      throw new Error('La respuesta de API no incluyó una página verificable.');
    }
    if (scoped && !belongsToClient(items, clientId)) throw new Error('Se ocultaron registros fuera del cliente seleccionado.');
    count += items.length;
    pageCount += 1;
    if (nextCursor !== null) {
      if (seenCursors.has(nextCursor) || pageCount >= 1000) throw new Error('La paginación de la relación no avanzó de forma segura.');
      seenCursors.add(nextCursor);
    }
    cursor = nextCursor;
  } while (cursor !== null);
  return count;
}

function recordStep({ id, label, tab, required, record }) {
  if (!record || record.status === 'loading') return { id, label, tab, required, status: 'loading', count: null };
  if (record.status === 'restricted') return { id, label, tab, required, status: 'restricted', count: null };
  if (record.status === 'error') return { id, label, tab, required, status: 'error', count: null, message: record.message || '' };
  if (record.status !== 'ready' || !Number.isSafeInteger(record.count) || record.count < 0) {
    return { id, label, tab, required, status: 'error', count: null, message: 'No se pudo validar el progreso.' };
  }
  if (record.count > 0) return { id, label, tab, required, status: 'complete', count: record.count };
  return { id, label, tab, required, status: required ? 'needs_action' : 'optional', count: 0 };
}

/** Load privacy-minimized relation counts; all data stays scoped to one selected client. */
export async function fetchCustomerIntakeProgressSnapshot({ request, clientId, canAccess, belongsToClient, isCurrent = () => true }) {
  if (typeof request !== 'function' || typeof canAccess !== 'function' || typeof belongsToClient !== 'function' || typeof isCurrent !== 'function' || typeof clientId !== 'string' || !clientId) {
    throw new TypeError('A scoped customer-intake reader is required.');
  }
  const id = encodeURIComponent(clientId);
  const resources = [
    { key: 'properties', path: `/v1/properties?clientId=${id}&status=active&limit=100`, scoped: true },
    { key: 'policyholders', path: `/v1/clients/${id}/policyholders?status=active&limit=100`, scoped: true },
    { key: 'policies', path: `/v1/policies?clientId=${id}&status=active&limit=100`, scoped: true },
    { key: 'mortgages', path: `/v1/clients/${id}/mortgages?status=active&limit=100`, scoped: false },
    { key: 'claims', path: `/v1/claims?clientId=${id}&limit=100`, scoped: true },
  ];
  const records = { profile: { status: 'ready', count: 1 } };
  await Promise.all(resources.map(async ({ key, path, scoped }) => {
    if (!canAccess(key)) { records[key] = { status: 'restricted' }; return; }
    try {
      const count = await countRelationPages({ request, path, clientId, scoped, belongsToClient, isCurrent });
      if (count === null) return;
      records[key] = { status: 'ready', count };
    } catch (error) {
      records[key] = { status: error?.status === 403 || error?.status === 404 ? 'restricted' : 'error', message: error?.status === 403 || error?.status === 404 ? '' : String(error?.message || 'No se pudo consultar la relación.') };
    }
  }));
  return records;
}

/** Create a privacy-minimized progress model from already scope-validated API counts. */
export function deriveCustomerIntakeProgress(snapshot = {}) {
  const steps = [
    recordStep({ id: 'profile', label: 'Perfil del cliente', tab: 'profile', required: true, record: snapshot.profile }),
    recordStep({ id: 'property', label: 'Propiedad', tab: 'properties', required: true, record: snapshot.properties }),
    recordStep({ id: 'policyholder', label: 'Policyholder', tab: 'profile', required: true, record: snapshot.policyholders }),
    recordStep({ id: 'policy', label: 'Póliza', tab: 'policies', required: false, record: snapshot.policies }),
    recordStep({ id: 'mortgage', label: 'Hipoteca', tab: 'mortgages', required: false, record: snapshot.mortgages }),
    recordStep({ id: 'claim', label: 'Claim', tab: 'claims', required: true, record: snapshot.claims }),
  ];
  const required = steps.filter((step) => REQUIRED_STEPS.includes(step.id));
  const completedRequired = required.filter((step) => step.status === 'complete').length;
  const optionalComplete = steps.filter((step) => !step.required && step.status === 'complete').length;
  const byId = Object.fromEntries(steps.map((step) => [step.id, step]));
  return Object.freeze({
    steps: Object.freeze(steps.map((step) => Object.freeze(step))),
    completedRequired,
    requiredTotal: required.length,
    percent: Math.round((completedRequired / required.length) * 100),
    optionalComplete,
    optionalTotal: steps.filter((step) => !step.required).length,
    readyToCreateClaim: byId.property.status === 'complete' && byId.policyholder.status === 'complete',
    nextRequiredStep: required.find((step) => step.status === 'needs_action')?.id || null,
  });
}
