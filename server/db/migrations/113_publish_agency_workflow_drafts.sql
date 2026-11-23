BEGIN;

ALTER TABLE agency_workflow_drafts
  DROP CONSTRAINT agency_workflow_drafts_status_check,
  ADD CONSTRAINT agency_workflow_drafts_status_check
    CHECK (status IN ('draft','archived','published'));

-- Keep UPDATE available for the app role's SELECT ... FOR SHARE readiness locks,
-- but make published snapshots append-only at the database boundary.
CREATE FUNCTION ocs_prevent_published_workflow_rewrite()
RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF current_user='ocs_app' AND TG_OP='DELETE' AND OLD.status='published' THEN
    RAISE EXCEPTION 'published claim workflow versions are immutable' USING ERRCODE='55000';
  END IF;
  IF current_user='ocs_app' AND TG_OP='UPDATE' AND (OLD.status='published' OR NEW.status='published') THEN
    RAISE EXCEPTION 'published claim workflow versions are immutable' USING ERRCODE='55000';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER claim_workflows_published_immutable
  BEFORE UPDATE OR DELETE ON claim_workflows
  FOR EACH ROW EXECUTE FUNCTION ocs_prevent_published_workflow_rewrite();

REVOKE ALL ON FUNCTION ocs_prevent_published_workflow_rewrite() FROM PUBLIC;

COMMENT ON TABLE agency_workflow_drafts IS
  'Tenant-scoped workflow proposals. Publication creates an immutable claim_workflows version; published drafts are terminal.';

COMMIT;
