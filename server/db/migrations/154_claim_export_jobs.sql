BEGIN;

CREATE TABLE claim_export_jobs (
  id uuid PRIMARY KEY,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  created_by uuid NOT NULL,
  membership_id uuid NOT NULL,
  filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','processing','ready','failed','cancelled')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_actor_id uuid,
  lease_token uuid,
  lease_expires_at timestamptz,
  failure_code text CHECK (failure_code IN ('storage_unavailable','worker_interrupted','permission_changed','source_changed','limit_exceeded','cancelled')),
  export_id uuid REFERENCES claim_exports(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (agency_id,membership_id) REFERENCES memberships(agency_id,id),
  CHECK (jsonb_typeof(filters)='object'
    AND (filters-ARRAY['fromDate','toDate','assigneeMembershipId','lossType','region']::text[])='{}'::jsonb
    AND (NOT (filters ? 'fromDate') OR jsonb_typeof(filters->'fromDate')='null' OR filters->>'fromDate' ~ '^\d{4}-\d{2}-\d{2}$')
    AND (NOT (filters ? 'toDate') OR jsonb_typeof(filters->'toDate')='null' OR filters->>'toDate' ~ '^\d{4}-\d{2}-\d{2}$')
    AND (NOT (filters ? 'assigneeMembershipId') OR jsonb_typeof(filters->'assigneeMembershipId')='null' OR jsonb_typeof(filters->'assigneeMembershipId')='string')
    AND (NOT (filters ? 'lossType') OR jsonb_typeof(filters->'lossType')='null' OR filters->>'lossType' IN ('water','mold','wind','hurricane','fire','other'))
    AND (NOT (filters ? 'region') OR jsonb_typeof(filters->'region')='null' OR filters->>'region' ~ '^[A-Z]{2}$')
    AND ((filters->>'fromDate' IS NULL)=(filters->>'toDate' IS NULL))),
  CHECK ((status='processing')=(lease_actor_id IS NOT NULL AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)),
  CHECK (status='processing' OR (lease_actor_id IS NULL AND lease_token IS NULL AND lease_expires_at IS NULL)),
  CHECK ((status='ready')=(export_id IS NOT NULL)),
  CHECK ((status='queued' AND (failure_code IS NULL OR failure_code IN ('storage_unavailable','worker_interrupted')))
    OR (status IN ('processing','ready') AND failure_code IS NULL)
    OR (status='failed' AND failure_code IN ('permission_changed','source_changed','limit_exceeded'))
    OR (status='cancelled' AND failure_code='cancelled'))
);

CREATE INDEX claim_export_jobs_requester_idx ON claim_export_jobs(agency_id,created_by,created_at DESC,id DESC);
CREATE INDEX claim_export_jobs_queue_idx ON claim_export_jobs(agency_id,status,available_at,created_at,id)
  WHERE status IN ('queued','processing');

ALTER TABLE claim_export_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_export_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON claim_export_jobs
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());
REVOKE ALL ON claim_export_jobs FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE ON claim_export_jobs TO ocs_app;

COMMENT ON TABLE claim_export_jobs IS
  'Tenant-scoped durable claims export queue. Stores only bounded filter metadata and lifecycle state; downloadable bytes remain in claim_exports private storage.';

COMMIT;
