BEGIN;

ALTER TABLE agency_integration_inbox_events
  ADD COLUMN demo_source_message_id text;

ALTER TABLE agency_integration_inbox_events
  ADD CONSTRAINT integration_demo_email_source_allowlist CHECK (
    demo_source_message_id IS NULL OR (
      provider='gmail'
      AND event_type='gmail.message.received'
      AND demo_source_message_id IN (
        'email-demo-citizens-maria',
        'email-demo-robert-diaz',
        'email-demo-tower-hill-david',
        'email-demo-new-lead-form'
      )
    )
  );

CREATE UNIQUE INDEX agency_integration_demo_email_source_idx
  ON agency_integration_inbox_events(agency_id,demo_source_message_id)
  WHERE demo_source_message_id IS NOT NULL;

CREATE OR REPLACE FUNCTION guard_agency_integration_inbox_mutation() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'integration inbox history is retained' USING ERRCODE='55000'; END IF;
  IF NEW.agency_id<>OLD.agency_id OR NEW.id<>OLD.id OR NEW.version<>OLD.version+1 OR NEW.created_at<>OLD.created_at OR NEW.created_by<>OLD.created_by THEN
    RAISE EXCEPTION 'integration inbox records require immutable identity and versioned transitions' USING ERRCODE='55000';
  END IF;
  IF TG_TABLE_NAME='agency_integration_connections' THEN
    IF NEW.provider<>OLD.provider OR NEW.access_mode<>OLD.access_mode OR NEW.capabilities<>OLD.capabilities THEN
      RAISE EXCEPTION 'integration provider and access scope are immutable' USING ERRCODE='55000';
    END IF;
    IF NOT ((OLD.status='disconnected' AND NEW.status IN ('connected','paused'))
      OR (OLD.status='connected' AND NEW.status IN ('paused','error'))
      OR (OLD.status='paused' AND NEW.status IN ('connected','error'))
      OR (OLD.status='error' AND NEW.status='disconnected')) THEN
      RAISE EXCEPTION 'integration connection transition is not allowed' USING ERRCODE='55000';
    END IF;
  ELSIF TG_TABLE_NAME='agency_integration_inbox_events' THEN
    IF NEW.connection_id<>OLD.connection_id OR NEW.provider<>OLD.provider OR NEW.source_event_key<>OLD.source_event_key OR NEW.event_type<>OLD.event_type OR NEW.demo_source_message_id IS DISTINCT FROM OLD.demo_source_message_id OR NEW.payload_digest<>OLD.payload_digest OR NEW.occurred_at<>OLD.occurred_at OR NEW.synthetic IS DISTINCT FROM OLD.synthetic OR NEW.external_services IS DISTINCT FROM OLD.external_services THEN
      RAISE EXCEPTION 'integration event source metadata is immutable' USING ERRCODE='55000';
    END IF;
    IF NOT ((OLD.status='received' AND NEW.status='needs_review')
      OR (OLD.status='needs_review' AND NEW.status IN ('associated','drafted','ignored'))) THEN
      RAISE EXCEPTION 'integration inbox event transition is not allowed' USING ERRCODE='55000';
    END IF;
  ELSIF TG_TABLE_NAME='agency_integration_inbox_drafts' THEN
    IF NEW.event_id<>OLD.event_id OR NEW.synthetic IS DISTINCT FROM OLD.synthetic OR NEW.external_services IS DISTINCT FROM OLD.external_services THEN
      RAISE EXCEPTION 'integration draft source metadata is immutable' USING ERRCODE='55000';
    END IF;
    IF NOT ((OLD.status='pending_classification' AND NEW.status IN ('submitted_for_review','rejected'))
      OR (OLD.status='submitted_for_review' AND NEW.status IN ('applied','rejected'))) THEN
      RAISE EXCEPTION 'integration draft transition is not allowed' USING ERRCODE='55000';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION guard_agency_integration_inbox_mutation() FROM PUBLIC;

COMMENT ON COLUMN agency_integration_inbox_events.demo_source_message_id IS
  'Optional closed-enum synthetic email fixture reference; never a real provider message ID or customer data.';

COMMIT;
