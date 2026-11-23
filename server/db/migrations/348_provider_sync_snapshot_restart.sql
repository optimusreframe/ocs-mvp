BEGIN;

ALTER TABLE public.provider_import_sync_checkpoints
  ADD COLUMN snapshot_generation integer NOT NULL DEFAULT 1
    CHECK (snapshot_generation BETWEEN 1 AND 2147483647);

ALTER TABLE public.provider_import_source_status
  ADD COLUMN checkpoint_version integer NOT NULL DEFAULT 1 CHECK (checkpoint_version > 0),
  ADD COLUMN snapshot_generation integer NOT NULL DEFAULT 1
    CHECK (snapshot_generation BETWEEN 1 AND 2147483647);

ALTER TABLE public.provider_import_review_proposals
  ADD COLUMN snapshot_generation integer NOT NULL DEFAULT 1
    CHECK (snapshot_generation BETWEEN 1 AND 2147483647);

CREATE TABLE public.provider_import_sync_restart_requests (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  agency_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('ClaimWizard','Airtable','Google Sheets')),
  expected_checkpoint_version integer NOT NULL CHECK (expected_checkpoint_version > 0),
  requested_by uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','superseded')),
  completed_generation integer CHECK (completed_generation BETWEEN 1 AND 2147483647),
  requested_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,id),
  FOREIGN KEY (agency_id,source)
    REFERENCES public.provider_import_sync_checkpoints(agency_id,source) ON DELETE RESTRICT,
  CHECK ((status='completed')=(completed_generation IS NOT NULL))
);

CREATE UNIQUE INDEX provider_import_sync_restart_pending_idx
  ON public.provider_import_sync_restart_requests(agency_id,source)
  WHERE status='pending';

CREATE INDEX provider_import_sync_restart_history_idx
  ON public.provider_import_sync_restart_requests(agency_id,source,requested_at DESC,id DESC);

ALTER TABLE public.provider_import_sync_restart_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_import_sync_restart_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.provider_import_sync_restart_requests
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());

REVOKE ALL ON public.provider_import_sync_restart_requests FROM PUBLIC,ocs_app,ocs_provider_sync_worker;
GRANT SELECT ON public.provider_import_sync_restart_requests TO ocs_app,ocs_provider_sync_worker;
GRANT INSERT (agency_id,source,expected_checkpoint_version,requested_by)
  ON public.provider_import_sync_restart_requests TO ocs_app;
GRANT UPDATE (status,completed_generation,updated_at)
  ON public.provider_import_sync_restart_requests TO ocs_provider_sync_worker;
GRANT EXECUTE ON FUNCTION public.app_current_agency() TO ocs_provider_sync_worker;

COMMENT ON TABLE public.provider_import_sync_restart_requests IS
  'Tenant-scoped human requests for a worker-owned fresh provider snapshot. The app may only insert requests; the worker fences by checkpoint version, advances the snapshot generation, and retains completed or superseded request history.';

COMMIT;
