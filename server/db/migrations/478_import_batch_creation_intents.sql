BEGIN;
-- Original draft creation facts and future fences; never store CSV or staging bodies.
CREATE TABLE import_batch_creation_intents (
 id uuid NOT NULL UNIQUE,
 agency_id uuid NOT NULL REFERENCES agencies(id),
 actor_id uuid NOT NULL,
 owner_membership_id uuid NOT NULL,
 source text NOT NULL CHECK(source IN ('ClaimWizard','Airtable','Google Sheets')),
 key_hash char(64) NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
 state text NOT NULL CHECK(state IN ('committed','cancelled')),
 request_hash char(64),
 batch_id uuid,
 response_status integer,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(agency_id,actor_id,key_hash),
 CHECK((state='committed' AND request_hash IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$' AND batch_id IS NOT NULL AND response_status IS NOT NULL AND response_status=201)
  OR(state='cancelled' AND request_hash IS NULL AND batch_id IS NULL AND response_status IS NULL))
);
ALTER TABLE import_batch_creation_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_batch_creation_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY import_batch_creation_intent_actor ON import_batch_creation_intents
 USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
 WITH CHECK(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON import_batch_creation_intents TO ocs_app;
REVOKE UPDATE,DELETE ON import_batch_creation_intents FROM PUBLIC,ocs_app;
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_type_before_import_batch_creation_intent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT p_event_type='import_batch.creation_fenced' OR public.ocs_audit_type_before_import_batch_creation_intent(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_before_import_batch_creation_intent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='import_batch.creation_fenced' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_shape_before_import_batch_creation_intent(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_before_import_batch_creation_intent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT CASE WHEN p_event_type='import_batch.creation_fenced' THEN p_changes='{}'::jsonb ELSE public.ocs_audit_changes_before_import_batch_creation_intent(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_type_before_import_batch_creation_intent(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_before_import_batch_creation_intent(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_before_import_batch_creation_intent(text,jsonb) FROM PUBLIC;
COMMENT ON TABLE import_batch_creation_intents IS 'Immutable actor/member/source original import draft creation facts and future fences; import_staging class, no independent TTL/purge. No CSV, names, rows, raw nonce or parent batch FK. Cancellation closes future execution only, not historical effects; already purged legacy commands cannot be reconstructed.';
COMMIT;
