BEGIN;
-- Actor-owned future fences, never payload or cancellation of a committed Document.
CREATE TABLE claim_template_artifact_cancellations (
 id uuid NOT NULL UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 claim_id uuid NOT NULL,
 template_id uuid NOT NULL,
 expected_template_version integer NOT NULL CHECK(expected_template_version>0),
 expected_claim_version integer CHECK(expected_claim_version IS NULL OR expected_claim_version>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,key_hash)
);
ALTER TABLE claim_template_artifact_cancellations ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_template_artifact_cancellations FORCE ROW LEVEL SECURITY;
CREATE POLICY claim_template_artifact_cancellation_actor ON claim_template_artifact_cancellations
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON claim_template_artifact_cancellations TO ocs_app;
REVOKE UPDATE,DELETE ON claim_template_artifact_cancellations FROM PUBLIC,ocs_app;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_claim_template_intent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='document.template_artifact.creation_intent_cancelled' OR public.ocs_audit_type_before_claim_template_intent(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_claim_template_intent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='document.template_artifact.creation_intent_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_claim_template_intent(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_claim_template_intent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='document.template_artifact.creation_intent_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_claim_template_intent(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_claim_template_intent(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_claim_template_intent(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_claim_template_intent(text,jsonb) FROM PUBLIC;
COMMIT;
