BEGIN;

CREATE TABLE agency_ai_usage_reconciliation_reviews (
  agency_id uuid NOT NULL,
  reservation_id uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('provider_charge_observed','no_provider_charge_observed','follow_up_required')),
  decision_code text NOT NULL CHECK (decision_code IN ('provider_record_matched','no_record_found','record_pending','other')),
  observed_cost_micros bigint CHECK (observed_cost_micros BETWEEN 0 AND 5000000000),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  reviewed_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (agency_id,reservation_id),
  FOREIGN KEY (agency_id,reservation_id) REFERENCES agency_ai_usage_reservations(agency_id,id) ON DELETE RESTRICT,
  CHECK ((decision='provider_charge_observed' AND decision_code='provider_record_matched' AND observed_cost_micros>0)
    OR (decision='no_provider_charge_observed' AND decision_code='no_record_found' AND observed_cost_micros IS NULL)
    OR (decision='follow_up_required' AND decision_code IN ('record_pending','other') AND observed_cost_micros IS NULL))
);

CREATE INDEX agency_ai_usage_reconciliation_queue_idx
  ON agency_ai_usage_reconciliation_reviews(agency_id,updated_at DESC,reservation_id);

ALTER TABLE agency_ai_usage_reconciliation_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_ai_usage_reconciliation_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_ai_usage_reconciliation_reviews
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());
GRANT SELECT,INSERT,UPDATE ON agency_ai_usage_reconciliation_reviews TO ocs_app;

CREATE FUNCTION app_lock_ai_usage_reconciliation_reservation(p_agency_id uuid,p_reservation_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE locked_id uuid;
BEGIN
  IF p_agency_id IS DISTINCT FROM public.app_current_agency() THEN RETURN false; END IF;
  SELECT id INTO locked_id FROM public.agency_ai_usage_reservations
    WHERE agency_id=p_agency_id AND id=p_reservation_id AND status='reserved' AND provider_started_at IS NOT NULL
    FOR UPDATE;
  RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION app_lock_ai_usage_reconciliation_reservation(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_lock_ai_usage_reconciliation_reservation(uuid,uuid) TO ocs_app;

ALTER FUNCTION ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_event_type_is_reviewed_before_ai_usage_reconciliation;
CREATE FUNCTION ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type='ai_usage.reconciliation.reviewed'
    OR public.ocs_audit_event_type_is_reviewed_before_ai_usage_reconciliation(p_event_type)
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed_before_ai_usage_reconciliation(text) FROM PUBLIC;

ALTER FUNCTION ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_event_shape_is_safe_before_ai_usage_reconciliation;
CREATE FUNCTION ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actual_keys text[];
BEGIN
  IF p_event_type<>'ai_usage.reconciliation.reviewed' THEN
    RETURN public.ocs_audit_event_shape_is_safe_before_ai_usage_reconciliation(p_event_type,p_changes);
  END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
    INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  RETURN actual_keys=ARRAY['decision','hasObservedCost','previousDecision','version']::text[]
    AND p_changes->>'decision' IN ('provider_charge_observed','no_provider_charge_observed','follow_up_required')
    AND (p_changes->>'hasObservedCost') IN ('true','false')
    AND (p_changes->'previousDecision'='null'::jsonb OR p_changes->>'previousDecision' IN ('provider_charge_observed','no_provider_charge_observed','follow_up_required'))
    AND jsonb_typeof(p_changes->'version')='number'
    AND (p_changes->>'version') ~ '^[1-9][0-9]{0,8}$';
END
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_event_shape_is_safe_before_ai_usage_reconciliation(text,jsonb) FROM PUBLIC;

ALTER FUNCTION ocs_audit_changes_are_safe(text,jsonb) RENAME TO ocs_audit_changes_are_safe_before_ai_usage_reconciliation;
CREATE FUNCTION ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT public.ocs_audit_changes_are_safe_before_ai_usage_reconciliation(p_event_type,p_changes)
    AND public.ocs_audit_event_shape_is_safe(p_event_type,p_changes)
$$;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe_before_ai_usage_reconciliation(text,jsonb) FROM PUBLIC;

COMMENT ON TABLE agency_ai_usage_reconciliation_reviews IS
  'Admin-recorded observations for provider-started AI reservations. Review decisions never settle, release, or change the immutable cost ledger.';

COMMIT;
