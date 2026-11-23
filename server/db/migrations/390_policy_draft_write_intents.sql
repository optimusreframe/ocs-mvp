BEGIN;
-- Spent command nonces, never candidate values, reviewer notes or raw keys.
CREATE TABLE policy_extraction_write_intents (
 id uuid NOT NULL UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('update','submit','review','apply')),
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 client_id uuid NOT NULL,
 document_id uuid NOT NULL,
 draft_id uuid NOT NULL,
 expected_version integer NOT NULL CHECK(expected_version>0),
 state text NOT NULL CHECK(state IN ('committed','cancelled')),
 request_hash char(64),
 applied_refs jsonb NOT NULL DEFAULT '{}'::jsonb,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,kind,key_hash),
 CHECK((state='committed' AND request_hash IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$') OR(state='cancelled' AND request_hash IS NULL)),
 CHECK(jsonb_typeof(applied_refs)='object' AND applied_refs-'client'-'property'-'policy'-'mortgage'-'claim'='{}'::jsonb),
 CHECK((kind='apply' AND state='committed') OR applied_refs='{}'::jsonb),
 CHECK(NOT jsonb_path_exists(applied_refs,'$.* ? (@.type() != "object")')),
 CHECK(NOT jsonb_path_exists(applied_refs,'$.* ? (!exists(@.id) || !exists(@.created))')),
 CHECK(NOT jsonb_path_exists(applied_refs,'$.*.created ? (@.type() != "boolean")')),
 CHECK(NOT jsonb_path_exists(applied_refs,'$.*.id ? (@.type() != "string" || !(@ like_regex "^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$"))')),
 CHECK(NOT jsonb_path_exists(applied_refs,'$.*.keyvalue() ? (@.key != "id" && @.key != "created")'))
);
ALTER TABLE policy_extraction_write_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_extraction_write_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY policy_draft_write_intent_actor ON policy_extraction_write_intents
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON policy_extraction_write_intents TO ocs_app;
REVOKE UPDATE,DELETE ON policy_extraction_write_intents FROM PUBLIC,ocs_app;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_policy_draft_write_intent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='policy.extraction_draft.write_intent_cancelled' OR public.ocs_audit_type_before_policy_draft_write_intent(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_policy_draft_write_intent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='policy.extraction_draft.write_intent_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_policy_draft_write_intent(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_policy_draft_write_intent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='policy.extraction_draft.write_intent_cancelled' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_policy_draft_write_intent(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_policy_draft_write_intent(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_policy_draft_write_intent(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_policy_draft_write_intent(text,jsonb) FROM PUBLIC;
COMMIT;
