BEGIN;

CREATE TABLE public.provider_import_review_proposals (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  agency_id uuid NOT NULL REFERENCES public.agencies(id) ON DELETE RESTRICT,
  source text NOT NULL CHECK (source IN ('ClaimWizard','Airtable','Google Sheets')),
  page_key text NOT NULL CHECK (page_key ~ '^[a-f0-9]{64}$'),
  checkpoint_version integer NOT NULL CHECK (checkpoint_version > 0),
  worker_runtime_id uuid NOT NULL,
  items jsonb NOT NULL CHECK (
    jsonb_typeof(items)='array'
    AND jsonb_array_length(items) BETWEEN 1 AND 100
    AND octet_length(items::text)<=262144
  ),
  item_count integer NOT NULL CHECK (item_count BETWEEN 1 AND 100),
  payload_hash bytea NOT NULL CHECK (octet_length(payload_hash)=32),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id),
  UNIQUE (agency_id,source,page_key),
  FOREIGN KEY (agency_id,source)
    REFERENCES public.provider_import_sync_checkpoints(agency_id,source) ON DELETE RESTRICT,
  CHECK (jsonb_array_length(items)=item_count)
);

CREATE INDEX provider_import_review_proposals_pending_idx
  ON public.provider_import_review_proposals(agency_id,created_at DESC,id DESC);

ALTER TABLE public.provider_import_review_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_import_review_proposals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.provider_import_review_proposals
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());

REVOKE ALL ON public.provider_import_review_proposals FROM PUBLIC,ocs_app,ocs_provider_sync_worker;
GRANT SELECT ON public.provider_import_review_proposals TO ocs_app;
GRANT SELECT,INSERT ON public.provider_import_review_proposals TO ocs_provider_sync_worker;
GRANT EXECUTE ON FUNCTION public.app_current_agency() TO ocs_provider_sync_worker;

COMMENT ON TABLE public.provider_import_review_proposals IS
  'Immutable tenant-scoped provider page proposals for human review. Stores only the allowlisted projection, requires worker capability to insert, permits authorized API reads, and never applies claims.';

COMMIT;
