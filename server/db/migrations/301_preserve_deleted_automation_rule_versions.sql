BEGIN;

-- A rule revision is tenant history, not a child lifecycle of the live rule.
-- Keep its tenant root restrictive while retaining rule_id as an opaque ID.
ALTER TABLE agency_automation_rule_versions
  DROP CONSTRAINT agency_automation_rule_versions_agency_id_rule_id_fkey,
  ADD CONSTRAINT agency_automation_rule_versions_agency_id_fkey
    FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE RESTRICT;

CREATE FUNCTION reject_agency_automation_rule_version_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'automation rule versions are immutable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION reject_agency_automation_rule_version_mutation() FROM PUBLIC;
CREATE TRIGGER agency_automation_rule_versions_immutable
BEFORE UPDATE OR DELETE ON agency_automation_rule_versions
FOR EACH ROW EXECUTE FUNCTION reject_agency_automation_rule_version_mutation();

COMMIT;
