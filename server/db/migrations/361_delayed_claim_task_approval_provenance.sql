BEGIN;

-- Prospective completion only; preserve existing approval history and Claim job representation.
-- CREATE OR REPLACE retains the narrow transition owner and existing EXECUTE ACL.
CREATE OR REPLACE FUNCTION public.app_guard_automation_schedule_task_source() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE source_row record;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF (OLD.source_task_id IS NOT NULL OR NEW.source_task_id IS NOT NULL OR OLD.event_type IN ('task.created','task.status_changed','task.assigned','task.due_date_changed') OR NEW.event_type IN ('task.created','task.status_changed','task.assigned','task.due_date_changed')) AND
      (OLD.source_task_id,OLD.client_id,OLD.source_version,OLD.event_id,OLD.event_type,OLD.event_data,OLD.rule_id,OLD.rule_version,OLD.action_index,OLD.action,OLD.created_by,OLD.deduplication_key,OLD.delay_minutes)
      IS DISTINCT FROM
      (NEW.source_task_id,NEW.client_id,NEW.source_version,NEW.event_id,NEW.event_type,NEW.event_data,NEW.rule_id,NEW.rule_version,NEW.action_index,NEW.action,NEW.created_by,NEW.deduplication_key,NEW.delay_minutes) THEN
      RAISE EXCEPTION 'Scheduled Task provenance is immutable' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.source_task_id IS NOT NULL OR NEW.event_type IN ('task.created','task.status_changed','task.assigned','task.due_date_changed') THEN
    SELECT claim_id,client_id,version,status,priority,assignee_membership_id,due_at INTO source_row FROM public.tasks
      WHERE agency_id=NEW.agency_id AND id=COALESCE(NEW.source_task_id,(NEW.event_data->>'taskId')::uuid) FOR SHARE;
    IF NOT FOUND OR (NEW.source_task_id IS NOT NULL AND source_row.claim_id IS NOT NULL) OR
      (NEW.source_task_id IS NULL AND source_row.claim_id::text IS DISTINCT FROM NEW.event_data->>'claimId') OR source_row.client_id IS DISTINCT FROM NEW.client_id
      OR source_row.version IS DISTINCT FROM NEW.source_version OR NEW.event_data->>'priority' IS DISTINCT FROM source_row.priority
      OR (CASE WHEN NEW.event_type IN ('task.created','task.assigned','task.due_date_changed') THEN NEW.event_data->>'status' ELSE NEW.event_data->>'toStatus' END) IS DISTINCT FROM source_row.status THEN
      RAISE EXCEPTION 'Scheduled Task source does not match its event' USING ERRCODE='23514';
    END IF;
    IF NEW.event_type='task.created' AND (source_row.version<>1
      OR NEW.event_id IS DISTINCT FROM 'task-created:'||(NEW.event_data->>'taskId')) THEN
      RAISE EXCEPTION 'Scheduled creation source is not an unchanged real creation' USING ERRCODE='23514';
    END IF;
    IF NEW.event_type='task.status_changed' AND (source_row.version<2
      OR NEW.event_id IS DISTINCT FROM 'task-status:'||(NEW.event_data->>'taskId')||':v'||source_row.version::text
      OR COALESCE(NEW.event_data->>'fromStatus','') NOT IN ('open','in_progress','blocked','done','cancelled')
      OR NEW.event_data->>'fromStatus' IS NOT DISTINCT FROM NEW.event_data->>'toStatus') THEN
      RAISE EXCEPTION 'Scheduled status source does not match its transition' USING ERRCODE='23514';
    END IF;
    IF NEW.event_type='task.assigned' AND (source_row.version<2
      OR NEW.event_id IS DISTINCT FROM 'task-assigned:'||(NEW.event_data->>'taskId')||':v'||source_row.version::text
      OR NEW.event_data->>'toAssigneeMembershipId' IS DISTINCT FROM source_row.assignee_membership_id::text
      OR COALESCE(NEW.event_data->>'fromAssigneeMembershipId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      OR NEW.event_data->>'fromAssigneeMembershipId' IS NOT DISTINCT FROM NEW.event_data->>'toAssigneeMembershipId') THEN
      RAISE EXCEPTION 'Scheduled assignment source does not match its transition' USING ERRCODE='23514';
    END IF;
    IF NEW.event_type='task.due_date_changed' AND (source_row.version<2
      OR NEW.event_id IS DISTINCT FROM 'task-due:'||(NEW.event_data->>'taskId')||':v'||source_row.version::text
      OR NEW.event_data->>'toDueAt' IS DISTINCT FROM COALESCE(to_char(source_row.due_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'none')
      OR NEW.event_data->>'fromDueAt' IS NULL
      OR (NEW.event_data->>'fromDueAt'<>'none' AND
        ((NEW.event_data->>'fromDueAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z$'
          OR NOT pg_input_is_valid(NEW.event_data->>'fromDueAt','timestamptz')))
      OR NEW.event_data->>'fromDueAt' IS NOT DISTINCT FROM NEW.event_data->>'toDueAt') THEN
      RAISE EXCEPTION 'Scheduled due-date source does not match its transition' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;


CREATE OR REPLACE FUNCTION public.app_finish_claim_automation_scheduled_action_legacy(p_agency_id uuid,p_action_id uuid,p_lease_token uuid)
RETURNS TABLE(status text,approval_id uuid,terminal_reason text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE worker record; job record; rule record; claim record; task record; member record; access_scope text; allowed boolean:=false;
  action_type text; proposal_title text; proposal_summary text; preview jsonb; created_approval_id uuid; now_at timestamptz:=clock_timestamp();
  final_status text; reason text; approval_source_task_id uuid; approval_source_task_version integer;
BEGIN
  IF p_agency_id IS NULL OR p_action_id IS NULL OR p_lease_token IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR NOT public.app_verify_automation_scheduled_worker_identity(p_agency_id) THEN
    RAISE EXCEPTION 'automation schedule completion is not authorized' USING ERRCODE='42501';
  END IF;
  SELECT identity.worker_actor_id INTO worker FROM public.agency_automation_scheduled_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=COALESCE(NULLIF(current_setting('role',true),'none')::name,session_user::name) AND identity.status='active' FOR SHARE;
  SELECT schedule.* INTO job FROM public.agency_automation_scheduled_actions schedule
  WHERE schedule.agency_id=p_agency_id AND schedule.id=p_action_id FOR UPDATE;
  IF NOT FOUND OR job.status<>'leased' OR job.lease_actor_id<>worker.worker_actor_id OR job.lease_token<>p_lease_token
    OR job.lease_expires_at<=now_at THEN RETURN; END IF;

  final_status:='cancelled';
  IF job.expires_at<=now_at THEN final_status:='expired';reason:='expired';
  ELSE
    SELECT automation.agency_id,automation.id,automation.version,automation.name,automation.trigger,automation.conditions,automation.actions,automation.status,automation.created_by
      INTO rule FROM public.agency_automation_rules automation WHERE automation.agency_id=p_agency_id AND automation.id=job.rule_id FOR SHARE;
    IF NOT FOUND OR rule.status<>'active' OR rule.version<>job.rule_version OR rule.actions->job.action_index<>job.action THEN reason:='rule_changed';
    ELSIF job.source_version IS NULL THEN reason:='source_changed';
    ELSIF job.event_type IN ('claim.created','claim.stage_changed') THEN
      SELECT source.agency_id,source.id,source.version,source.stage,source.status,source.loss_type,source.region,source.created_by,source.assignee_membership_id
        INTO claim FROM public.claims source WHERE source.agency_id=p_agency_id AND source.id=(job.event_data->>'claimId')::uuid FOR SHARE;
      IF NOT FOUND OR claim.version<>job.source_version OR claim.status<>'open' THEN reason:='source_changed';
      END IF;
    ELSE
      SELECT source.agency_id,source.id,source.claim_id,source.version,source.status,source.priority,source.created_by,source.assignee_membership_id
        INTO task FROM public.tasks source WHERE source.agency_id=p_agency_id AND source.id=(job.event_data->>'taskId')::uuid FOR SHARE;
      IF NOT FOUND OR task.version<>job.source_version OR task.status IN ('done','cancelled')
        OR task.claim_id::text IS DISTINCT FROM job.event_data->>'claimId'
        OR job.event_data->>'priority' IS DISTINCT FROM task.priority
        OR (CASE WHEN job.event_type='task.status_changed' THEN job.event_data->>'toStatus' ELSE job.event_data->>'status' END) IS DISTINCT FROM task.status
        OR job.event_id IS DISTINCT FROM (CASE job.event_type
          WHEN 'task.created' THEN 'task-created:'||task.id::text
          WHEN 'task.status_changed' THEN 'task-status:'||task.id::text||':v'||task.version::text
          WHEN 'task.assigned' THEN 'task-assigned:'||task.id::text||':v'||task.version::text
          WHEN 'task.due_date_changed' THEN 'task-due:'||task.id::text||':v'||task.version::text END)
        OR (job.event_type='task.created' AND task.version<>1)
        OR (job.event_type<>'task.created' AND task.version<2) THEN reason:='source_changed';
      ELSE
        SELECT source.agency_id,source.id,source.version,source.stage,source.status,source.loss_type,source.region,source.created_by,source.assignee_membership_id
          INTO claim FROM public.claims source JOIN public.clients parent_client ON parent_client.agency_id=source.agency_id AND parent_client.id=source.client_id AND parent_client.status<>'deleted'
          WHERE source.agency_id=p_agency_id AND source.id=task.claim_id FOR SHARE OF source,parent_client;
        IF NOT FOUND OR claim.status<>'open' THEN reason:='source_changed';
        ELSE approval_source_task_id:=task.id;approval_source_task_version:=task.version; END IF;
      END IF;
    END IF;

    IF reason IS NULL THEN
      SELECT membership.agency_id,membership.id,membership.user_id,membership.role,membership.status INTO member FROM public.memberships membership
      WHERE membership.agency_id=p_agency_id AND membership.user_id=job.created_by AND membership.status='active' FOR SHARE;
      IF NOT FOUND OR NOT public.app_auth_principal_is_active(job.created_by) THEN reason:='actor_inactive';
      ELSIF member.role<>'agency_admin' AND NOT EXISTS(
        SELECT 1 FROM public.agency_role_capabilities capabilities WHERE capabilities.agency_id=p_agency_id AND capabilities.role=member.role
          AND capabilities.capabilities @> ARRAY['automations.manage','approvals.write']::text[] FOR SHARE
      ) THEN reason:='capability_revoked';
      ELSE
        access_scope:=CASE WHEN member.role='agency_admin' THEN 'agency_wide'
          ELSE COALESCE((SELECT policy.claim_scope FROM public.agency_access_policies policy WHERE policy.agency_id=p_agency_id AND policy.role=member.role FOR SHARE),'assigned_or_created') END;
        allowed:=access_scope='agency_wide' OR claim.created_by=job.created_by OR claim.assignee_membership_id=member.id;
        IF NOT allowed THEN reason:='claim_scope_changed'; END IF;
        IF reason IS NULL AND job.event_type IN ('task.created','task.status_changed','task.assigned','task.due_date_changed') AND member.role<>'agency_admin' THEN
          IF NOT EXISTS(SELECT 1 FROM public.agency_role_capabilities c WHERE c.agency_id=p_agency_id AND c.role=member.role
            AND c.capabilities @> ARRAY['automations.manage','approvals.read','approvals.write','tasks.read','tasks.write','claims.read']::text[] FOR SHARE) THEN reason:='capability_revoked';
          ELSIF task.created_by<>job.created_by AND task.assignee_membership_id<>member.id AND COALESCE((SELECT p.task_scope FROM public.agency_access_policies p WHERE p.agency_id=p_agency_id AND p.role=member.role FOR SHARE),'assigned_or_created')<>'agency_wide' THEN reason:='source_changed'; END IF;
        END IF;
      END IF;
    END IF;

    IF reason IS NULL AND job.action->>'type'='create_task_draft'
      AND COALESCE((SELECT (policy.settings#>>'{capabilities,internalTask}')::boolean FROM public.agency_ai_policies policy WHERE policy.agency_id=p_agency_id FOR SHARE),true) IS NOT TRUE THEN
      reason:='policy_disabled';
    END IF;
    IF reason IS NULL THEN
      IF job.action->>'type'='create_task_draft' THEN
        action_type:='ai_proposal';proposal_title:=job.action->>'title';
        proposal_summary:=format('Internal task proposal from automation "%s". Human review and explicit application are required; no task is created automatically.',rule.name);
        preview:=jsonb_build_object('actionScope','internalTask','taskPriority',job.action->>'priority','automationRuleId',rule.id,
          'automationRuleVersion',rule.version,'automationEventType',job.event_type,'automationDeduplicationKey',job.deduplication_key)
          ||CASE WHEN job.action ? 'dueInDays' THEN jsonb_build_object('taskDueInDays',(job.action->>'dueInDays')::integer) ELSE '{}'::jsonb END;
      ELSE
        action_type:=job.action->>'actionType';proposal_title:=format('Automation · %s',rule.name);proposal_summary:=job.action->>'summary';
        preview:=jsonb_build_object('automationRuleId',rule.id,'automationRuleVersion',rule.version,
          'automationEventType',job.event_type,'automationDeduplicationKey',job.deduplication_key);
      END IF;
      INSERT INTO public.approval_requests(id,agency_id,claim_id,action_type,title,summary,preview,status,created_by,source_task_id,source_task_version,client_id)
        VALUES(gen_random_uuid(),p_agency_id,claim.id,action_type,proposal_title,proposal_summary,preview,'draft',job.created_by,approval_source_task_id,approval_source_task_version,NULL)
        RETURNING id INTO created_approval_id;
      INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
        VALUES(gen_random_uuid(),p_agency_id,worker.worker_actor_id,'automation.approval_draft.created','approval_request',created_approval_id,'success',
          jsonb_build_object('actionType',action_type,'eventType',job.event_type,'ruleId',rule.id,'ruleVersion',rule.version),
          'automation-scheduler:'||job.id::text);
      final_status:='created';
    END IF;
  END IF;

  INSERT INTO public.agency_automation_scheduled_action_events(id,agency_id,scheduled_action_id,actor_id,event_type,prior_status,next_status,attempt,terminal_reason)
    VALUES(gen_random_uuid(),p_agency_id,job.id,worker.worker_actor_id,
      CASE final_status WHEN 'created' THEN 'approval_created' WHEN 'cancelled' THEN 'cancelled' WHEN 'expired' THEN 'expired' END,
      'leased',final_status,job.attempts,reason);
  UPDATE public.agency_automation_scheduled_actions schedule SET status=final_status,approval_id=created_approval_id,
    lease_actor_id=NULL,lease_token=NULL,lease_expires_at=NULL,terminal_reason=reason,updated_at=now_at
    WHERE schedule.agency_id=p_agency_id AND schedule.id=job.id;
  RETURN QUERY SELECT final_status,created_approval_id,reason;
END $$;


COMMIT;
