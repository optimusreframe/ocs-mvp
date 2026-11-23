BEGIN;

CREATE FUNCTION app_authorize_active_support_claim_read(
  p_session_hash bytea,
  p_agency_id uuid,
  p_claim_id uuid
)
RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  actor_id uuid;
  policy_enabled boolean;
  claim_found boolean;
  grant_found boolean;
BEGIN
  IF p_session_hash IS NULL OR octet_length(p_session_hash)<>32 OR p_agency_id IS NULL OR p_claim_id IS NULL
    OR p_agency_id IS DISTINCT FROM nullif(current_setting('ocs.agency_id',true),'')::uuid THEN
    RETURN false;
  END IF;

  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.support_access.request');
  IF actor_id IS NULL THEN RETURN false; END IF;

  SELECT agency.status='active' AND claim.status NOT IN ('closed','deleted') INTO claim_found
    FROM public.claims AS claim
    JOIN public.clients AS client ON client.agency_id=claim.agency_id AND client.id=claim.client_id AND client.status<>'deleted'
    JOIN public.agencies AS agency ON agency.id=claim.agency_id
    WHERE claim.agency_id=p_agency_id AND claim.id=p_claim_id
    FOR SHARE OF agency,client,claim;
  IF NOT coalesce(claim_found,false) THEN RETURN false; END IF;

  SELECT policy.enabled INTO policy_enabled FROM public.agency_support_access_policies AS policy
    WHERE policy.agency_id=p_agency_id FOR SHARE;
  IF NOT coalesce(policy_enabled,false) THEN RETURN false; END IF;

  PERFORM grant_row.id FROM public.support_access_grants AS grant_row
    WHERE grant_row.agency_id=p_agency_id AND grant_row.claim_id=p_claim_id AND grant_row.requester_id=actor_id
      AND grant_row.status='active' AND grant_row.expires_at>clock_timestamp()
      AND 'claim.read'=ANY(grant_row.approved_capabilities)
    FOR SHARE OF grant_row;
  grant_found:=FOUND;
  RETURN grant_found;
END
$$;

REVOKE ALL ON FUNCTION app_authorize_active_support_claim_read(bytea,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_authorize_active_support_claim_read(bytea,uuid,uuid) TO ocs_app;

COMMENT ON FUNCTION app_authorize_active_support_claim_read(bytea,uuid,uuid) IS
  'Authorizes only an active platform operator own grant for one exact claim read; locks tenant policy, claim/client, session/operator and grant until the surrounding transaction ends.';

COMMIT;
