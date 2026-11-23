BEGIN;

CREATE OR REPLACE FUNCTION app_read_leased_claim_export_rows(p_agency_id uuid,p_job_id uuid,p_lease_token uuid)
RETURNS TABLE(claim_id uuid,claim_number text,client_name text,loss_date text,loss_type text,region text,
  status text,stage text,updated_at text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
AS $$
DECLARE worker record; job record; requester_role text;
BEGIN
  IF (session_user<>'ocs_claim_export_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_claim_export_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency() OR p_job_id IS NULL OR p_lease_token IS NULL THEN
    RAISE EXCEPTION 'claim export source is not authorized' USING ERRCODE='42501';
  END IF;

  SELECT identity.agency_id,identity.worker_actor_id INTO worker
  FROM public.claim_export_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active'
  FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker.worker_actor_id::text THEN
    RAISE EXCEPTION 'claim export worker identity is not active' USING ERRCODE='42501';
  END IF;

  SELECT candidate.id,candidate.created_by,candidate.membership_id,candidate.filters,
    candidate.lease_expires_at
  INTO job FROM public.claim_export_jobs candidate
  WHERE candidate.agency_id=p_agency_id AND candidate.id=p_job_id AND candidate.status='processing'
    AND candidate.lease_token=p_lease_token AND candidate.lease_actor_id=worker.worker_actor_id
    AND candidate.lease_expires_at>clock_timestamp()
  FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;

  PERFORM 1 FROM public.agencies agency WHERE agency.id=p_agency_id AND agency.status='active' FOR SHARE;
  SELECT membership.role INTO requester_role
  FROM public.memberships membership
  WHERE membership.agency_id=p_agency_id AND membership.id=job.membership_id
    AND membership.user_id=job.created_by AND membership.status='active'
  FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  IF requester_role<>'agency_admin' THEN
    PERFORM 1 FROM public.agency_role_capabilities capability
    WHERE capability.agency_id=p_agency_id AND capability.role=requester_role
    FOR SHARE;
    PERFORM 1 FROM public.agency_access_policies policy
    WHERE policy.agency_id=p_agency_id AND policy.role=requester_role
    FOR SHARE;
  END IF;

  RETURN QUERY
  SELECT claim.id,COALESCE(claim.claim_number,'OCS-'||upper(left(claim.id::text,8))),client.display_name::text,
    to_char(claim.loss_date,'YYYY-MM-DD'),claim.loss_type,claim.region::text,claim.status,claim.stage,
    to_char(claim.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  FROM public.claims claim
  JOIN public.clients client ON client.agency_id=claim.agency_id AND client.id=claim.client_id
  JOIN public.agencies agency ON agency.id=p_agency_id AND agency.status='active'
  JOIN public.memberships membership ON membership.agency_id=p_agency_id AND membership.id=job.membership_id
    AND membership.user_id=job.created_by AND membership.status='active'
  LEFT JOIN public.agency_role_capabilities capability ON capability.agency_id=membership.agency_id AND capability.role=membership.role
  WHERE job.lease_expires_at>clock_timestamp()
    AND claim.agency_id=p_agency_id AND claim.status<>'deleted' AND client.status<>'deleted'
    AND (membership.role='agency_admin' OR COALESCE(capability.capabilities,'{}'::text[]) @> ARRAY['claims.read']::text[])
    AND (membership.role='agency_admin' OR claim.assignee_membership_id=membership.id OR claim.created_by=membership.user_id
      OR EXISTS(SELECT 1 FROM public.agency_access_policies access WHERE access.agency_id=p_agency_id
        AND access.role=membership.role AND access.claim_scope='agency_wide'))
    AND (membership.role='agency_admin' OR client.created_by=membership.user_id
      OR EXISTS(SELECT 1 FROM public.agency_access_policies access WHERE access.agency_id=p_agency_id
        AND access.role=membership.role AND access.client_scope='agency_wide')
      OR EXISTS(SELECT 1 FROM public.claims scoped_claim WHERE scoped_claim.agency_id=client.agency_id
        AND scoped_claim.client_id=client.id AND (scoped_claim.assignee_membership_id=membership.id
          OR scoped_claim.created_by=membership.user_id OR EXISTS(SELECT 1 FROM public.agency_access_policies claim_access
            WHERE claim_access.agency_id=scoped_claim.agency_id AND claim_access.role=membership.role
              AND claim_access.claim_scope='agency_wide'))))
    AND (job.filters->>'fromDate' IS NULL OR claim.created_at>=((job.filters->>'fromDate')::date::timestamp AT TIME ZONE 'UTC'))
    AND (job.filters->>'toDate' IS NULL OR claim.created_at<(((job.filters->>'toDate')::date+1)::timestamp AT TIME ZONE 'UTC'))
    AND (job.filters->>'assigneeMembershipId' IS NULL OR claim.assignee_membership_id=(job.filters->>'assigneeMembershipId')::uuid)
    AND (job.filters->>'lossType' IS NULL OR claim.loss_type=job.filters->>'lossType')
    AND (job.filters->>'region' IS NULL OR claim.region=job.filters->>'region')
  ORDER BY claim.updated_at DESC,claim.id DESC LIMIT 1001 FOR SHARE OF claim,client;
END
$$;

ALTER FUNCTION app_read_leased_claim_export_rows(uuid,uuid,uuid) OWNER TO ocs_claim_export_transition;
REVOKE ALL ON FUNCTION app_read_leased_claim_export_rows(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_read_leased_claim_export_rows(uuid,uuid,uuid) TO ocs_claim_export_worker;

COMMENT ON FUNCTION app_read_leased_claim_export_rows(uuid,uuid,uuid) IS
  'Revalidates the live export lease after requester-scope locks are acquired and immediately before returning rows; expired leases return no claim data. Creation date filters use explicit UTC day boundaries, independent of session timezone.';

COMMIT;
