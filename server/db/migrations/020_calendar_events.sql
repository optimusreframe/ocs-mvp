BEGIN;

CREATE TABLE calendar_events (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  claim_id uuid,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  event_type text NOT NULL CHECK (event_type IN ('appointment','inspection','call','meeting','reminder')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  location text NOT NULL DEFAULT '' CHECK (length(location) <= 300),
  assignee_membership_id uuid,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','cancelled')),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id),
  FOREIGN KEY (agency_id,claim_id) REFERENCES claims(agency_id,id),
  FOREIGN KEY (agency_id,assignee_membership_id) REFERENCES memberships(agency_id,id),
  CHECK (ends_at > starts_at)
);

CREATE INDEX calendar_events_agency_starts_idx ON calendar_events(agency_id,starts_at,id) WHERE status <> 'cancelled';
CREATE INDEX calendar_events_claim_starts_idx ON calendar_events(agency_id,claim_id,starts_at) WHERE claim_id IS NOT NULL;

ALTER TABLE calendar_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON calendar_events
  USING (agency_id = app_current_agency())
  WITH CHECK (agency_id = app_current_agency());
GRANT SELECT, INSERT, UPDATE ON calendar_events TO ocs_app;

COMMIT;
