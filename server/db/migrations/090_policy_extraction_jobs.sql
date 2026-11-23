BEGIN;

CREATE TABLE policy_extraction_jobs (
  id uuid NOT NULL,
  agency_id uuid NOT NULL REFERENCES agencies(id),
  client_id uuid NOT NULL,
  document_id uuid NOT NULL,
  requested_by uuid NOT NULL,
  source_content_sha256 char(64) NOT NULL CHECK (source_content_sha256 ~ '^[0-9a-f]{64}$'),
  idempotency_key_hash char(64) NOT NULL CHECK (idempotency_key_hash ~ '^[0-9a-f]{64}$'),
  request_hash char(64) NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','succeeded','failed','cancelled')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 10),
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  draft_id uuid,
  source_provider text,
  source_model text,
  source_engine_version text,
  failure_code text CHECK (failure_code IS NULL OR failure_code IN (
    'provider_unavailable','timeout','rate_limited','worker_interrupted','provider_rejected',
    'invalid_result','source_changed','permission_changed','cancelled'
  )),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id),
  UNIQUE (agency_id,requested_by,idempotency_key_hash),
  FOREIGN KEY (agency_id,client_id) REFERENCES clients(agency_id,id),
  FOREIGN KEY (agency_id,document_id,client_id) REFERENCES documents(agency_id,id,client_id),
  FOREIGN KEY (agency_id,draft_id) REFERENCES policy_extraction_drafts(agency_id,id),
  CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL)),
  CHECK (
    (status='queued' AND lease_token IS NULL AND draft_id IS NULL
      AND source_provider IS NULL AND source_model IS NULL AND source_engine_version IS NULL
      AND (failure_code IS NULL OR failure_code IN ('provider_unavailable','timeout','rate_limited','worker_interrupted')))
    OR
    (status='processing' AND lease_token IS NOT NULL AND attempts BETWEEN 1 AND 10 AND draft_id IS NULL
      AND source_provider IS NULL AND source_model IS NULL AND source_engine_version IS NULL AND failure_code IS NULL)
    OR
    (status='succeeded' AND lease_token IS NULL AND draft_id IS NOT NULL AND failure_code IS NULL
      AND source_provider IS NOT NULL AND source_provider IN ('openai','anthropic')
      AND source_model IS NOT NULL
      AND source_model ~ '^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$'
      AND source_engine_version IS NOT NULL
      AND source_engine_version ~ '^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$')
    OR
    (status='failed' AND lease_token IS NULL AND draft_id IS NULL AND failure_code IS NOT NULL AND failure_code<>'cancelled'
      AND source_provider IS NULL AND source_model IS NULL AND source_engine_version IS NULL)
    OR
    (status='cancelled' AND lease_token IS NULL AND draft_id IS NULL AND failure_code='cancelled'
      AND source_provider IS NULL AND source_model IS NULL AND source_engine_version IS NULL)
  )
);

CREATE INDEX policy_extraction_jobs_queue_idx
  ON policy_extraction_jobs(agency_id,available_at,created_at,id)
  WHERE status='queued';
CREATE INDEX policy_extraction_jobs_client_idx
  ON policy_extraction_jobs(agency_id,client_id,created_at DESC,id DESC);

ALTER TABLE policy_extraction_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_extraction_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON policy_extraction_jobs
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());

-- The web role can create a tenant-bound intent and read its state. It cannot
-- claim, complete, retry, or cancel work by directly changing a row.
GRANT SELECT,INSERT ON policy_extraction_jobs TO ocs_app;

COMMENT ON TABLE policy_extraction_jobs IS
  'Tenant-scoped asynchronous policy extraction intents. No source bytes, candidate values, provider errors, or secrets are stored here.';
COMMENT ON COLUMN policy_extraction_jobs.idempotency_key_hash IS
  'SHA-256 digest of caller idempotency key; raw key is not retained.';
COMMENT ON COLUMN policy_extraction_jobs.request_hash IS
  'SHA-256 digest binding client, document, and verified source hash for idempotency replay.';
COMMENT ON COLUMN policy_extraction_jobs.failure_code IS
  'Closed, non-sensitive failure category only; provider text and source content are never retained.';

COMMIT;
