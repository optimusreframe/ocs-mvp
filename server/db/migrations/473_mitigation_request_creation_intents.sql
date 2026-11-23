BEGIN;
-- External identity/Partner-owned spent creation nonce or future fence. No request content or raw nonce.
CREATE TABLE mitigation_request_creation_intents (
 id uuid NOT NULL UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 partner_id uuid NOT NULL,
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 claim_id uuid NOT NULL,
 request_id uuid,
 state text NOT NULL CHECK(state IN('committed','cancelled')),
 request_hash char(64),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,key_hash),
 CHECK((state='committed' AND request_id IS NOT NULL AND request_hash IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$') OR(state='cancelled' AND request_id IS NULL AND request_hash IS NULL))
);
ALTER TABLE mitigation_request_creation_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE mitigation_request_creation_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY mitigation_request_creation_owner ON mitigation_request_creation_intents
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON mitigation_request_creation_intents TO ocs_app;
REVOKE UPDATE,DELETE ON mitigation_request_creation_intents FROM PUBLIC,ocs_app;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_mitigation_creation;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='mitigation_request.creation_fenced' OR public.ocs_audit_type_before_mitigation_creation(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_mitigation_creation;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='mitigation_request.creation_fenced' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_mitigation_creation(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_mitigation_creation;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='mitigation_request.creation_fenced' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_mitigation_creation(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_mitigation_creation(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_mitigation_creation(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_mitigation_creation(text,jsonb) FROM PUBLIC;
COMMENT ON TABLE mitigation_request_creation_intents IS 'Immutable external identity/Partner/Claim original creation nonces and future fences; mitigation_request class. No independent TTL/purge. Already-purged legacy creation remains unknown.';
COMMIT;
