BEGIN;
-- Payload-free original spent nonces; no actor FK, response body or independent purge clock.
CREATE TABLE mitigation_partner_write_intents (
 id uuid NOT NULL UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('create','update')),
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 target_id uuid,
 expected_version integer,
 state text NOT NULL CHECK(state IN ('committed','cancelled')),
 request_hash char(64),
 record_id uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,kind,key_hash),
 CHECK((kind='create' AND target_id IS NULL AND expected_version IS NULL) OR(kind='update' AND target_id IS NOT NULL AND expected_version IS NOT NULL AND expected_version>0)),
 CHECK((state='committed' AND request_hash IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$' AND record_id IS NOT NULL) OR(state='cancelled' AND request_hash IS NULL AND record_id IS NULL)),
 CHECK(state<>'committed' OR kind='create' OR record_id=target_id)
);
ALTER TABLE mitigation_partner_write_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE mitigation_partner_write_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY mitigation_partner_intent_actor ON mitigation_partner_write_intents USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid) WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON mitigation_partner_write_intents TO ocs_app;
REVOKE UPDATE,DELETE ON mitigation_partner_write_intents FROM PUBLIC,ocs_app;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_mitigation_partner_intent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='agency.mitigation_partner.command_fenced' OR public.ocs_audit_type_before_mitigation_partner_intent(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_mitigation_partner_intent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='agency.mitigation_partner.command_fenced' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_mitigation_partner_intent(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_mitigation_partner_intent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='agency.mitigation_partner.command_fenced' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_mitigation_partner_intent(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_mitigation_partner_intent(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_mitigation_partner_intent(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_mitigation_partner_intent(text,jsonb) FROM PUBLIC;
COMMENT ON TABLE mitigation_partner_write_intents IS 'Actor-owned spent directory nonces and future fences; agency_configuration. No independent TTL/purge. Names and snapshots are never stored. Historical purged legacy commands cannot be reconstructed.';
COMMIT;
