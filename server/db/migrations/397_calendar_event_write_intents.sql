BEGIN;
-- Command outcomes survive response expiry and event erasure. Only opaque refs/hashes.
CREATE TABLE calendar_event_write_intents (
 id uuid NOT NULL UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('update','cancel')),
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 event_id uuid NOT NULL,
 claim_id uuid,
 applied_claim_id uuid,
 expected_version integer NOT NULL CHECK(expected_version>0),
 state text NOT NULL CHECK(state IN ('committed','cancelled')),
 request_hash char(64),
 record_id uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,kind,key_hash),
 CHECK((state='committed' AND request_hash IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$' AND record_id IS NOT NULL AND record_id=event_id)
    OR(state='cancelled' AND request_hash IS NULL AND record_id IS NULL AND applied_claim_id IS NULL))
);
ALTER TABLE calendar_event_write_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_event_write_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY calendar_write_intent_actor ON calendar_event_write_intents
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON calendar_event_write_intents TO ocs_app;
REVOKE UPDATE,DELETE ON calendar_event_write_intents FROM PUBLIC,ocs_app;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_calendar_command;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='calendar_event.write_intent_cancelled' OR public.ocs_audit_type_before_calendar_command(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_calendar_command;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='calendar_event.write_intent_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_calendar_command(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_calendar_command;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='calendar_event.write_intent_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_calendar_command(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_calendar_command(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_calendar_command(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_calendar_command(text,jsonb) FROM PUBLIC;
COMMIT;
