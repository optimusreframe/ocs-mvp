BEGIN;
CREATE TABLE claim_document_content_upload_intents (
  id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  actor_id uuid NOT NULL,
  owner_membership_id uuid NOT NULL,
  key_hash text NOT NULL CHECK(key_hash ~ '^[a-f0-9]{64}$'),
  claim_id uuid NOT NULL,
  document_id uuid NOT NULL,
  state text NOT NULL CHECK(state IN ('created','cancelled')),
  artifact_id uuid,
  request_hash text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(agency_id,actor_id,key_hash),
  CHECK((state='created' AND artifact_id IS NOT NULL AND request_hash IS NOT NULL AND request_hash ~ '^[a-f0-9]{64}$')
     OR (state='cancelled' AND artifact_id IS NULL AND request_hash IS NULL))
);
ALTER TABLE claim_document_content_upload_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_document_content_upload_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY active_owner ON claim_document_content_upload_intents
  USING(agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid
    AND EXISTS(SELECT 1 FROM memberships m JOIN agencies a ON a.id=m.agency_id
      WHERE m.agency_id=claim_document_content_upload_intents.agency_id AND m.user_id=claim_document_content_upload_intents.actor_id
        AND m.id=claim_document_content_upload_intents.owner_membership_id AND m.status='active' AND a.status='active'));
REVOKE ALL ON claim_document_content_upload_intents FROM PUBLIC,ocs_app,ocs_scanner;
GRANT SELECT,INSERT ON claim_document_content_upload_intents TO ocs_app;
CREATE TRIGGER immutable_upload_intent BEFORE UPDATE OR DELETE ON claim_document_content_upload_intents
  FOR EACH ROW EXECUTE FUNCTION guard_document_version_receive_receipt();
COMMENT ON TABLE claim_document_content_upload_intents IS 'Immutable first-upload nonce outcome scoped to a Staff membership. References do not retain the document or its private object. No filenames, object keys, bytes or raw nonces.';

-- A cancellation audit has no payload. Preserve every previously reviewed guard.
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_event_type_reviewed_before_content_upload_intent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type='document.content_upload_intent_cancelled' OR public.ocs_audit_event_type_reviewed_before_content_upload_intent(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_safe_before_content_upload_intent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='document.content_upload_intent_cancelled' THEN p_changes='{}'::jsonb
    ELSE public.ocs_audit_shape_safe_before_content_upload_intent(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_safe_before_content_upload_intent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='document.content_upload_intent_cancelled' THEN p_changes='{}'::jsonb
    ELSE public.ocs_audit_changes_safe_before_content_upload_intent(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_event_type_reviewed_before_content_upload_intent(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_safe_before_content_upload_intent(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_safe_before_content_upload_intent(text,jsonb) FROM PUBLIC;
COMMIT;
