BEGIN;

CREATE TABLE public.provider_import_source_status (
  agency_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('ClaimWizard','Airtable','Google Sheets')),
  status text NOT NULL CHECK (status IN ('ready','source_changed')),
  source_changed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,source),
  FOREIGN KEY (agency_id,source)
    REFERENCES public.provider_import_sync_checkpoints(agency_id,source) ON DELETE RESTRICT,
  CHECK (status<>'source_changed' OR source_changed_at IS NOT NULL)
);

ALTER TABLE public.provider_import_source_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_import_source_status FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.provider_import_source_status
  USING (agency_id=app_current_agency()) WITH CHECK (agency_id=app_current_agency());

REVOKE ALL ON public.provider_import_source_status FROM PUBLIC,ocs_app,ocs_provider_sync_worker;
GRANT SELECT ON public.provider_import_source_status TO ocs_app;
GRANT SELECT,INSERT,UPDATE ON public.provider_import_source_status TO ocs_provider_sync_worker;
GRANT EXECUTE ON FUNCTION public.app_current_agency() TO ocs_provider_sync_worker;

COMMENT ON TABLE public.provider_import_source_status IS
  'Tenant-scoped operational status only. Contains no provider cursor, credentials, source values, or imported records; the API role can read but not mutate status, and the provider worker writes bounded status transitions.';

COMMIT;
