BEGIN;

-- Minimal operation tombstones: snapshot expiry must never authorize another Client.
-- No Client FK: an eventual approved erasure may remove the Client while this nonce
-- remains spent. Replays then fail closed through the current Client reader.
CREATE TABLE client_creation_receipts (
  agency_id uuid NOT NULL REFERENCES agencies(id),
  actor_id uuid NOT NULL,
  key_hash char(64) NOT NULL CHECK (key_hash ~ '^[a-f0-9]{64}$'),
  request_hash char(64) NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  client_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, actor_id, key_hash)
);

ALTER TABLE client_creation_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_creation_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON client_creation_receipts
  USING (agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
  WITH CHECK (agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
-- The web role cannot edit or retire a spent nonce. No retention period assumed.
GRANT SELECT, INSERT ON client_creation_receipts TO ocs_app;
REVOKE UPDATE, DELETE ON client_creation_receipts FROM PUBLIC, ocs_app;



CREATE TABLE client_creation_cancellations (
  id uuid NOT NULL UNIQUE,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  actor_id uuid NOT NULL,
  key_hash char(64) NOT NULL CHECK (key_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,actor_id,key_hash)
);
ALTER TABLE client_creation_cancellations ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_creation_cancellations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON client_creation_cancellations
  USING (agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid)
  WITH CHECK (agency_id=app_current_agency() AND actor_id=nullif(current_setting('ocs.actor_id',true),'')::uuid);
GRANT SELECT,INSERT ON client_creation_cancellations TO ocs_app;
REVOKE UPDATE,DELETE ON client_creation_cancellations FROM PUBLIC,ocs_app;

-- A cancellation audit has no payload. Preserve every previously reviewed guard.
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_event_type_reviewed_before_client_intent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type='client.creation_intent_cancelled' OR public.ocs_audit_event_type_reviewed_before_client_intent(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_safe_before_client_intent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='client.creation_intent_cancelled' THEN p_changes='{}'::jsonb
    ELSE public.ocs_audit_shape_safe_before_client_intent(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_safe_before_client_intent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='client.creation_intent_cancelled' THEN p_changes='{}'::jsonb
    ELSE public.ocs_audit_changes_safe_before_client_intent(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_event_type_reviewed_before_client_intent(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_safe_before_client_intent(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_safe_before_client_intent(text,jsonb) FROM PUBLIC;


CREATE FUNCTION public.ocs_guard_client_creation_outcome() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.agency_id::text||':'||NEW.actor_id::text||':client.create:'||NEW.key_hash,0));
  IF (TG_TABLE_NAME='client_creation_receipts' AND EXISTS(SELECT 1 FROM client_creation_cancellations WHERE agency_id=NEW.agency_id AND actor_id=NEW.actor_id AND key_hash=NEW.key_hash))
    OR (TG_TABLE_NAME='client_creation_cancellations' AND EXISTS(SELECT 1 FROM client_creation_receipts WHERE agency_id=NEW.agency_id AND actor_id=NEW.actor_id AND key_hash=NEW.key_hash)) THEN
    RAISE EXCEPTION 'Client creation nonce already has a durable outcome' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.ocs_guard_client_creation_outcome() FROM PUBLIC;
CREATE TRIGGER client_creation_receipt_exclusion BEFORE INSERT ON client_creation_receipts
 FOR EACH ROW EXECUTE FUNCTION public.ocs_guard_client_creation_outcome();
CREATE TRIGGER client_creation_cancellation_exclusion BEFORE INSERT ON client_creation_cancellations
 FOR EACH ROW EXECUTE FUNCTION public.ocs_guard_client_creation_outcome();

COMMIT;
