BEGIN;
-- Original spent share nonces and future fences. No sections, expiry, names or response payload.
-- Opaque actor/member/parent references outlive removals; current API authority is always rechecked.
CREATE TABLE mitigation_share_write_intents (
 id uuid NOT NULL UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 owner_membership_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('create','update')),
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 claim_id uuid NOT NULL,
 partner_id uuid NOT NULL,
 expected_version integer,
 state text NOT NULL CHECK(state IN ('committed','cancelled')),
 request_hash char(64),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,kind,key_hash),
 CHECK((kind='create' AND expected_version IS NULL) OR(kind='update' AND expected_version IS NOT NULL AND expected_version>0)),
 CHECK((state='committed' AND request_hash IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$')
    OR(state='cancelled' AND request_hash IS NULL))
);
ALTER TABLE mitigation_share_write_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE mitigation_share_write_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY mitigation_share_intent_actor ON mitigation_share_write_intents
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON mitigation_share_write_intents TO ocs_app;
REVOKE UPDATE,DELETE ON mitigation_share_write_intents FROM PUBLIC,ocs_app;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_mitigation_share_intent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='mitigation_share.command_fenced' OR public.ocs_audit_type_before_mitigation_share_intent(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_mitigation_share_intent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='mitigation_share.command_fenced' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_mitigation_share_intent(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_mitigation_share_intent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='mitigation_share.command_fenced' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_mitigation_share_intent(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_mitigation_share_intent(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_mitigation_share_intent(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_mitigation_share_intent(text,jsonb) FROM PUBLIC;
COMMENT ON TABLE mitigation_share_write_intents IS 'Actor/member-owned immutable claim/partner spent nonces and future fences; mitigation_share_record class. No independent TTL/purge. Historical purged legacy responses cannot be reconstructed.';
COMMIT;
