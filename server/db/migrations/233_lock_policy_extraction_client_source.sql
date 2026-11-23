BEGIN;

GRANT SELECT (agency_id,id,client_id,document_id,requested_by,status,source_content_sha256,
  lease_actor_id,lease_token,lease_expires_at)
  ON policy_extraction_jobs TO ocs_policy_job_transition;
GRANT UPDATE (updated_at) ON documents TO ocs_policy_job_transition;
GRANT UPDATE (status) ON clients TO ocs_policy_job_transition;
GRANT UPDATE (status) ON memberships TO ocs_policy_job_transition;
GRANT UPDATE (status) ON agencies TO ocs_policy_job_transition;
GRANT UPDATE (capabilities) ON agency_role_capabilities TO ocs_policy_job_transition;
GRANT UPDATE (client_scope,claim_scope,mortgage_visibility) ON agency_access_policies TO ocs_policy_job_transition;

CREATE OR REPLACE FUNCTION app_read_leased_policy_extraction_source(p_agency_id uuid,p_job_id uuid,p_lease_token uuid)
RETURNS TABLE(job_id uuid,agency_id uuid,client_id uuid,document_id uuid,source_content_sha256 text,
  document_type text,classification text,visibility text,document_status text,scan_status text,
  storage_key text,media_type text,byte_size integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  worker record;
  requester_role text;
BEGIN
  IF (session_user<>'ocs_policy_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_policy_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency()
    OR p_job_id IS NULL OR p_lease_token IS NULL THEN
    RAISE EXCEPTION 'policy extraction source is not authorized' USING ERRCODE='42501';
  END IF;

  SELECT identity.agency_id,identity.worker_actor_id INTO worker
  FROM public.policy_extraction_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active'
  FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker.worker_actor_id::text THEN
    RAISE EXCEPTION 'policy extraction worker identity is not active' USING ERRCODE='42501';
  END IF;

  PERFORM 1 FROM public.agencies agency
  WHERE agency.id=p_agency_id AND agency.status='active'
  FOR SHARE;

  SELECT membership.role INTO requester_role
  FROM public.policy_extraction_jobs job
  JOIN public.memberships membership ON membership.agency_id=job.agency_id
    AND membership.user_id=job.requested_by AND membership.status='active'
  WHERE job.agency_id=p_agency_id AND job.id=p_job_id AND job.status='processing'
    AND job.lease_token=p_lease_token AND job.lease_actor_id=worker.worker_actor_id
    AND job.lease_expires_at>clock_timestamp()
  FOR SHARE OF job,membership;
  IF FOUND AND requester_role<>'agency_admin' THEN
    PERFORM 1 FROM public.agency_role_capabilities capability
    WHERE capability.agency_id=p_agency_id AND capability.role=requester_role
    FOR SHARE;
    PERFORM 1 FROM public.agency_access_policies policy
    WHERE policy.agency_id=p_agency_id AND policy.role=requester_role
    FOR SHARE;
  END IF;

  RETURN QUERY
  SELECT job.id,job.agency_id,job.client_id,job.document_id,job.source_content_sha256::text,
    document.document_type,document.classification,document.visibility,document.status,document.scan_status,
    document.storage_key,document.media_type,document.byte_size::integer
  FROM public.policy_extraction_jobs job
  JOIN public.documents document ON document.agency_id=job.agency_id AND document.id=job.document_id AND document.client_id=job.client_id
  JOIN public.clients client ON client.agency_id=job.agency_id AND client.id=job.client_id
  JOIN public.agencies agency ON agency.id=job.agency_id AND agency.status='active'
  JOIN public.memberships membership ON membership.agency_id=job.agency_id AND membership.user_id=job.requested_by AND membership.status='active'
  LEFT JOIN public.agency_role_capabilities role_capability ON role_capability.agency_id=membership.agency_id AND role_capability.role=membership.role
  WHERE job.agency_id=p_agency_id AND job.id=p_job_id AND job.status='processing'
    AND job.lease_token=p_lease_token AND job.lease_actor_id=worker.worker_actor_id
    AND job.lease_expires_at>clock_timestamp()
    AND client.status='active'
    AND document.document_type='policy_source' AND document.classification='internal' AND document.visibility='internal'
    AND document.status='available_internal' AND document.scan_status='clean'
    AND document.content_sha256=job.source_content_sha256
    AND document.media_type IN ('application/pdf','image/jpeg','image/png')
    AND document.byte_size BETWEEN 1 AND 10485760
    AND (membership.role='agency_admin' OR COALESCE(role_capability.capabilities,'{}'::text[]) @> ARRAY['clients.read','documents.read','documents.extract']::text[])
    AND (membership.role='agency_admin' OR client.created_by=membership.user_id
      OR EXISTS(SELECT 1 FROM public.agency_access_policies policy WHERE policy.agency_id=job.agency_id
        AND policy.role=membership.role AND policy.client_scope='agency_wide')
      OR EXISTS(SELECT 1 FROM public.claims visible_claim WHERE visible_claim.agency_id=job.agency_id
        AND visible_claim.client_id=job.client_id AND (visible_claim.assignee_membership_id=membership.id
          OR visible_claim.created_by=membership.user_id
          OR EXISTS(SELECT 1 FROM public.agency_access_policies policy WHERE policy.agency_id=job.agency_id
            AND policy.role=membership.role AND policy.claim_scope='agency_wide'))))
    AND (document.claim_id IS NULL OR membership.role='agency_admin'
      OR EXISTS(SELECT 1 FROM public.claims linked_claim WHERE linked_claim.agency_id=job.agency_id
        AND linked_claim.id=document.claim_id AND (linked_claim.assignee_membership_id=membership.id
          OR linked_claim.created_by=membership.user_id
          OR EXISTS(SELECT 1 FROM public.agency_access_policies policy WHERE policy.agency_id=job.agency_id
            AND policy.role=membership.role AND policy.claim_scope='agency_wide'))))
    AND (membership.role='agency_admin' OR EXISTS(SELECT 1 FROM public.agency_access_policies policy
      WHERE policy.agency_id=job.agency_id AND policy.role=membership.role AND policy.mortgage_visibility='visible'))
  FOR SHARE OF job,document,client,membership;
END
$$;

ALTER FUNCTION app_read_leased_policy_extraction_source(uuid,uuid,uuid) OWNER TO ocs_policy_job_transition;
REVOKE ALL ON FUNCTION app_read_leased_policy_extraction_source(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_read_leased_policy_extraction_source(uuid,uuid,uuid) TO ocs_policy_worker;

COMMENT ON FUNCTION app_read_leased_policy_extraction_source(uuid,uuid,uuid) IS
  'Revalidates a live worker lease and its requester/source permissions immediately before reading private bytes; locks agency, requester membership, role capabilities, access policy, source, client, and lease rows for the caller transaction. Returns metadata only, never document bytes.';

COMMIT;
