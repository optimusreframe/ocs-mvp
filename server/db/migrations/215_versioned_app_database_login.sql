BEGIN;

-- Versioned LOGIN roles are granted membership in ocs_app and start sessions
-- with `options=-c role=ocs_app`. Keep the one app function that historically
-- required session_user to accept the effective role as well.
CREATE OR REPLACE FUNCTION app_cancel_policy_extraction_job(
  p_agency_id uuid,p_job_id uuid,p_actor_id uuid
)
RETURNS TABLE(id uuid,agency_id uuid,client_id uuid,document_id uuid,status text,attempts integer,
  available_at timestamptz,draft_id uuid,source_provider text,source_model text,source_engine_version text,
  failure_code text,created_at timestamptz,updated_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency()
    OR p_actor_id IS NULL OR current_setting('ocs.actor_id',true) IS DISTINCT FROM p_actor_id::text
    OR p_job_id IS NULL THEN
    RAISE EXCEPTION 'policy extraction job cancellation is not authorized' USING ERRCODE='42501';
  END IF;

  RETURN QUERY
  UPDATE public.policy_extraction_jobs AS job
  SET status='cancelled',failure_code='cancelled',updated_at=now()
  WHERE job.agency_id=p_agency_id AND job.id=p_job_id AND job.status='queued'
    AND (job.requested_by=p_actor_id OR EXISTS (
      SELECT 1 FROM public.memberships membership
      JOIN public.agency_role_capabilities capability ON capability.agency_id=membership.agency_id AND capability.role=membership.role
      WHERE membership.agency_id=p_agency_id AND membership.user_id=p_actor_id AND membership.status='active'
        AND capability.capabilities @> ARRAY['documents.review_extraction']::text[]
    ))
  RETURNING job.id,job.agency_id,job.client_id,job.document_id,job.status,job.attempts,
    job.available_at,job.draft_id,job.source_provider,job.source_model,job.source_engine_version,
    job.failure_code,job.created_at,job.updated_at;
END
$$;

COMMIT;
