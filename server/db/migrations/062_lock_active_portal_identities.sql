BEGIN;

CREATE FUNCTION app_lock_portal_identity(p_agency_id uuid,p_policyholder_id uuid,p_identity_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE locked_identity uuid;
BEGIN
  IF p_agency_id IS NULL OR p_policyholder_id IS NULL OR p_identity_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT identity_link.identity_id INTO locked_identity
  FROM public.policyholder_portal_identities identity_link
  JOIN public.policyholders policyholder
    ON policyholder.agency_id=identity_link.agency_id AND policyholder.id=identity_link.policyholder_id
  JOIN public.agencies agency
    ON agency.id=identity_link.agency_id
  JOIN public.auth_principals principal
    ON principal.id=identity_link.identity_id
  WHERE identity_link.agency_id=p_agency_id AND identity_link.agency_id=public.app_current_agency()
    AND identity_link.policyholder_id=p_policyholder_id AND identity_link.identity_id=p_identity_id
    AND identity_link.status='active' AND policyholder.status='active' AND agency.status='active' AND principal.status='active'
  FOR SHARE OF identity_link,policyholder,agency,principal;

  RETURN FOUND;
END
$$;

CREATE FUNCTION app_lock_mitigation_identity(p_agency_id uuid,p_partner_id uuid,p_identity_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE locked_identity uuid;
BEGIN
  IF p_agency_id IS NULL OR p_partner_id IS NULL OR p_identity_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT identity_link.identity_id INTO locked_identity
  FROM public.mitigation_partner_identities identity_link
  JOIN public.mitigation_partners partner
    ON partner.agency_id=identity_link.agency_id AND partner.id=identity_link.partner_id
  JOIN public.agencies agency
    ON agency.id=identity_link.agency_id
  JOIN public.auth_principals principal
    ON principal.id=identity_link.identity_id
  WHERE identity_link.agency_id=p_agency_id AND identity_link.agency_id=public.app_current_agency()
    AND identity_link.partner_id=p_partner_id AND identity_link.identity_id=p_identity_id
    AND identity_link.status='active' AND partner.status='active' AND agency.status='active' AND principal.status='active'
  FOR SHARE OF identity_link,partner,agency,principal;

  RETURN FOUND;
END
$$;

REVOKE ALL ON FUNCTION app_lock_portal_identity(uuid,uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_lock_mitigation_identity(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_lock_portal_identity(uuid,uuid,uuid) TO ocs_app;
GRANT EXECUTE ON FUNCTION app_lock_mitigation_identity(uuid,uuid,uuid) TO ocs_app;
COMMENT ON FUNCTION app_lock_portal_identity(uuid,uuid,uuid) IS
  'Locks an active portal identity, policyholder, agency, and principal for the lifetime of the caller transaction so revocation cannot race a customer operation.';
COMMENT ON FUNCTION app_lock_mitigation_identity(uuid,uuid,uuid) IS
  'Locks an active mitigation identity, partner, agency, and principal for the lifetime of the caller transaction so revocation cannot race a partner operation.';

COMMIT;
