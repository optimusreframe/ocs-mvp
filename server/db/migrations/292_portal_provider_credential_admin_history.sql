BEGIN;

CREATE INDEX portal_provider_credential_verification_admin_history_idx
  ON public.portal_provider_credential_verification_events(agency_id,recorded_at DESC,verification_id DESC)
  INCLUDE(provider,result,prior_credential_row_version,resulting_status,resulting_credential_row_version,checked_at);

CREATE FUNCTION public.app_list_portal_provider_credential_verification_history(
  p_agency_id uuid,p_limit integer,p_before_recorded_at timestamptz,p_before_verification_id uuid,p_provider text
) RETURNS TABLE(verification_id uuid,provider text,result text,prior_credential_row_version integer,
  resulting_status text,resulting_credential_row_version integer,checked_at timestamptz,recorded_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 101
    OR ((p_before_recorded_at IS NULL)<>(p_before_verification_id IS NULL))
    OR (p_provider IS NOT NULL AND p_provider NOT IN ('gmail','vonage')) THEN
    RAISE EXCEPTION 'portal provider verification history lookup is invalid' USING ERRCODE='42501';
  END IF;
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF actor_id IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.memberships membership JOIN public.agencies agency ON agency.id=membership.agency_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id AND membership.role='agency_admin'
      AND membership.status='active' AND agency.status='active'
  ) THEN
    RAISE EXCEPTION 'active tenant administrator is required' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT event.verification_id,event.provider,event.result,event.prior_credential_row_version,
      event.resulting_status,event.resulting_credential_row_version,event.checked_at,event.recorded_at
    FROM public.portal_provider_credential_verification_events event
    WHERE event.agency_id=p_agency_id AND (p_provider IS NULL OR event.provider=p_provider)
      AND (p_before_recorded_at IS NULL OR (event.recorded_at,event.verification_id)<(p_before_recorded_at,p_before_verification_id))
    ORDER BY event.recorded_at DESC,event.verification_id DESC LIMIT p_limit;
END $$;
ALTER FUNCTION public.app_list_portal_provider_credential_verification_history(uuid,integer,timestamptz,uuid,text)
  OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_list_portal_provider_credential_verification_history(uuid,integer,timestamptz,uuid,text)
  FROM PUBLIC,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_list_portal_provider_credential_verification_history(uuid,integer,timestamptz,uuid,text)
  TO ocs_app;
COMMENT ON FUNCTION public.app_list_portal_provider_credential_verification_history(uuid,integer,timestamptz,uuid,text) IS
  'Allowlisted, paginated tenant Admin projection of immutable verification outcomes. Omits credential versions, secret locators, checked reference counts, worker IDs, and adapter details.';

COMMIT;
