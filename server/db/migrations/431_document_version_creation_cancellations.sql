BEGIN;

CREATE TABLE document_version_creation_cancellations (
  id uuid NOT NULL UNIQUE,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  actor_id uuid NOT NULL,
  claim_id uuid NOT NULL,
  document_id uuid NOT NULL,
  key_hash char(64) NOT NULL CHECK (key_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,actor_id,key_hash)
);
ALTER TABLE document_version_creation_cancellations ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_version_creation_cancellations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON document_version_creation_cancellations
  USING (agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid) WITH CHECK (agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON document_version_creation_cancellations TO ocs_app;
REVOKE UPDATE,DELETE ON document_version_creation_cancellations FROM PUBLIC,ocs_app;

-- Actor-scoped spent intent identity survives target erasure; no target/actor FK or new purge period.
CREATE FUNCTION guard_document_version_creation_cancellation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN RAISE EXCEPTION 'Document version cancellations are immutable' USING ERRCODE='42501'; END $$;
REVOKE ALL ON FUNCTION guard_document_version_creation_cancellation() FROM PUBLIC,ocs_app,ocs_scanner;
CREATE TRIGGER document_version_creation_cancellation_immutable BEFORE UPDATE OR DELETE ON document_version_creation_cancellations FOR EACH ROW EXECUTE FUNCTION guard_document_version_creation_cancellation();

-- A cancellation audit has no payload. Preserve every previously reviewed guard.
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_event_type_reviewed_before_document_version_intent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type='document.version_creation_intent_cancelled' OR public.ocs_audit_event_type_reviewed_before_document_version_intent(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_safe_before_document_version_intent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='document.version_creation_intent_cancelled' THEN p_changes='{}'::jsonb
    ELSE public.ocs_audit_shape_safe_before_document_version_intent(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_safe_before_document_version_intent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='document.version_creation_intent_cancelled' THEN p_changes='{}'::jsonb
    ELSE public.ocs_audit_changes_safe_before_document_version_intent(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_event_type_reviewed_before_document_version_intent(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_safe_before_document_version_intent(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_safe_before_document_version_intent(text,jsonb) FROM PUBLIC;
COMMIT;
