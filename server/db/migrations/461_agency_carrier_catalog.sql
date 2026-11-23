BEGIN;
CREATE TABLE carriers (
 id uuid NOT NULL,
 agency_id uuid NOT NULL REFERENCES agencies(id),
 display_name text NOT NULL CHECK(length(btrim(display_name)) BETWEEN 1 AND 120),
 reference_code text CHECK(reference_code IS NULL OR length(btrim(reference_code)) BETWEEN 1 AND 40),
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 created_by uuid NOT NULL,
 updated_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(agency_id,id)
);
CREATE INDEX carriers_listing_idx ON carriers(agency_id,status,updated_at DESC,id DESC);
ALTER TABLE carriers ENABLE ROW LEVEL SECURITY;
ALTER TABLE carriers FORCE ROW LEVEL SECURITY;
CREATE POLICY carrier_tenant ON carriers USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE ON carriers TO ocs_app;
REVOKE DELETE ON carriers FROM PUBLIC,ocs_app;
CREATE TABLE carrier_versions (
 agency_id uuid NOT NULL,
 carrier_id uuid NOT NULL,
 version integer NOT NULL CHECK(version>0),
 display_name text NOT NULL CHECK(length(btrim(display_name)) BETWEEN 1 AND 120),
 reference_code text CHECK(reference_code IS NULL OR length(btrim(reference_code)) BETWEEN 1 AND 40),
 status text NOT NULL CHECK(status IN ('active','archived')),
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(agency_id,carrier_id,version),
 FOREIGN KEY(agency_id,carrier_id) REFERENCES carriers(agency_id,id)
);
ALTER TABLE carrier_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE carrier_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY carrier_version_tenant ON carrier_versions USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
GRANT SELECT,INSERT ON carrier_versions TO ocs_app;
REVOKE UPDATE,DELETE ON carrier_versions FROM PUBLIC,ocs_app;
CREATE TABLE carrier_write_intents (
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
ALTER TABLE carrier_write_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE carrier_write_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY carrier_intent_actor ON carrier_write_intents USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid) WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON carrier_write_intents TO ocs_app;
REVOKE UPDATE,DELETE ON carrier_write_intents FROM PUBLIC,ocs_app;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_carrier;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT p_event_type IN ('agency.carrier.created','agency.carrier.updated','agency.carrier.archived','agency.carrier.command_fenced') OR public.ocs_audit_type_before_carrier(p_event_type) $$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_carrier;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='agency.carrier.command_fenced' THEN p_changes='{}'::jsonb WHEN p_event_type IN ('agency.carrier.created','agency.carrier.updated','agency.carrier.archived') THEN COALESCE(jsonb_typeof(p_changes)='object' AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_changes)k)=ARRAY['status','version']::text[] AND p_changes->>'status' IN ('active','archived') AND jsonb_typeof(p_changes->'version')='number' AND (p_changes->>'version') ~ '^[1-9][0-9]{0,9}$',false) ELSE public.ocs_audit_shape_before_carrier(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_carrier;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$ SELECT CASE WHEN p_event_type IN ('agency.carrier.created','agency.carrier.updated','agency.carrier.archived','agency.carrier.command_fenced') THEN public.ocs_audit_event_shape_is_safe(p_event_type,p_changes) ELSE public.ocs_audit_changes_before_carrier(p_event_type,p_changes) END $$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_carrier(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_carrier(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_carrier(text,jsonb) FROM PUBLIC;
COMMENT ON TABLE carriers IS 'Agency-owned reference catalog; names are not identities. No Policy linkage or global catalog is inferred.';
COMMENT ON TABLE carrier_versions IS 'Immutable Carrier revision snapshots; restore creates a new active revision.';
COMMENT ON TABLE carrier_write_intents IS 'Owned spent nonces survive response snapshot purge; future fences never undo committed changes.';
COMMIT;
