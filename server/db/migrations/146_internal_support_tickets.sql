BEGIN;

CREATE TABLE agency_support_tickets (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  claim_id uuid,
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 160),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 4000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','waiting_agency','waiting_customer','resolved','closed')),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  owner_membership_id uuid,
  created_by uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id),
  FOREIGN KEY (agency_id,claim_id) REFERENCES claims(agency_id,id),
  FOREIGN KEY (agency_id,owner_membership_id) REFERENCES memberships(agency_id,id)
);
CREATE INDEX agency_support_tickets_queue_idx ON agency_support_tickets(agency_id,status,updated_at DESC,id DESC);
ALTER TABLE agency_support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_support_tickets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_support_tickets
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE ON agency_support_tickets TO ocs_app;

ALTER TABLE agency_role_capabilities DROP CONSTRAINT agency_role_capabilities_capabilities_check;
ALTER TABLE agency_role_capabilities ADD CONSTRAINT agency_role_capabilities_capabilities_check
  CHECK (capabilities <@ ARRAY[
    'clients.read','clients.write','claims.read','claims.write','claims.assign','claims.reopen',
    'tasks.read','tasks.write','calendar.read','calendar.write','notes.read','notes.write',
    'documents.read','documents.write','documents.publish','documents.extract','documents.review_extraction',
    'portal_requests.read','portal_requests.write','mitigation_requests.read','mitigation_requests.write',
    'mitigation_shares.manage','approvals.read','approvals.write','activity.read','automations.manage',
    'workflows.manage','workflows.publish','documents.templates.manage','finance.read','finance.reconcile',
    'support.tickets.read','support.tickets.write','support.tickets.assign'
  ]::text[]);
UPDATE agency_role_capabilities SET capabilities=array_append(capabilities,'support.tickets.read') WHERE role IN ('adjuster','assistant') AND NOT ('support.tickets.read'=ANY(capabilities));
UPDATE agency_role_capabilities SET capabilities=array_append(capabilities,'support.tickets.write') WHERE role IN ('adjuster','assistant') AND NOT ('support.tickets.write'=ANY(capabilities));
UPDATE agency_role_capabilities SET capabilities=array_append(capabilities,'support.tickets.assign') WHERE role='adjuster' AND NOT ('support.tickets.assign'=ANY(capabilities));
UPDATE agency_role_capabilities SET capabilities=array_append(capabilities,'support.tickets.read') WHERE role='accounting' AND 'tasks.read'=ANY(capabilities) AND NOT ('support.tickets.read'=ANY(capabilities));

CREATE FUNCTION ocs_audit_support_ticket_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE actual_keys text[];
BEGIN
  IF p_event_type NOT IN ('support_ticket.created','support_ticket.updated','support_ticket.assigned') THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[]) INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  CASE p_event_type
    WHEN 'support_ticket.created' THEN RETURN actual_keys=ARRAY['priority','status']::text[];
    WHEN 'support_ticket.updated' THEN RETURN actual_keys=ARRAY['changedFields','status']::text[];
    WHEN 'support_ticket.assigned' THEN RETURN actual_keys=ARRAY['assigned']::text[];
    ELSE RETURN false;
  END CASE;
END $$;
CREATE OR REPLACE FUNCTION ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT p_event_type IS NOT NULL AND jsonb_typeof(p_changes)='object'
    AND ocs_audit_json_value_is_safe(p_event_type,p_changes,0)
    AND ocs_audit_event_type_is_reviewed(p_event_type)
    AND ocs_audit_event_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_claim_transition_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_approval_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_document_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_access_policy_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_configuration_custom_field_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_workflow_automation_template_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_core_entity_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_import_finance_portal_communications_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_claim_note_dynamic_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_portal_integrity_failure_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_support_ticket_shape_is_safe(p_event_type,p_changes)
$$;
REVOKE ALL ON FUNCTION ocs_audit_support_ticket_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;

ALTER FUNCTION ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_event_type_is_reviewed_before_support_tickets;
CREATE FUNCTION ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type IN ('support_ticket.created','support_ticket.updated','support_ticket.assigned')
   OR public.ocs_audit_event_type_is_reviewed_before_support_tickets(p_event_type)
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;

COMMIT;
