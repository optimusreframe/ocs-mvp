BEGIN;

CREATE TABLE policy_extraction_creation_cancellations (
  id uuid NOT NULL UNIQUE,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  actor_id uuid NOT NULL,
  client_id uuid NOT NULL,
  document_id uuid NOT NULL,
  key_hash char(64) NOT NULL CHECK (key_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,actor_id,key_hash)
);
ALTER TABLE policy_extraction_creation_cancellations ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_extraction_creation_cancellations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON policy_extraction_creation_cancellations
  USING (agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid) WITH CHECK (agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON policy_extraction_creation_cancellations TO ocs_app;
REVOKE UPDATE,DELETE ON policy_extraction_creation_cancellations FROM PUBLIC,ocs_app;

-- A cancellation audit has no payload. Preserve every previously reviewed guard.
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_event_type_reviewed_before_manual_draft_intent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type='policy.extraction_draft.creation_intent_cancelled' OR public.ocs_audit_event_type_reviewed_before_manual_draft_intent(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_safe_before_manual_draft_intent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='policy.extraction_draft.creation_intent_cancelled' THEN p_changes='{}'::jsonb
    ELSE public.ocs_audit_shape_safe_before_manual_draft_intent(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_safe_before_manual_draft_intent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='policy.extraction_draft.creation_intent_cancelled' THEN p_changes='{}'::jsonb
    ELSE public.ocs_audit_changes_safe_before_manual_draft_intent(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_event_type_reviewed_before_manual_draft_intent(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_safe_before_manual_draft_intent(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_safe_before_manual_draft_intent(text,jsonb) FROM PUBLIC;
CREATE FUNCTION public.ocs_guard_manual_draft_creation_outcome() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.agency_id::text||':'||NEW.actor_id::text||':policy.extraction.create:'||NEW.key_hash,0));
  IF (TG_TABLE_NAME='policy_extraction_creation_receipts' AND EXISTS(SELECT 1 FROM policy_extraction_creation_cancellations WHERE agency_id=NEW.agency_id AND actor_id=NEW.actor_id AND key_hash=NEW.key_hash))
    OR (TG_TABLE_NAME='policy_extraction_creation_cancellations' AND EXISTS(SELECT 1 FROM policy_extraction_creation_receipts WHERE agency_id=NEW.agency_id AND actor_id=NEW.actor_id AND key_hash=NEW.key_hash)) THEN
    RAISE EXCEPTION 'Manual draft creation nonce already has a durable outcome' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.ocs_guard_manual_draft_creation_outcome() FROM PUBLIC;
CREATE TRIGGER manual_draft_receipt_exclusion BEFORE INSERT ON policy_extraction_creation_receipts
 FOR EACH ROW EXECUTE FUNCTION public.ocs_guard_manual_draft_creation_outcome();
CREATE TRIGGER manual_draft_cancellation_exclusion BEFORE INSERT ON policy_extraction_creation_cancellations
 FOR EACH ROW EXECUTE FUNCTION public.ocs_guard_manual_draft_creation_outcome();


COMMIT;
