BEGIN;
-- Minimal immutable activation outcomes; no graph, body or raw nonce.
-- No actor/target/version FK: erasure does not make spent nonces reusable.
CREATE TABLE workflow_activation_write_intents (
 id uuid NOT NULL UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('publish','rollback')),
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 target_id uuid NOT NULL,
 expected_version integer NOT NULL CHECK(expected_version>0),
 target_version integer,
 state text NOT NULL CHECK(state IN ('committed','cancelled')),
 request_hash char(64),
 workflow_id uuid,
 workflow_version integer,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,kind,key_hash),
 CHECK((kind='publish' AND target_version IS NULL) OR(kind='rollback' AND target_version IS NOT NULL AND target_version>0 AND target_version<expected_version)),
 CHECK((state='committed' AND request_hash IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$' AND workflow_id IS NOT NULL AND workflow_version IS NOT NULL AND workflow_version>0)
    OR(state='cancelled' AND request_hash IS NULL AND workflow_id IS NULL AND workflow_version IS NULL)),
 CHECK(state<>'committed' OR kind='publish' OR(workflow_id=target_id AND workflow_version>expected_version))
);
ALTER TABLE workflow_activation_write_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE workflow_activation_write_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY workflow_activation_write_intent_actor ON workflow_activation_write_intents
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON workflow_activation_write_intents TO ocs_app;
REVOKE UPDATE,DELETE ON workflow_activation_write_intents FROM PUBLIC,ocs_app;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_workflow_activation_intent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='agency.workflow.activation_intent_cancelled' OR public.ocs_audit_type_before_workflow_activation_intent(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_workflow_activation_intent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='agency.workflow.activation_intent_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_workflow_activation_intent(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_workflow_activation_intent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='agency.workflow.activation_intent_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_workflow_activation_intent(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_workflow_activation_intent(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_workflow_activation_intent(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_workflow_activation_intent(text,jsonb) FROM PUBLIC;
COMMIT;
