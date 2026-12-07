import { requestJson } from './staff-read-transport.js';

export function validateCapabilities(body) {
  if (!body || !Array.isArray(body.capabilities) || body.capabilities.length > 100
    || !body.capabilities.every((capability) => typeof capability === 'string' && /^[a-z][a-z0-9_.]{1,79}$/.test(capability))) {
    throw new Error('La respuesta de permisos no pasó la validación del cliente.');
  }
  return Object.freeze([...new Set(body.capabilities)]);
}

export function validateAccessPolicy(body) {
  const p = body?.accessPolicy;
  if (!p || !['assigned_or_created', 'agency_wide'].includes(p.clientScope)
    || !['assigned_or_created', 'agency_wide'].includes(p.claimScope)
    || !['assigned_or_created', 'agency_wide'].includes(p.taskScope)
    || !['visible', 'hidden'].includes(p.clientContactVisibility)
    || !['visible', 'hidden'].includes(p.mortgageVisibility)
    || !['standard_only', 'all'].includes(p.documentAccess)
    || !['standard_only', 'all'].includes(p.noteAccess)) throw new Error('La política de acceso no pasó la validación del cliente.');
  return Object.freeze({ ...p });
}

export async function readStaffCapabilitiesSnapshot(fetchImpl, agencyId, signal) {
  const body = await requestJson(fetchImpl, agencyId, '/v1/agency/my-capabilities', {}, signal);
  const capabilities = validateCapabilities(body);
  const accessPolicy = validateAccessPolicy(body);
  if (typeof body.role !== 'string' || !/^[a-z][a-z_]{1,79}$/.test(body.role)) {
    throw new Error('La identidad del permiso no pasó la validación del cliente.');
  }
  if (!Number.isSafeInteger(body.accessPolicyVersion) || body.accessPolicyVersion < 0) {
    throw new Error('La política de acceso no pasó la validación del cliente.');
  }
  return Object.freeze({ role: body.role, capabilities, accessPolicy, accessPolicyVersion: body.accessPolicyVersion });
}
