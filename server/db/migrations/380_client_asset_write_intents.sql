BEGIN;
-- Minimal actor-owned nonce facts; no payload or parent FKs, so spent keys survive erasure.
CREATE TABLE property_write_intents (
 id uuid NOT NULL UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),actor_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('create','update')),key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 client_id uuid NOT NULL,target_id uuid,expected_version integer,property_id uuid,
 state text NOT NULL CHECK(state IN ('committed','cancelled')),request_hash char(64),record_id uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(agency_id,actor_id,kind,key_hash),
 CHECK((kind='create' AND target_id IS NULL AND expected_version IS NULL) OR (kind='update' AND target_id IS NOT NULL AND expected_version IS NOT NULL AND expected_version>0)),
 CHECK((state='committed' AND request_hash IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$' AND record_id IS NOT NULL) OR (state='cancelled' AND request_hash IS NULL AND record_id IS NULL)),
 CHECK(kind<>'update' OR state<>'committed' OR record_id=target_id),
 CHECK(property_id IS NULL)
);
ALTER TABLE property_write_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE property_write_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY property_write_intent_actor ON property_write_intents
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON property_write_intents TO ocs_app;
REVOKE UPDATE,DELETE ON property_write_intents FROM PUBLIC,ocs_app;
CREATE TABLE policy_write_intents (
 id uuid NOT NULL UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),actor_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('create','update')),key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 client_id uuid NOT NULL,target_id uuid,expected_version integer,property_id uuid,
 state text NOT NULL CHECK(state IN ('committed','cancelled')),request_hash char(64),record_id uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(agency_id,actor_id,kind,key_hash),
 CHECK((kind='create' AND target_id IS NULL AND expected_version IS NULL) OR (kind='update' AND target_id IS NOT NULL AND expected_version IS NOT NULL AND expected_version>0)),
 CHECK((state='committed' AND request_hash IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$' AND record_id IS NOT NULL) OR (state='cancelled' AND request_hash IS NULL AND record_id IS NULL)),
 CHECK(kind<>'update' OR state<>'committed' OR record_id=target_id),
 CHECK(state<>'committed' OR property_id IS NOT NULL)
);
ALTER TABLE policy_write_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_write_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY policy_write_intent_actor ON policy_write_intents
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON policy_write_intents TO ocs_app;
REVOKE UPDATE,DELETE ON policy_write_intents FROM PUBLIC,ocs_app;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_client_asset_intent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='client_asset.write_intent_cancelled' OR public.ocs_audit_type_before_client_asset_intent(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_client_asset_intent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='client_asset.write_intent_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_client_asset_intent(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_client_asset_intent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='client_asset.write_intent_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_client_asset_intent(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_client_asset_intent(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_client_asset_intent(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_client_asset_intent(text,jsonb) FROM PUBLIC;
COMMIT;
