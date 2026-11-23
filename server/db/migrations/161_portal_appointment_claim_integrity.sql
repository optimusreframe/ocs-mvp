BEGIN;

ALTER TABLE portal_requests
  DROP CONSTRAINT portal_requests_calendar_event_fk;

ALTER TABLE portal_requests
  ADD CONSTRAINT portal_requests_calendar_event_requires_claim
  CHECK (calendar_event_id IS NULL OR claim_id IS NOT NULL);

CREATE UNIQUE INDEX calendar_events_agency_claim_event_unique
  ON calendar_events(agency_id, claim_id, id);

ALTER TABLE portal_requests
  ADD CONSTRAINT portal_requests_calendar_event_claim_fk
  FOREIGN KEY (agency_id, claim_id, calendar_event_id)
  REFERENCES calendar_events(agency_id, claim_id, id);

COMMIT;
