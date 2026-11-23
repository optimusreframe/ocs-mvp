BEGIN;

-- Tenant actors may edit only the agency settings exposed by scoped routes.
-- Agency creation stays inside the verified first-agency provisioning function;
-- tenant status and identity fields remain outside generic app-role mutation.
REVOKE INSERT,UPDATE ON public.agencies FROM ocs_app;
GRANT UPDATE (
  time_zone,
  settings_version,
  legal_name,
  contact_email,
  contact_phone,
  city,
  website,
  licensed_states,
  brand_color
) ON public.agencies TO ocs_app;

COMMIT;
