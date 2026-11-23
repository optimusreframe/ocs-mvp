BEGIN;

-- The provider worker reads only the policy fields needed to gate Gmail
-- attachment fetches. API administration permissions remain unchanged.
REVOKE ALL ON public.agency_email_attachment_policies FROM PUBLIC,ocs_provider_sync_worker;
GRANT SELECT (agency_id,enabled,allowed_media_types,allowed_extensions,category_extensions,max_attachment_bytes,version)
  ON public.agency_email_attachment_policies TO ocs_provider_sync_worker;
GRANT EXECUTE ON FUNCTION public.app_current_agency() TO ocs_provider_sync_worker;

CREATE POLICY provider_sync_worker_attachment_policy
  ON public.agency_email_attachment_policies AS RESTRICTIVE FOR SELECT TO ocs_provider_sync_worker
  USING (agency_id=public.app_current_agency());

COMMENT ON POLICY provider_sync_worker_attachment_policy ON public.agency_email_attachment_policies IS
  'Provider sync reads only attachment policy metadata for the agency bound to the dedicated worker database session.';

COMMIT;
