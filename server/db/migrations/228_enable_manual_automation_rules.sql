BEGIN;

ALTER TABLE agency_automation_rules
  DROP CONSTRAINT agency_automation_rules_status_check,
  ADD CONSTRAINT agency_automation_rules_status_check
    CHECK (status IN ('draft','active','paused','archived'));

COMMENT ON TABLE agency_automation_rules IS
  'Tenant-scoped automation rules. Active rules are eligible only for explicit synthetic preview/proposal requests; no scheduler or automatic side effects are enabled.';

COMMIT;
