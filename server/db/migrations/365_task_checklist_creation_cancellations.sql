BEGIN;

CREATE TABLE task_checklist_creation_cancellations (
  id uuid NOT NULL UNIQUE,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  actor_id uuid NOT NULL,
  task_id uuid NOT NULL,
  key_hash char(64) NOT NULL CHECK (key_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,actor_id,key_hash)
);
ALTER TABLE task_checklist_creation_cancellations ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_checklist_creation_cancellations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON task_checklist_creation_cancellations
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT ON task_checklist_creation_cancellations TO ocs_app;
REVOKE UPDATE,DELETE ON task_checklist_creation_cancellations FROM PUBLIC,ocs_app;

-- A cancellation audit has no payload. Preserve every previously reviewed guard.
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_event_type_reviewed_before_checklist_intent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type='task.checklist_creation_intent_cancelled' OR public.ocs_audit_event_type_reviewed_before_checklist_intent(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_safe_before_checklist_intent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='task.checklist_creation_intent_cancelled' THEN p_changes='{}'::jsonb
    ELSE public.ocs_audit_shape_safe_before_checklist_intent(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_safe_before_checklist_intent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='task.checklist_creation_intent_cancelled' THEN p_changes='{}'::jsonb
    ELSE public.ocs_audit_changes_safe_before_checklist_intent(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_event_type_reviewed_before_checklist_intent(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_safe_before_checklist_intent(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_safe_before_checklist_intent(text,jsonb) FROM PUBLIC;
COMMIT;
