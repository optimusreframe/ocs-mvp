BEGIN;

CREATE TABLE agency_automation_preview_runs (
  id uuid NOT NULL,
  agency_id uuid NOT NULL,
  rule_id uuid NOT NULL,
  rule_name text NOT NULL CHECK (length(btrim(rule_name)) BETWEEN 1 AND 120),
  rule_version integer NOT NULL CHECK (rule_version > 0),
  created_by uuid NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('claim.created','claim.stage_changed','task.created','task.status_changed')),
  matched boolean NOT NULL,
  reason text NOT NULL CHECK (reason IN ('conditions_met','conditions_not_met','trigger_mismatch','rule_not_active')),
  proposal_count integer NOT NULL CHECK (proposal_count BETWEEN 0 AND 5),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id),
  FOREIGN KEY (agency_id,rule_id) REFERENCES agency_automation_rules(agency_id,id) ON DELETE RESTRICT
);

CREATE INDEX agency_automation_preview_runs_recent_idx
  ON agency_automation_preview_runs(agency_id,created_at DESC,id DESC);
CREATE INDEX agency_automation_preview_runs_rule_idx
  ON agency_automation_preview_runs(agency_id,rule_id,created_at DESC,id DESC);

ALTER TABLE agency_automation_preview_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_automation_preview_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_automation_preview_runs
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());

REVOKE ALL ON agency_automation_preview_runs FROM PUBLIC;
GRANT SELECT,INSERT ON agency_automation_preview_runs TO ocs_app;

CREATE FUNCTION app_prevent_automation_preview_run_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'automation preview history is append-only' USING ERRCODE='42501';
END;
$$;
REVOKE ALL ON FUNCTION app_prevent_automation_preview_run_mutation() FROM PUBLIC;
CREATE TRIGGER agency_automation_preview_runs_append_only
  BEFORE UPDATE OR DELETE ON agency_automation_preview_runs
  FOR EACH ROW EXECUTE FUNCTION app_prevent_automation_preview_run_mutation();

COMMENT ON TABLE agency_automation_preview_runs IS
  'Append-only tenant history of rule dry-runs. Stores outcome metadata only; event identifiers, payloads, and proposal content are not retained.';

COMMIT;
