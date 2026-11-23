BEGIN;
-- Immutable original annotation commands and future fences; no source write authority.
CREATE TABLE finance_annotation_write_intents (
 id uuid NOT NULL UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 owner_membership_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('upsert','delete')),
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 source_row_id uuid NOT NULL,
 source_version text NOT NULL CHECK(length(source_version) BETWEEN 1 AND 120),
 expected_annotation_version integer NOT NULL CHECK(expected_annotation_version>=0),
 annotation_id uuid,
 response_status integer,
 state text NOT NULL CHECK(state IN ('committed','cancelled')),
 request_hash char(64),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,kind,key_hash),
 CHECK(kind<>'delete' OR expected_annotation_version>0),
 CHECK((state='committed' AND response_status IS NOT NULL AND request_hash IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$' AND
  ((kind='upsert' AND annotation_id IS NOT NULL AND response_status IN (200,201)) OR(kind='delete' AND annotation_id IS NULL AND response_status=200)))
  OR(state='cancelled' AND request_hash IS NULL AND annotation_id IS NULL AND response_status IS NULL))
);
ALTER TABLE finance_annotation_write_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_annotation_write_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY finance_annotation_intent_actor ON finance_annotation_write_intents
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON finance_annotation_write_intents TO ocs_app;
REVOKE UPDATE,DELETE ON finance_annotation_write_intents FROM PUBLIC,ocs_app;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_finance_annotation_intent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='finance.annotation.command_fenced' OR public.ocs_audit_type_before_finance_annotation_intent(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_finance_annotation_intent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='finance.annotation.command_fenced' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_finance_annotation_intent(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_finance_annotation_intent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='finance.annotation.command_fenced' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_finance_annotation_intent(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_finance_annotation_intent(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_finance_annotation_intent(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_finance_annotation_intent(text,jsonb) FROM PUBLIC;
COMMENT ON TABLE finance_annotation_write_intents IS 'Immutable actor/member original source-row annotation nonces and future fences. finance_annotation class; hashes/references only, no note/claim/amount/raw nonce and no independent purge/TTL. Historical purged legacy commands cannot be reconstructed.';
COMMIT;
