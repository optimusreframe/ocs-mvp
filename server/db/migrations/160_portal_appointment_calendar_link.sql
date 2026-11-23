BEGIN;

ALTER TABLE portal_requests
  ADD COLUMN calendar_event_id uuid;

ALTER TABLE portal_requests
  ADD CONSTRAINT portal_requests_calendar_event_fk
  FOREIGN KEY (agency_id, calendar_event_id)
  REFERENCES calendar_events(agency_id, id);

CREATE UNIQUE INDEX portal_requests_calendar_event_unique
  ON portal_requests(agency_id, calendar_event_id)
  WHERE calendar_event_id IS NOT NULL;

COMMIT;
