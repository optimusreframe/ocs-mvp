import { CONFIGURABLE_ROLE_CAPABILITIES } from '../packages/ocs-domain/src/authorization.js';

const capabilityLabels = Object.freeze({
  'clients.read': 'Ver clientes',
  'clients.write': 'Crear/editar clientes',
  'claims.read': 'Ver claims',
  'claims.write': 'Crear/editar claims',
  'claims.assign': 'Asignar claims',
  'claims.reopen': 'Reabrir claims cerrados',
  'tasks.read': 'Ver tareas',
  'tasks.write': 'Crear/editar tareas',
  'tasks.reopen': 'Reabrir tareas completadas',
  'calendar.read': 'Ver calendario',
  'calendar.write': 'Crear/editar calendario',
  'notes.read': 'Ver notas internas',
  'notes.write': 'Crear/editar notas',
  'documents.read': 'Ver documentos',
  'documents.write': 'Crear/editar documentos',
  'documents.publish': 'Publicar documentos en el portal',
  'documents.extract': 'Crear borradores de extracción de póliza',
  'documents.review_extraction': 'Revisar borradores de extracción de póliza',
  'support.tickets.read': 'Ver tickets internos de soporte',
  'support.tickets.write': 'Crear y editar tickets internos de soporte',
  'support.tickets.assign': 'Asignar responsables de soporte',
  'portal_requests.read': 'Leer solicitudes del portal',
  'portal_requests.write': 'Responder solicitudes del portal',
  'mitigation_requests.read': 'Leer solicitudes de Mitigation',
  'mitigation_requests.write': 'Responder solicitudes de Mitigation',
  'mitigation_shares.manage': 'Administrar acceso de partners Mitigation',
  'approvals.read': 'Ver propuestas',
  'approvals.write': 'Crear propuestas',
  'automations.manage': 'Administrar reglas de automatización',
  'workflows.manage': 'Administrar borradores de workflows',
  'workflows.publish': 'Publicar versiones de workflow',
  'documents.templates.manage': 'Administrar templates documentales',
  'activity.read': 'Ver actividad',
  'finance.read': 'Ver mirror financiero sintético',
  'finance.reconcile': 'Anotar y asociar conciliaciones localmente',
});

const configurable = new Set(CONFIGURABLE_ROLE_CAPABILITIES);
const missing = CONFIGURABLE_ROLE_CAPABILITIES.filter((capability) => !capabilityLabels[capability]);
const extra = Object.keys(capabilityLabels).filter((capability) => !configurable.has(capability));
if (missing.length || extra.length) {
  throw new Error(`Role capability labels out of sync (missing: ${missing.join(', ') || 'none'}; extra: ${extra.join(', ') || 'none'}).`);
}

export const localCapabilityLabels = Object.freeze(CONFIGURABLE_ROLE_CAPABILITIES.map((capability) =>
  Object.freeze([capability, capabilityLabels[capability]])));
