BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ocs_claim_export_worker') THEN
    CREATE ROLE ocs_claim_export_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;
ALTER ROLE ocs_claim_export_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO ocs_claim_export_worker;

CREATE TABLE claim_export_worker_identities (
  agency_id uuid NOT NULL REFERENCES agencies(id),
  db_role name NOT NULL,
  worker_actor_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(agency_id,db_role),
  UNIQUE(agency_id,worker_actor_id)
);
ALTER TABLE claim_export_worker_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE claim_export_worker_identities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON claim_export_worker_identities
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON claim_export_worker_identities FROM PUBLIC,ocs_app,ocs_claim_export_worker;

GRANT SELECT (agency_id,db_role,worker_actor_id,status),UPDATE(status)
  ON claim_export_worker_identities TO ocs_claim_export_transition;
GRANT SELECT (agency_id,id,created_by,membership_id,filters,status,attempts,available_at,
  lease_actor_id,lease_token,lease_expires_at,created_at)
  ON claim_export_jobs TO ocs_claim_export_transition;
GRANT UPDATE (status,attempts,available_at,lease_actor_id,lease_token,lease_expires_at,failure_code,updated_at)
  ON claim_export_jobs TO ocs_claim_export_transition;
GRANT SELECT (id,status) ON agencies TO ocs_claim_export_transition;
GRANT SELECT (agency_id,id,user_id,role,status) ON memberships TO ocs_claim_export_transition;
GRANT SELECT (agency_id,role,capabilities) ON agency_role_capabilities TO ocs_claim_export_transition;
GRANT SELECT (agency_id,role,client_scope,claim_scope) ON agency_access_policies TO ocs_claim_export_transition;
GRANT SELECT (agency_id,id,client_id,claim_number,loss_date,loss_type,region,status,stage,updated_at,created_at,assignee_membership_id,created_by)
  ON claims TO ocs_claim_export_transition;
GRANT SELECT (agency_id,id,display_name,status,created_by) ON clients TO ocs_claim_export_transition;
GRANT UPDATE(status) ON claims,clients TO ocs_claim_export_transition;
GRANT SELECT (agency_id,id,actor_id,event_type,object_type,object_id,result,changes,request_id)
  ON audit_events TO ocs_claim_export_transition;
GRANT EXECUTE ON FUNCTION app_current_agency() TO ocs_claim_export_transition;

CREATE FUNCTION app_lease_claim_export_job(p_agency_id uuid,p_lease_seconds integer,p_max_attempts integer)
RETURNS TABLE(id uuid,agency_id uuid,created_by uuid,membership_id uuid,filters jsonb,attempts integer,
  lease_actor_id uuid,lease_token uuid,lease_expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
AS $$
DECLARE worker record; candidate record; leased record; now_at timestamptz:=clock_timestamp();
BEGIN
  IF (session_user<>'ocs_claim_export_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_claim_export_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency()
    OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 30 AND 900
    OR p_max_attempts IS NULL OR p_max_attempts NOT BETWEEN 1 AND 10 THEN
    RAISE EXCEPTION 'claim export lease is not authorized' USING ERRCODE='42501';
  END IF;

  SELECT identity.agency_id,identity.worker_actor_id INTO worker
  FROM public.claim_export_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active'
  FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker.worker_actor_id::text THEN
    RAISE EXCEPTION 'claim export worker identity is not active' USING ERRCODE='42501';
  END IF;

  WITH exhausted AS (
    SELECT job.agency_id,job.id,job.lease_actor_id,job.attempts
    FROM public.claim_export_jobs job
    WHERE job.agency_id=p_agency_id AND job.status='processing'
      AND job.lease_expires_at<=now_at AND job.attempts>=p_max_attempts
    ORDER BY job.lease_expires_at,job.id FOR UPDATE OF job SKIP LOCKED LIMIT 1
  ), failed AS (
    UPDATE public.claim_export_jobs job SET status='failed',failure_code='worker_interrupted',
      lease_actor_id=NULL,lease_token=NULL,lease_expires_at=NULL,updated_at=now_at
    FROM exhausted WHERE job.agency_id=exhausted.agency_id AND job.id=exhausted.id
    RETURNING job.agency_id,job.id,exhausted.lease_actor_id,exhausted.attempts
  )
  INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
  SELECT gen_random_uuid(),failed.agency_id,COALESCE(failed.lease_actor_id,worker.worker_actor_id),
    'claim_export_job.failed','claim_export_job',failed.id,'failure',
    jsonb_build_object('status','failed','attempt',failed.attempts,'failureCode','worker_interrupted'),gen_random_uuid()::text
  FROM failed;

  SELECT job.id,job.agency_id,job.created_by,job.membership_id,job.filters,job.status,job.attempts
  INTO candidate
  FROM public.claim_export_jobs job
  JOIN public.agencies agency ON agency.id=job.agency_id AND agency.status='active'
  JOIN public.memberships membership ON membership.agency_id=job.agency_id AND membership.id=job.membership_id
    AND membership.user_id=job.created_by AND membership.status='active'
  LEFT JOIN public.agency_role_capabilities capability ON capability.agency_id=membership.agency_id AND capability.role=membership.role
  WHERE job.agency_id=p_agency_id
    AND ((job.status='queued' AND job.available_at<=now_at)
      OR (job.status='processing' AND job.lease_expires_at<=now_at AND job.attempts<p_max_attempts))
    AND (membership.role='agency_admin' OR COALESCE(capability.capabilities,'{}'::text[]) @> ARRAY['claims.read']::text[])
  ORDER BY CASE WHEN job.status='processing' THEN job.lease_expires_at ELSE job.available_at END,job.created_at,job.id
  FOR UPDATE OF job SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;

  UPDATE public.claim_export_jobs job
  SET status='processing',attempts=job.attempts+1,lease_actor_id=worker.worker_actor_id,
    lease_token=gen_random_uuid(),lease_expires_at=now_at+(p_lease_seconds*interval '1 second'),
    failure_code=NULL,updated_at=now_at
  WHERE job.agency_id=candidate.agency_id AND job.id=candidate.id
  RETURNING job.id,job.agency_id,job.created_by,job.membership_id,job.filters,job.attempts,
    job.lease_actor_id,job.lease_token,job.lease_expires_at INTO leased;

  INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
  VALUES(gen_random_uuid(),leased.agency_id,worker.worker_actor_id,
    CASE WHEN candidate.status='processing' THEN 'claim_export_job.lease_reclaimed' ELSE 'claim_export_job.leased' END,
    'claim_export_job',leased.id,'success',jsonb_build_object('status','processing','attempt',leased.attempts),gen_random_uuid()::text);

  RETURN QUERY SELECT leased.id,leased.agency_id,leased.created_by,leased.membership_id,leased.filters,
    leased.attempts,leased.lease_actor_id,leased.lease_token,leased.lease_expires_at;
END
$$;
ALTER FUNCTION app_lease_claim_export_job(uuid,integer,integer) OWNER TO ocs_claim_export_transition;
REVOKE ALL ON FUNCTION app_lease_claim_export_job(uuid,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_lease_claim_export_job(uuid,integer,integer) TO ocs_claim_export_worker;

CREATE FUNCTION app_read_leased_claim_export_rows(p_agency_id uuid,p_job_id uuid,p_lease_token uuid)
RETURNS TABLE(claim_id uuid,claim_number text,client_name text,loss_date text,loss_type text,region text,
  status text,stage text,updated_at text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
AS $$
DECLARE worker record; job record;
BEGIN
  IF (session_user<>'ocs_claim_export_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_claim_export_worker')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency() OR p_job_id IS NULL OR p_lease_token IS NULL THEN
    RAISE EXCEPTION 'claim export source is not authorized' USING ERRCODE='42501';
  END IF;
  SELECT identity.agency_id,identity.worker_actor_id INTO worker
  FROM public.claim_export_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user AND identity.status='active' FOR SHARE;
  IF NOT FOUND OR current_setting('ocs.actor_id',true) IS DISTINCT FROM worker.worker_actor_id::text THEN
    RAISE EXCEPTION 'claim export worker identity is not active' USING ERRCODE='42501';
  END IF;
  SELECT candidate.id,candidate.created_by,candidate.membership_id,candidate.filters
  INTO job FROM public.claim_export_jobs candidate
  WHERE candidate.agency_id=p_agency_id AND candidate.id=p_job_id AND candidate.status='processing'
    AND candidate.lease_token=p_lease_token AND candidate.lease_actor_id=worker.worker_actor_id
    AND candidate.lease_expires_at>clock_timestamp() FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;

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
  WHERE claim.agency_id=p_agency_id AND claim.status<>'deleted' AND client.status<>'deleted'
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
    AND (job.filters->>'fromDate' IS NULL OR claim.created_at>=(job.filters->>'fromDate')::date)
    AND (job.filters->>'toDate' IS NULL OR claim.created_at<(job.filters->>'toDate')::date+1)
    AND (job.filters->>'assigneeMembershipId' IS NULL OR claim.assignee_membership_id=(job.filters->>'assigneeMembershipId')::uuid)
    AND (job.filters->>'lossType' IS NULL OR claim.loss_type=job.filters->>'lossType')
    AND (job.filters->>'region' IS NULL OR claim.region=job.filters->>'region')
  ORDER BY claim.updated_at DESC,claim.id DESC LIMIT 1001 FOR SHARE OF claim,client;
END
$$;
ALTER FUNCTION app_read_leased_claim_export_rows(uuid,uuid,uuid) OWNER TO ocs_claim_export_transition;
REVOKE ALL ON FUNCTION app_read_leased_claim_export_rows(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_read_leased_claim_export_rows(uuid,uuid,uuid) TO ocs_claim_export_worker;

CREATE OR REPLACE FUNCTION ocs_audit_claim_export_job_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE actual_keys text[];
BEGIN
  IF p_event_type NOT IN ('claim_export_job.queued','claim_export_job.cancelled',
    'claim_export_job.leased','claim_export_job.lease_reclaimed','claim_export_job.failed') THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
    INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  IF p_event_type IN ('claim_export_job.queued','claim_export_job.cancelled') THEN
    RETURN actual_keys=ARRAY['status']::text[] AND p_changes->>'status'=CASE p_event_type WHEN 'claim_export_job.queued' THEN 'queued' ELSE 'cancelled' END;
  ELSIF p_event_type IN ('claim_export_job.leased','claim_export_job.lease_reclaimed') THEN
    RETURN actual_keys=ARRAY['attempt','status']::text[] AND p_changes->>'status'='processing'
      AND (p_changes->>'attempt') ~ '^[1-9][0-9]?$';
  END IF;
  RETURN actual_keys=ARRAY['attempt','failureCode','status']::text[]
    AND p_changes->>'status'='failed' AND p_changes->>'failureCode'='worker_interrupted'
    AND (p_changes->>'attempt') ~ '^[1-9][0-9]?$';
END
$$;
REVOKE ALL ON FUNCTION ocs_audit_claim_export_job_shape_is_safe(text,jsonb) FROM PUBLIC;
ALTER FUNCTION ocs_audit_event_type_is_reviewed(text) RENAME TO ocs_audit_event_type_is_reviewed_before_claim_export_worker;
CREATE FUNCTION ocs_audit_event_type_is_reviewed(p_event_type text)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type IN ('claim_export_job.leased','claim_export_job.lease_reclaimed','claim_export_job.failed')
    OR public.ocs_audit_event_type_is_reviewed_before_claim_export_worker(p_event_type)
$$;
REVOKE ALL ON FUNCTION ocs_audit_event_type_is_reviewed(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION ocs_audit_changes_are_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT p_event_type IS NOT NULL AND jsonb_typeof(p_changes)='object'
    AND ocs_audit_json_value_is_safe(p_event_type,p_changes,0)
    AND ocs_audit_event_type_is_reviewed(p_event_type)
    AND ocs_audit_event_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_claim_transition_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_approval_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_document_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_access_policy_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_configuration_custom_field_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_workflow_automation_template_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_core_entity_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_import_finance_portal_communications_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_claim_note_dynamic_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_portal_integrity_failure_shape_is_safe(p_event_type,p_changes)
    AND ocs_audit_support_ticket_shape_is_safe(p_event_type,p_changes)
    AND public.ocs_audit_claim_export_job_shape_is_safe(p_event_type,p_changes)
$$;
REVOKE ALL ON FUNCTION ocs_audit_changes_are_safe(text,jsonb) FROM PUBLIC;

COMMENT ON ROLE ocs_claim_export_worker IS 'No-login capability role for tenant-scoped claims export leasing; external local login aliases must be explicitly provisioned.';
COMMENT ON TABLE claim_export_worker_identities IS 'Privately provisioned mapping from a worker database login to one agency and non-human audit actor.';

COMMIT;
