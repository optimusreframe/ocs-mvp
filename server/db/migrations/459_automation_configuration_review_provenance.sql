BEGIN;
-- Existing revisions retain their historical lack of review evidence.
ALTER TABLE agency_automation_rule_versions ADD COLUMN reviewed_from_version integer;
ALTER TABLE agency_automation_rule_versions ADD CONSTRAINT automation_configuration_review_version
 CHECK(reviewed_from_version IS NULL OR (status='active' AND reviewed_from_version>0 AND version=reviewed_from_version+1));
CREATE FUNCTION public.app_guard_automation_configuration_review() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.status='active' AND NEW.reviewed_from_version IS NULL THEN
  RAISE EXCEPTION 'New active automation revisions require configuration review provenance' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.app_guard_automation_configuration_review() FROM PUBLIC;
CREATE TRIGGER automation_configuration_review_provenance BEFORE INSERT ON agency_automation_rule_versions
 FOR EACH ROW EXECUTE FUNCTION public.app_guard_automation_configuration_review();
COMMENT ON COLUMN agency_automation_rule_versions.reviewed_from_version IS
 'Prospective same-manager confirmation of the observed predecessor version, not independent approval of an action or proof of human attention. Historic NULL is not backfilled.';
COMMIT;
