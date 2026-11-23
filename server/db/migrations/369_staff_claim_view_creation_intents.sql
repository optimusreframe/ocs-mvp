BEGIN;
-- Spent opaque nonce only. No view name, query, configuration or body.
CREATE TABLE staff_claim_view_creation_cancellations (
  id uuid NOT NULL UNIQUE,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  owner_membership_id uuid NOT NULL,
  owner_actor_id uuid NOT NULL,
  key_hash char(64) NOT NULL CHECK (key_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (agency_id,owner_membership_id,key_hash),
  FOREIGN KEY (agency_id,owner_membership_id) REFERENCES memberships(agency_id,id),
  FOREIGN KEY (agency_id,owner_actor_id) REFERENCES memberships(agency_id,user_id)
);
ALTER TABLE staff_claim_view_creation_cancellations ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_claim_view_creation_cancellations FORCE ROW LEVEL SECURITY;
CREATE POLICY personal_membership_scope ON staff_claim_view_creation_cancellations
  USING (agency_id=app_current_agency() AND owner_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM memberships m JOIN agencies a ON a.id=m.agency_id
      LEFT JOIN agency_role_capabilities rc ON rc.agency_id=m.agency_id AND rc.role=m.role
      WHERE m.agency_id=staff_claim_view_creation_cancellations.agency_id AND m.id=staff_claim_view_creation_cancellations.owner_membership_id
        AND m.user_id=staff_claim_view_creation_cancellations.owner_actor_id AND m.status='active' AND a.status='active'
        AND (m.role='agency_admin' OR 'claims.read'=ANY(rc.capabilities))))
  WITH CHECK (agency_id=app_current_agency() AND owner_actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM memberships m JOIN agencies a ON a.id=m.agency_id
      LEFT JOIN agency_role_capabilities rc ON rc.agency_id=m.agency_id AND rc.role=m.role
      WHERE m.agency_id=staff_claim_view_creation_cancellations.agency_id AND m.id=staff_claim_view_creation_cancellations.owner_membership_id
        AND m.user_id=staff_claim_view_creation_cancellations.owner_actor_id AND m.status='active' AND a.status='active'
        AND (m.role='agency_admin' OR 'claims.read'=ANY(rc.capabilities))));
GRANT SELECT,INSERT ON staff_claim_view_creation_cancellations TO ocs_app;
REVOKE UPDATE,DELETE ON staff_claim_view_creation_cancellations FROM PUBLIC,ocs_app;

ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_view_intent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='staff_claim_view.creation_intent_cancelled'
   OR public.ocs_audit_type_before_view_intent(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_view_intent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='staff_claim_view.creation_intent_cancelled'
   THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_view_intent(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_view_intent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='staff_claim_view.creation_intent_cancelled'
   THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_view_intent(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_view_intent(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_view_intent(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_view_intent(text,jsonb) FROM PUBLIC;
COMMIT;
