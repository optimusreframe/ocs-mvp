BEGIN;
-- Spent Claim command keys and future fences; only opaque refs and required authority flag. No reason, stage, assignment or form fields.
-- Owner membership is retained as an opaque binding; current authority is rechecked in API transactions.
CREATE TABLE claim_command_write_intents (
 id uuid NOT NULL UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 owner_membership_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('assign','transition')),
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 claim_id uuid NOT NULL,
 client_id uuid NOT NULL,
 expected_version integer NOT NULL CHECK(expected_version>0),
 requires_reopen boolean NOT NULL,
 CHECK(kind='transition' OR requires_reopen=false),
 state text NOT NULL CHECK(state IN ('committed','cancelled')),
 request_hash char(64),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,kind,key_hash),
 CHECK((state='committed' AND request_hash IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$')
    OR(state='cancelled' AND request_hash IS NULL))
);
ALTER TABLE claim_command_write_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_command_write_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY claim_command_write_intent_actor ON claim_command_write_intents
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON claim_command_write_intents TO ocs_app;
REVOKE UPDATE,DELETE ON claim_command_write_intents FROM PUBLIC,ocs_app;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_claim_command_write_intent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='claim.command_intent_cancelled' OR public.ocs_audit_type_before_claim_command_write_intent(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_claim_command_write_intent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='claim.command_intent_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_claim_command_write_intent(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_claim_command_write_intent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='claim.command_intent_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_claim_command_write_intent(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_claim_command_write_intent(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_claim_command_write_intent(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_claim_command_write_intent(text,jsonb) FROM PUBLIC;
COMMIT;
