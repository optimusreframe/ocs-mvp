export const DEMO_ROLE_KEYS = Object.freeze(['Adjuster', 'Assistant', 'Admin', 'Accounting', 'Customer', 'Mitigation', 'Superadmin']);
export const DEMO_ROUTE_KEYS = Object.freeze([
  'create-agency', 'dashboard', 'claims', 'claim', 'workflows', 'tasks', 'email', 'approvals',
  'documents', 'ai', 'portal', 'mitigation', 'accounting', 'templates', 'calendar', 'reports',
  'import', 'integrations', 'customdata', 'automations', 'signatures', 'admin', 'readiness', 'superadmin',
  'customer', 'phone', 'viewer', 'offline', 'backups', 'access', 'support',
]);
const knownRoles = new Set(DEMO_ROLE_KEYS);
const knownRoutes = new Set(DEMO_ROUTE_KEYS);
export const DEMO_ROUTE_GROUPS = Object.freeze({
  agencyWorkspace: Object.freeze([
    'create-agency', 'dashboard', 'claims', 'claim', 'workflows', 'tasks', 'email', 'approvals',
    'documents', 'ai', 'portal', 'mitigation', 'accounting', 'templates', 'calendar', 'reports',
    'integrations', 'customdata', 'automations', 'signatures', 'customer', 'phone', 'viewer', 'support',
  ]),
  agencyAdmin: Object.freeze(['admin', 'readiness', 'import', 'offline', 'backups', 'access']),
  platformAdmin: Object.freeze(['superadmin']),
  customer: Object.freeze(['portal']),
  mitigationPartner: Object.freeze(['mitigation']),
  accounting: Object.freeze(['accounting']),
});
const agencyWorkspaceRoutes = new Set(DEMO_ROUTE_GROUPS.agencyWorkspace);
const agencyAdminRoutes = new Set(DEMO_ROUTE_GROUPS.agencyAdmin);

export function demoRouteAccessDecision(route, role) {
  if (!knownRoles.has(role) || !knownRoutes.has(route)) return 'denied';
  if (role === 'Customer') return route === 'portal' ? 'allowed' : 'denied';
  if (role === 'Mitigation') return route === 'mitigation' ? 'allowed' : 'denied';
  if (role === 'Accounting') return route === 'accounting' ? 'allowed' : 'denied';
  if (role === 'Superadmin') return DEMO_ROUTE_GROUPS.platformAdmin.includes(route) ? 'allowed' : 'denied';
  if (agencyAdminRoutes.has(route)) return role === 'Admin' ? 'allowed' : 'denied';
  if (agencyWorkspaceRoutes.has(route)) return ['Admin', 'Adjuster', 'Assistant'].includes(role) ? 'allowed' : 'denied';
  return 'denied';
}

export function canManageDemoIntegrationSettings(role) {
  return role === 'Admin';
}

export function canManageDemoWorkflowSettings(role, capabilities) {
  if (Array.isArray(capabilities)) return capabilities.includes('workflows.manage');
  return role === 'Admin';
}

export function canManageDemoAutomationSettings(role, capabilities) {
  if (Array.isArray(capabilities)) return capabilities.includes('automations.manage');
  return role === 'Admin';
}

export function demoRouteAccessMessage(route, role) {
  if (role === 'Customer') return 'Esta perspectiva demo solo permite navegar el portal del cliente.';
  if (role === 'Mitigation') return 'Esta perspectiva demo solo permite navegar el portal del partner.';
  if (role === 'Accounting') return 'Esta perspectiva demo solo permite el mirror financiero y las anotaciones de conciliación autorizadas.';
  if (route === 'admin') return 'La configuración de agencia está reservada para Admin en esta demo.';
  if (route === 'readiness') return 'Readiness y operaciones están reservadas para Admin en esta demo.';
  if (route === 'superadmin') return 'La administración de plataforma está reservada para Superadmin en esta demo.';
  if (route === 'import') return 'El centro de importación está reservado para Admin en esta demo.';
  if (route === 'offline') return 'La configuración offline de la agencia está reservada para Admin en esta demo.';
  if (route === 'backups') return 'Backups y retención están reservados para Admin en esta demo.';
  if (route === 'access') return 'El acceso temporal se solicita desde la administración de agencia en esta demo.';
  return 'La ruta solicitada no está disponible en esta demo.';
}
