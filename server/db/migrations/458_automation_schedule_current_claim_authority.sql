BEGIN;

-- Keep the existing narrow owner/EXECUTE ACL. The historical Task-named predicate
-- now covers Claim events and ClaimTask event_data as well as direct Task sources.
CREATE OR REPLACE FUNCTION public.app_can_read_task_automation_schedule(p_agency uuid,p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE job record; member record; claim record; task record; policy record; need text[];
  actor uuid:=NULLIF(current_setting('ocs.actor_id',true),'')::uuid; claim_id uuid; task_id uuid;
BEGIN
  IF p_agency IS DISTINCT FROM app_current_agency() OR actor IS NULL
    OR NOT public.app_auth_principal_is_active(actor) THEN RETURN false; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.agencies WHERE id=p_agency AND status='active' FOR SHARE) THEN RETURN false; END IF;
  SELECT id,role INTO member FROM public.memberships
    WHERE agency_id=p_agency AND user_id=actor AND status='active' FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT source_task_id,client_id,created_by,event_type,event_data INTO job
    FROM public.agency_automation_scheduled_actions WHERE agency_id=p_agency AND id=p_id;
  IF NOT FOUND OR (job.created_by<>actor AND member.role<>'agency_admin') THEN RETURN false; END IF;
  IF job.source_task_id IS NOT NULL THEN
    RETURN public.app_task_schedule_source_reason(p_agency,job.source_task_id,job.client_id,NULL,actor,false) IS NULL;
  END IF;
  IF job.event_type NOT IN ('claim.created','claim.stage_changed','task.created','task.status_changed','task.assigned','task.due_date_changed')
    OR job.event_data->>'claimId' IS NULL OR NOT pg_input_is_valid(job.event_data->>'claimId','uuid') THEN RETURN false; END IF;
  claim_id:=(job.event_data->>'claimId')::uuid;
  need:=ARRAY['automations.manage','claims.read'];
  IF job.event_type LIKE 'task.%' THEN
    IF job.event_data->>'taskId' IS NULL OR NOT pg_input_is_valid(job.event_data->>'taskId','uuid') THEN RETURN false; END IF;
    task_id:=(job.event_data->>'taskId')::uuid;
    need:=need||ARRAY['tasks.read','tasks.write'];
  END IF;
  IF member.role<>'agency_admin' AND NOT EXISTS(
    SELECT 1 FROM public.agency_role_capabilities WHERE agency_id=p_agency AND role=member.role AND capabilities @> need FOR SHARE
  ) THEN RETURN false; END IF;
  SELECT claim_scope,task_scope INTO policy FROM public.agency_access_policies WHERE agency_id=p_agency AND role=member.role FOR SHARE;
  SELECT c.id,c.created_by,c.assignee_membership_id INTO claim
    FROM public.claims c JOIN public.clients cl ON cl.agency_id=c.agency_id AND cl.id=c.client_id AND cl.status<>'deleted'
    WHERE c.agency_id=p_agency AND c.id=claim_id AND c.status<>'deleted' FOR SHARE OF c,cl;
  IF NOT FOUND OR (member.role<>'agency_admin' AND claim.created_by<>actor
    AND claim.assignee_membership_id IS DISTINCT FROM member.id AND COALESCE(policy.claim_scope,'assigned_or_created')<>'agency_wide') THEN RETURN false; END IF;
  IF task_id IS NOT NULL THEN
    SELECT t.id,t.created_by,t.assignee_membership_id INTO task FROM public.tasks t
      WHERE t.agency_id=p_agency AND t.id=task_id AND t.claim_id=claim.id FOR SHARE;
    IF NOT FOUND OR (member.role<>'agency_admin' AND task.created_by<>actor
      AND task.assignee_membership_id IS DISTINCT FROM member.id AND COALESCE(policy.task_scope,'assigned_or_created')<>'agency_wide') THEN RETURN false; END IF;
  END IF;
  RETURN true;
END $$;

-- Direct SQL callers must not bypass the current-source guard. Preserve the
-- existing creator/status/expiry checks and transition event in the implementation.
ALTER FUNCTION public.app_cancel_automation_scheduled_action(uuid,uuid,uuid)
  RENAME TO app_cancel_automation_schedule_before_current_claim_guard;
REVOKE ALL ON FUNCTION public.app_cancel_automation_schedule_before_current_claim_guard(uuid,uuid,uuid)
  FROM PUBLIC,ocs_app,ocs_automation_scheduled_worker;
GRANT EXECUTE ON FUNCTION public.app_cancel_automation_schedule_before_current_claim_guard(uuid,uuid,uuid)
  TO ocs_automation_scheduled_transition;
CREATE FUNCTION public.app_cancel_automation_scheduled_action(p_agency_id uuid,p_action_id uuid,p_actor_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF p_agency_id IS NULL OR p_action_id IS NULL OR p_actor_id IS NULL
    OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_actor_id IS DISTINCT FROM NULLIF(current_setting('ocs.actor_id',true),'')::uuid THEN
    RAISE EXCEPTION 'automation schedule cancellation is not authorized' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.agency_automation_scheduled_actions WHERE agency_id=p_agency_id AND id=p_action_id FOR UPDATE;
  IF NOT FOUND OR NOT public.app_can_read_task_automation_schedule(p_agency_id,p_action_id) THEN RETURN false; END IF;
  RETURN public.app_cancel_automation_schedule_before_current_claim_guard(p_agency_id,p_action_id,p_actor_id);
END $$;
ALTER FUNCTION public.app_cancel_automation_scheduled_action(uuid,uuid,uuid) OWNER TO ocs_automation_scheduled_transition;
REVOKE ALL ON FUNCTION public.app_cancel_automation_scheduled_action(uuid,uuid,uuid)
  FROM PUBLIC,ocs_automation_scheduled_worker;
GRANT EXECUTE ON FUNCTION public.app_cancel_automation_scheduled_action(uuid,uuid,uuid) TO ocs_app;

COMMIT;
