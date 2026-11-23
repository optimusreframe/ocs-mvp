BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_policy_worker') THEN
    CREATE ROLE ocs_policy_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;

ALTER ROLE ocs_policy_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO ocs_policy_worker;

CREATE TABLE policy_extraction_worker_identities (
  agency_id uuid NOT NULL REFERENCES agencies(id),
  db_role name NOT NULL,
  worker_actor_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id,db_role),
  UNIQUE (agency_id,worker_actor_id)
);

ALTER TABLE policy_extraction_worker_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_extraction_worker_identities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON policy_extraction_worker_identities
  USING (agency_id=app_current_agency())
  WITH CHECK (agency_id=app_current_agency());

GRANT SELECT (id,status) ON agencies TO ocs_policy_job_transition;
GRANT SELECT (agency_id,id,client_id,claim_id,document_type,classification,visibility,status,scan_status,content_sha256,storage_key,media_type,byte_size)
  ON documents TO ocs_policy_job_transition;
GRANT SELECT (agency_id,id,status,created_by) ON clients TO ocs_policy_job_transition;
GRANT SELECT (id,agency_id,user_id,role,status) ON memberships TO ocs_policy_job_transition;
GRANT SELECT (agency_id,role,capabilities) ON agency_role_capabilities TO ocs_policy_job_transition;
GRANT SELECT (agency_id,role,client_scope,claim_scope,mortgage_visibility) ON agency_access_policies TO ocs_policy_job_transition;
GRANT SELECT (agency_id,id,client_id,created_by,assignee_membership_id) ON claims TO ocs_policy_job_transition;
GRANT SELECT (agency_id,db_role,worker_actor_id,status) ON policy_extraction_worker_identities TO ocs_policy_job_transition;
GRANT UPDATE (status) ON policy_extraction_worker_identities TO ocs_policy_job_transition;
GRANT SELECT (source_content_sha256,lease_actor_id,lease_token,lease_expires_at)
  ON policy_extraction_jobs TO ocs_policy_job_transition;
GRANT UPDATE (status,attempts,available_at,lease_actor_id,lease_token,lease_expires_at,failure_code,updated_at)
  ON policy_extraction_jobs TO ocs_policy_job_transition;
GRANT INSERT (id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
  ON audit_events TO ocs_policy_job_transition;
GRANT EXECUTE ON FUNCTION app_current_agency() TO ocs_policy_job_transition;

CREATE FUNCTION app_lease_policy_extraction_job(p_agency_id uuid,p_lease_seconds integer,p_max_attempts integer)
RETURNS TABLE(id uuid,agency_id uuid,client_id uuid,document_id uuid,source_content_sha256 text,status text,
  attempts integer,lease_actor_id uuid,lease_token uuid,lease_expires_at timestamptz,storage_key text,
  media_type text,byte_size integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  worker record;
  candidate record;
  leased record;
  now_at timestamptz := clock_timestamp();
BEGIN
  IF (session_user<>'ocs_policy_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_policy_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency()
    OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 30 AND 900
    OR p_max_attempts IS NULL OR p_max_attempts NOT BETWEEN 1 AND 10 THEN
    RAISE EXCEPTION 'policy extraction lease is not authorized' USING ERRCODE='42501';
  END IF;

  SELECT identity.agency_id,identity.worker_actor_id INTO worker
  FROM public.policy_extraction_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active'
  FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker.worker_actor_id::text THEN
    RAISE EXCEPTION 'policy extraction worker identity is not active' USING ERRCODE='42501';
  END IF;

  WITH exhausted AS (
    SELECT job.agency_id,job.id,job.lease_actor_id,job.attempts
    FROM public.policy_extraction_jobs job
    WHERE job.agency_id=p_agency_id AND job.status='processing'
      AND job.lease_expires_at<=now_at AND job.attempts>=p_max_attempts
    ORDER BY job.lease_expires_at,job.id
    FOR UPDATE OF job SKIP LOCKED
    LIMIT 1
  ), failed AS (
    UPDATE public.policy_extraction_jobs job
    SET status='failed',failure_code='worker_interrupted',lease_actor_id=NULL,lease_token=NULL,
      lease_expires_at=NULL,updated_at=now_at
    FROM exhausted
    WHERE job.agency_id=exhausted.agency_id AND job.id=exhausted.id
    RETURNING job.agency_id,job.id,exhausted.lease_actor_id,exhausted.attempts
  )
  INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
  SELECT gen_random_uuid(),failed.agency_id,COALESCE(failed.lease_actor_id,worker.worker_actor_id),
    'policy.extraction_job.failed','policy_extraction_job',failed.id,'failure',
    jsonb_build_object('status','failed','attempt',failed.attempts,'failureCode','worker_interrupted'),gen_random_uuid()::text
  FROM failed;

  SELECT job.id,job.agency_id,job.client_id,job.document_id,job.source_content_sha256,job.status,
    job.attempts,job.lease_actor_id,job.lease_token,job.lease_expires_at,
    document.storage_key,document.media_type,document.byte_size
  INTO candidate
  FROM public.policy_extraction_jobs job
  JOIN public.documents document ON document.agency_id=job.agency_id AND document.id=job.document_id AND document.client_id=job.client_id
  JOIN public.clients client ON client.agency_id=job.agency_id AND client.id=job.client_id
  JOIN public.agencies agency ON agency.id=job.agency_id AND agency.status='active'
  JOIN public.memberships membership ON membership.agency_id=job.agency_id AND membership.user_id=job.requested_by AND membership.status='active'
  LEFT JOIN public.agency_role_capabilities role_capability ON role_capability.agency_id=membership.agency_id AND role_capability.role=membership.role
  WHERE job.agency_id=p_agency_id
    AND ((job.status='queued' AND job.available_at<=now_at)
      OR (job.status='processing' AND job.lease_expires_at<=now_at AND job.attempts<p_max_attempts))
    AND client.status='active'
    AND document.document_type='policy_source' AND document.classification='internal' AND document.visibility='internal'
    AND document.status='available_internal' AND document.scan_status='clean'
    AND document.content_sha256=job.source_content_sha256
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
  ORDER BY CASE WHEN job.status='processing' THEN job.lease_expires_at ELSE job.available_at END,job.created_at,job.id
  FOR UPDATE OF job SKIP LOCKED
  LIMIT 1;

  IF NOT FOUND THEN RETURN; END IF;

  UPDATE public.policy_extraction_jobs job
  SET status='processing',attempts=job.attempts+1,lease_actor_id=worker.worker_actor_id,
    lease_token=gen_random_uuid(),lease_expires_at=now_at+(p_lease_seconds*interval '1 second'),
    failure_code=NULL,updated_at=now_at
  WHERE job.agency_id=candidate.agency_id AND job.id=candidate.id
  RETURNING job.id,job.agency_id,job.client_id,job.document_id,job.source_content_sha256,job.status,
    job.attempts,job.lease_actor_id,job.lease_token,job.lease_expires_at,
    candidate.storage_key,candidate.media_type,candidate.byte_size INTO leased;

  INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
  VALUES(gen_random_uuid(),leased.agency_id,worker.worker_actor_id,
    CASE WHEN candidate.status='processing' THEN 'policy.extraction_job.lease_reclaimed' ELSE 'policy.extraction_job.leased' END,
    'policy_extraction_job',leased.id,'success',jsonb_build_object('status','processing','attempt',leased.attempts),gen_random_uuid()::text);

  RETURN QUERY SELECT leased.id,leased.agency_id,leased.client_id,leased.document_id,leased.source_content_sha256::text,
    leased.status,leased.attempts,leased.lease_actor_id,leased.lease_token,leased.lease_expires_at,
    leased.storage_key,leased.media_type,leased.byte_size::integer;
END
$$;

ALTER FUNCTION app_lease_policy_extraction_job(uuid,integer,integer) OWNER TO ocs_policy_job_transition;
REVOKE ALL ON FUNCTION app_lease_policy_extraction_job(uuid,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_lease_policy_extraction_job(uuid,integer,integer) TO ocs_policy_worker;

COMMENT ON TABLE policy_extraction_worker_identities IS
  'Privately provisioned mapping from an authenticated database worker role to one agency and one non-human audit actor; no application or worker role can manage it.';
COMMENT ON ROLE ocs_policy_worker IS
  'No-login capability role; external worker login aliases must be explicitly provisioned and receive only the lease function.';

COMMIT;
