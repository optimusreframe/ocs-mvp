BEGIN;

CREATE TABLE portal_delivery_encryption_key_events (
  agency_id uuid NOT NULL,
  event_id uuid NOT NULL DEFAULT gen_random_uuid(),
  key_id text NOT NULL,
  actor_id uuid NOT NULL,
  prior_status text NOT NULL CHECK(prior_status IN ('active','decrypt_only')),
  next_status text NOT NULL CHECK(next_status IN ('decrypt_only','retired')),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(agency_id,event_id),
  FOREIGN KEY(agency_id,key_id) REFERENCES portal_delivery_encryption_key_versions(agency_id,key_id) ON DELETE RESTRICT,
  CHECK((prior_status='active' AND next_status='decrypt_only') OR (prior_status='decrypt_only' AND next_status='retired'))
);
ALTER TABLE portal_delivery_encryption_key_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE portal_delivery_encryption_key_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON portal_delivery_encryption_key_events
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON portal_delivery_encryption_key_events FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT INSERT(agency_id,key_id,actor_id,prior_status,next_status) ON portal_delivery_encryption_key_events TO ocs_portal_delivery_transition;

CREATE FUNCTION public.reject_portal_delivery_key_event_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP IN ('UPDATE','DELETE') OR (TG_OP='INSERT' AND pg_trigger_depth()<2) THEN
    RAISE EXCEPTION 'portal delivery key lifecycle events are append-only' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.reject_portal_delivery_key_event_mutation() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_delivery_key_events_immutable
  BEFORE INSERT OR UPDATE OR DELETE ON public.portal_delivery_encryption_key_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_portal_delivery_key_event_mutation();

CREATE FUNCTION public.app_record_portal_delivery_key_transition()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_text text;
BEGIN
  actor_text:=current_setting('ocs.actor_id',true);
  IF current_user<>'ocs_portal_delivery_transition'
    OR NEW.agency_id IS DISTINCT FROM app_current_agency()
    OR actor_text IS NULL
    OR actor_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'portal delivery key transition actor is not authorized' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.portal_delivery_encryption_key_events(agency_id,key_id,actor_id,prior_status,next_status)
    VALUES(NEW.agency_id,NEW.key_id,actor_text::uuid,OLD.status,NEW.status);
  RETURN NEW;
END $$;
ALTER FUNCTION public.app_record_portal_delivery_key_transition() OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_record_portal_delivery_key_transition() FROM PUBLIC,ocs_app,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
CREATE TRIGGER portal_delivery_key_transition_audit
  AFTER UPDATE OF status ON public.portal_delivery_encryption_key_versions
  FOR EACH ROW WHEN(OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.app_record_portal_delivery_key_transition();

COMMENT ON TABLE public.portal_delivery_encryption_key_events IS
  'Append-only tenant key lifecycle metadata. Records actor and monotonic status transition only; contains no key bytes, ciphertext, or delivery identifiers.';
COMMENT ON FUNCTION public.app_record_portal_delivery_key_transition() IS
  'Records each permitted key status transition under the current tenant and validated actor context.';

COMMIT;
