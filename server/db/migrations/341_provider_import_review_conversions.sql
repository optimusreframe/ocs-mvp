BEGIN;

ALTER TABLE public.import_batches
  DROP CONSTRAINT import_batches_source_mode_check,
  ADD CONSTRAINT import_batches_source_mode_check
    CHECK (source_mode IN ('demo_fixture','csv_upload','provider_sync_review'));

CREATE TABLE public.provider_import_review_conversions (
  agency_id uuid NOT NULL,
  proposal_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  created_by uuid NOT NULL,
  request_hash bytea NOT NULL CHECK (octet_length(request_hash)=32),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,proposal_id),
  UNIQUE (agency_id,batch_id),
  FOREIGN KEY (agency_id,proposal_id)
    REFERENCES public.provider_import_review_proposals(agency_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (agency_id,batch_id)
    REFERENCES public.import_batches(agency_id,id) ON DELETE RESTRICT
);

ALTER TABLE public.provider_import_review_conversions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_import_review_conversions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.provider_import_review_conversions
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());

REVOKE ALL ON public.provider_import_review_conversions FROM PUBLIC,ocs_app,ocs_provider_sync_worker;
GRANT SELECT,INSERT ON public.provider_import_review_conversions TO ocs_app;

COMMENT ON TABLE public.provider_import_review_conversions IS
  'Immutable tenant-scoped link from a provider-sync review proposal to a human-created Import Center draft; conversion never applies a claim.';

COMMIT;
