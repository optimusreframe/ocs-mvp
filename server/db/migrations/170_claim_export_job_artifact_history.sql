BEGIN;

-- A job is durable history; its private export artifact has a shorter lifetime.
-- Retaining an FK here would make the export retention worker unable to purge
-- bytes/metadata once the job succeeded. Keep the opaque export UUID in the job
-- and project availability from claim_exports while that artifact exists.
ALTER TABLE claim_export_jobs
  DROP CONSTRAINT claim_export_jobs_export_id_fkey;

CREATE INDEX claim_export_jobs_export_id_idx
  ON claim_export_jobs(agency_id,export_id) WHERE export_id IS NOT NULL;

COMMENT ON COLUMN claim_export_jobs.export_id IS
  'Historical identifier of the generated export; artifact availability is independently bounded by claim_exports expiry and retention.';

COMMIT;
