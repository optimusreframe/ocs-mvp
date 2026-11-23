const freezeCapabilities = (roles) => Object.freeze(Object.fromEntries(
  Object.entries(roles).map(([role, capabilities]) => [role, Object.freeze([...capabilities])]),
));

/** Default least-privilege capability sets used by new agency roles and the local demo. */
export const DEFAULT_ROLE_CAPABILITIES = freezeCapabilities({
  agency_admin: [
    'agency.access.manage', 'clients.read', 'clients.write', 'claims.read', 'claims.write', 'claims.assign', 'claims.reopen',
    'tasks.read', 'tasks.write', 'tasks.reopen', 'calendar.read', 'calendar.write', 'notes.read', 'notes.write',
    'documents.read', 'documents.write', 'documents.publish', 'documents.extract', 'documents.review_extraction',
    'support.tickets.read', 'support.tickets.write', 'support.tickets.assign',
    'portal_requests.read', 'portal_requests.write', 'mitigation_requests.read', 'mitigation_requests.write',
    'mitigation_shares.manage', 'approvals.read', 'approvals.write', 'approvals.decide', 'automations.manage', 'workflows.manage', 'workflows.publish', 'documents.templates.manage', 'activity.read', 'audit.read_all', 'finance.read', 'finance.reconcile',
  ],
  adjuster: [
    'clients.read', 'clients.write', 'claims.read', 'claims.write', 'claims.assign', 'tasks.read', 'tasks.write',
    'calendar.read', 'calendar.write', 'notes.read', 'notes.write', 'documents.read', 'documents.write',
    'documents.extract', 'support.tickets.read', 'support.tickets.write', 'support.tickets.assign', 'approvals.read', 'approvals.write', 'activity.read',
  ],
  assistant: [
    'clients.read', 'clients.write', 'claims.read', 'claims.write', 'tasks.read', 'tasks.write', 'calendar.read',
    'calendar.write', 'notes.read', 'notes.write', 'documents.read', 'documents.write', 'approvals.read',
    'support.tickets.read', 'support.tickets.write', 'approvals.write', 'activity.read',
  ],
  accounting: ['clients.read', 'finance.read', 'finance.reconcile'],
});

/** Capabilities that an agency admin may delegate to agency roles. */
export const CONFIGURABLE_ROLE_CAPABILITIES = Object.freeze([
  'clients.read', 'clients.write', 'claims.read', 'claims.write', 'claims.assign', 'claims.reopen', 'tasks.read', 'tasks.write', 'tasks.reopen',
  'calendar.read', 'calendar.write', 'notes.read', 'notes.write', 'documents.read', 'documents.write',
  'documents.publish', 'documents.extract', 'documents.review_extraction', 'support.tickets.read', 'support.tickets.write', 'support.tickets.assign', 'portal_requests.read', 'portal_requests.write',
  'mitigation_requests.read', 'mitigation_requests.write', 'mitigation_shares.manage', 'finance.read', 'finance.reconcile', 'approvals.read',
  'approvals.write', 'automations.manage', 'workflows.manage', 'workflows.publish', 'documents.templates.manage', 'activity.read',
]);
