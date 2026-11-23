BEGIN;

ALTER TABLE agency_role_capabilities
  DROP CONSTRAINT agency_role_capabilities_capabilities_check;

ALTER TABLE agency_role_capabilities
  ADD CONSTRAINT agency_role_capabilities_capabilities_check
  CHECK (capabilities <@ ARRAY[
    'clients.read','clients.write','claims.read','claims.write','claims.assign','claims.reopen',
    'tasks.read','tasks.write','calendar.read','calendar.write','notes.read','notes.write',
    'documents.read','documents.write','documents.publish','documents.extract','documents.review_extraction',
    'portal_requests.read','portal_requests.write','mitigation_requests.read','mitigation_requests.write',
    'mitigation_shares.manage','approvals.read','approvals.write','approvals.decide','activity.read','automations.manage',
    'workflows.manage','workflows.publish','documents.templates.manage','finance.read','finance.reconcile',
    'support.tickets.read','support.tickets.write','support.tickets.assign'
  ]::text[]);

COMMIT;
