BEGIN;

-- Minimal spent nonces survive snapshot expiry and approved event erasure.
-- Parent is the original create Claim; no event/Claim FK or sensitive body.
CREATE TABLE calendar_event_creation_receipts (
  agency_id uuid NOT NULL REFERENCES agencies(id),
  actor_id uuid NOT NULL,
  key_hash char(64) NOT NULL CHECK (key_hash ~ '^[a-f0-9]{64}$'),
  request_hash char(64) NOT NULL CHECK (request_hash ~ '^[a-f0-9]{64}$'),
  event_id uuid NOT NULL,
  claim_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,actor_id,key_hash)
);
ALTER TABLE calendar_event_creation_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_event_creation_receipts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON calendar_event_creation_receipts
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT ON calendar_event_creation_receipts TO ocs_app;
REVOKE UPDATE,DELETE ON calendar_event_creation_receipts FROM PUBLIC,ocs_app;


CREATE TABLE calendar_event_creation_cancellations (
  id uuid NOT NULL UNIQUE,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  actor_id uuid NOT NULL,
  claim_id uuid NOT NULL,
  key_hash char(64) NOT NULL CHECK (key_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,actor_id,key_hash)
);
ALTER TABLE calendar_event_creation_cancellations ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_event_creation_cancellations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON calendar_event_creation_cancellations
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT ON calendar_event_creation_cancellations TO ocs_app;
REVOKE UPDATE,DELETE ON calendar_event_creation_cancellations FROM PUBLIC,ocs_app;

-- A cancellation audit has no payload. Preserve every previously reviewed guard.
ALTER FUNCTION public.ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_event_type_reviewed_before_cal_intent;
CREATE FUNCTION public.ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type='calendar_event.creation_intent_cancelled' OR public.ocs_audit_event_type_reviewed_before_cal_intent(p_event_type)
$$;
ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_shape_safe_before_cal_intent;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='calendar_event.creation_intent_cancelled' THEN p_changes='{}'::jsonb
    ELSE public.ocs_audit_shape_safe_before_cal_intent(p_event_type,p_changes) END
$$;
ALTER FUNCTION public.ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_safe_before_cal_intent;
CREATE FUNCTION public.ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN p_event_type='calendar_event.creation_intent_cancelled' THEN p_changes='{}'::jsonb
    ELSE public.ocs_audit_changes_safe_before_cal_intent(p_event_type,p_changes) END
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_type_is_reviewed(text),public.ocs_audit_event_type_reviewed_before_cal_intent(text),public.ocs_audit_event_shape_is_safe(text,jsonb),public.ocs_audit_shape_safe_before_cal_intent(text,jsonb),public.ocs_audit_changes_are_safe(text,jsonb),public.ocs_audit_changes_safe_before_cal_intent(text,jsonb) FROM PUBLIC;
COMMIT;
