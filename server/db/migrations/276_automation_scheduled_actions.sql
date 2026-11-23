BEGIN;

CREATE TABLE agency_automation_scheduled_actions (
  id uuid PRIMARY KEY,
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE RESTRICT,
  rule_id uuid NOT NULL,
  rule_version integer NOT NULL CHECK(rule_version>0),
  event_id text NOT NULL CHECK(length(event_id) BETWEEN 1 AND 120),
  event_type text NOT NULL CHECK(event_type IN ('claim.created','claim.stage_changed','task.created','task.status_changed')),
  event_data jsonb NOT NULL CHECK(jsonb_typeof(event_data)='object' AND octet_length(event_data::text)<=8192),
  action_index integer NOT NULL CHECK(action_index BETWEEN 0 AND 4),
  action jsonb NOT NULL CHECK(jsonb_typeof(action)='object' AND octet_length(action::text)<=2048),
  created_by uuid NOT NULL,
  deduplication_key text NOT NULL CHECK(deduplication_key ~ '^[a-f0-9]{64}$'),
  delay_minutes integer NOT NULL CHECK(delay_minutes BETWEEN 1 AND 10080),
  status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','leased','created','cancelled','expired','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
  available_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  lease_token uuid,
  lease_expires_at timestamptz,
  approval_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(agency_id,deduplication_key),
  UNIQUE(agency_id,id),
  FOREIGN KEY(agency_id,rule_id) REFERENCES agency_automation_rules(agency_id,id) ON DELETE RESTRICT,
  FOREIGN KEY(agency_id,approval_id) REFERENCES approval_requests(agency_id,id) ON DELETE RESTRICT,
  CHECK(expires_at>available_at),
  CHECK((lease_token IS NULL)=(lease_expires_at IS NULL)),
  CHECK((status='leased')=(lease_token IS NOT NULL)),
  CHECK((status='created')=(approval_id IS NOT NULL))
);

CREATE INDEX agency_automation_scheduled_due_idx
  ON agency_automation_scheduled_actions(agency_id,available_at,created_at,id)
  WHERE status='queued';
CREATE INDEX agency_automation_scheduled_rule_idx
  ON agency_automation_scheduled_actions(agency_id,rule_id,rule_version,status,created_at DESC);

ALTER TABLE agency_automation_scheduled_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_automation_scheduled_actions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_automation_scheduled_actions
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
GRANT SELECT,INSERT ON agency_automation_scheduled_actions TO ocs_app;

COMMENT ON TABLE agency_automation_scheduled_actions IS
  'Tenant-scoped delayed internal automation proposals. Rows remain queued until a fenced worker revalidates the live rule, event, and actor; no external effects are executed.';

COMMIT;
