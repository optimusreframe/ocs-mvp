BEGIN;

-- The due-date trigger is a transition of a real Task, never a clock-driven event.

ALTER TABLE agency_automation_rules DROP CONSTRAINT agency_automation_rules_trigger_check, ADD CONSTRAINT agency_automation_rules_trigger_check CHECK (trigger IN ('claim.created','claim.stage_changed','task.created','task.status_changed','task.assigned','task.due_date_changed'));

ALTER TABLE agency_automation_rule_versions DROP CONSTRAINT agency_automation_rule_versions_trigger_check, ADD CONSTRAINT agency_automation_rule_versions_trigger_check CHECK (trigger IN ('claim.created','claim.stage_changed','task.created','task.status_changed','task.assigned','task.due_date_changed'));

ALTER TABLE agency_automation_preview_runs DROP CONSTRAINT agency_automation_preview_runs_event_type_check, ADD CONSTRAINT agency_automation_preview_runs_event_type_check CHECK (event_type IN ('claim.created','claim.stage_changed','task.created','task.status_changed','task.assigned','task.due_date_changed'));

ALTER TABLE agency_automation_scheduled_actions DROP CONSTRAINT agency_automation_scheduled_actions_event_type_check, ADD CONSTRAINT agency_automation_scheduled_actions_event_type_check CHECK (event_type IN ('claim.created','claim.stage_changed','task.created','task.status_changed','task.assigned','task.due_date_changed'));

ALTER TABLE agency_automation_scheduled_actions DROP CONSTRAINT automation_schedule_task_shape,
ADD CONSTRAINT automation_schedule_task_shape CHECK (
    (source_task_id IS NULL AND client_id IS NULL) OR
    (source_task_id IS NOT NULL AND source_version IS NOT NULL
      AND event_type IN ('task.created','task.status_changed','task.assigned','task.due_date_changed') AND action->>'type' IS NOT DISTINCT FROM 'create_task_draft'
      AND event_data->>'taskId' IS NOT DISTINCT FROM source_task_id::text AND NOT event_data ? 'claimId'
      AND event_data->>'parentType' IS NOT DISTINCT FROM CASE WHEN client_id IS NULL THEN 'agency' ELSE 'client' END
      AND ((client_id IS NULL AND NOT event_data ? 'clientId') OR (client_id IS NOT NULL AND event_data->>'clientId' IS NOT DISTINCT FROM client_id::text)))
  );

CREATE OR REPLACE FUNCTION public.app_guard_automation_schedule_task_source() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE source_row record;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF (OLD.source_task_id IS NOT NULL OR NEW.source_task_id IS NOT NULL OR OLD.event_type IN ('task.assigned','task.due_date_changed') OR NEW.event_type IN ('task.assigned','task.due_date_changed')) AND
      (OLD.source_task_id,OLD.client_id,OLD.source_version,OLD.event_id,OLD.event_type,OLD.event_data,OLD.rule_id,OLD.rule_version,OLD.action_index,OLD.action,OLD.created_by,OLD.deduplication_key,OLD.delay_minutes)
      IS DISTINCT FROM
      (NEW.source_task_id,NEW.client_id,NEW.source_version,NEW.event_id,NEW.event_type,NEW.event_data,NEW.rule_id,NEW.rule_version,NEW.action_index,NEW.action,NEW.created_by,NEW.deduplication_key,NEW.delay_minutes) THEN
      RAISE EXCEPTION 'Scheduled Task provenance is immutable' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.source_task_id IS NOT NULL OR NEW.event_type IN ('task.assigned','task.due_date_changed') THEN
    SELECT claim_id,client_id,version,status,priority,assignee_membership_id,due_at INTO source_row FROM public.tasks
      WHERE agency_id=NEW.agency_id AND id=COALESCE(NEW.source_task_id,(NEW.event_data->>'taskId')::uuid) FOR SHARE;
    IF NOT FOUND OR (NEW.source_task_id IS NOT NULL AND source_row.claim_id IS NOT NULL) OR
      (NEW.source_task_id IS NULL AND source_row.claim_id::text IS DISTINCT FROM NEW.event_data->>'claimId') OR source_row.client_id IS DISTINCT FROM NEW.client_id
      OR source_row.version IS DISTINCT FROM NEW.source_version OR NEW.event_data->>'priority' IS DISTINCT FROM source_row.priority
      OR (CASE WHEN NEW.event_type IN ('task.created','task.assigned','task.due_date_changed') THEN NEW.event_data->>'status' ELSE NEW.event_data->>'toStatus' END) IS DISTINCT FROM source_row.status THEN
      RAISE EXCEPTION 'Scheduled Task source does not match its event' USING ERRCODE='23514';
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

CREATE OR REPLACE FUNCTION ocs_audit_approval_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path=pg_catalog,public
AS $$
DECLARE
  actual_keys text[];
  changed_fields jsonb;
  distinct_field_count integer;
BEGIN
  IF p_event_type='automation.approval_draft.created' THEN
    IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
    SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
      INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
    RETURN actual_keys=ARRAY['actionType','eventType','ruleId','ruleVersion']::text[]
      AND p_changes->>'actionType' IN ('email_draft','sms_draft','call_draft','document_draft','call_note','document_generation','portal_update','payment_proposal','signature_packet','workflow_change','ai_proposal')
      AND p_changes->>'eventType' IN ('claim.created','claim.updated','claim.stage_changed','task.created','task.status_changed','task.assigned','task.due_date_changed','task.overdue','document.uploaded','communication.received')
      AND (p_changes->>'ruleId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      AND (p_changes->>'ruleVersion') ~ '^[1-9][0-9]{0,8}$';
  END IF;
  IF p_event_type NOT LIKE 'approval.%' THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
    INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);

  IF p_event_type IN ('approval.draft.updated','approval.pending_ai_proposal.revised') THEN
    IF actual_keys<>ARRAY['changedFields','status']::text[] THEN RETURN false; END IF;
    IF jsonb_typeof(p_changes->'status') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
    IF (p_event_type='approval.draft.updated' AND p_changes->>'status'<>'draft')
      OR (p_event_type='approval.pending_ai_proposal.revised' AND p_changes->>'status'<>'pending') THEN RETURN false; END IF;
    changed_fields:=p_changes->'changedFields';
    IF jsonb_typeof(changed_fields)<>'array' OR jsonb_array_length(changed_fields) NOT BETWEEN 1 AND 4 THEN RETURN false; END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(changed_fields) AS fields(value)
      WHERE jsonb_typeof(fields.value)<>'string'
        OR fields.value #>> '{}' NOT IN ('title','summary','preview','claimId')
    ) THEN RETURN false; END IF;
    SELECT count(DISTINCT fields.value #>> '{}') INTO distinct_field_count
    FROM jsonb_array_elements(changed_fields) AS fields(value);
    RETURN distinct_field_count=jsonb_array_length(changed_fields);
  END IF;

  CASE p_event_type
    WHEN 'approval.claim_link_removed' THEN
      RETURN actual_keys=ARRAY['claimId','source','status']::text[]
        AND (p_changes->>'claimId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND p_changes->>'source'='import_reversal'
        AND p_changes->>'status'='cancelled';
    WHEN 'approval.draft.created' THEN RETURN actual_keys=ARRAY['actionType','claimId']::text[]
      OR actual_keys=ARRAY['actionType','claimId','externalDelivery','source']::text[];
    WHEN 'approval.submitted' THEN RETURN actual_keys=ARRAY['status']::text[];
    WHEN 'approval.approved' THEN RETURN actual_keys=ARRAY['classificationApplied','decisionNotePresent','status']::text[];
    WHEN 'approval.rejected' THEN RETURN actual_keys=ARRAY['classificationApplied','decisionNotePresent','status']::text[];
    WHEN 'approval.cancelled' THEN RETURN actual_keys=ARRAY['previousStatus','status']::text[];
    ELSE RETURN false;
  END CASE;
END
$$;

CREATE OR REPLACE FUNCTION ocs_audit_workflow_automation_template_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE actual_keys text[];
BEGIN
  IF p_event_type NOT IN (
    'agency.workflow_draft.created','agency.workflow_draft.updated','agency.workflow_draft.archived',
    'agency.document_template_draft.created','agency.document_template_draft.updated','agency.document_template_draft.archived',
    'agency.document_template_draft.previewed','agency.document_template_draft.demo_pdf_generated',
    'agency.automation_rule.created','agency.automation_rule.updated','agency.automation_rule.archived',
    'agency.automation_scheduled_action.created'
  ) THEN RETURN true; END IF;
  IF jsonb_typeof(p_changes)<>'object' THEN RETURN false; END IF;
  SELECT COALESCE(array_agg(object_key ORDER BY object_key),ARRAY[]::text[])
    INTO actual_keys FROM jsonb_object_keys(p_changes) AS keys(object_key);
  CASE p_event_type
    WHEN 'agency.workflow_draft.created' THEN RETURN actual_keys=ARRAY['stageCount','transitionCount']::text[];
    WHEN 'agency.workflow_draft.updated','agency.workflow_draft.archived' THEN RETURN actual_keys=ARRAY['changedFields']::text[];
    WHEN 'agency.document_template_draft.created' THEN RETURN actual_keys=ARRAY['contentLength','documentType','mappingCount']::text[];
    WHEN 'agency.document_template_draft.updated','agency.document_template_draft.archived' THEN RETURN actual_keys=ARRAY['changedFields','contentLength','mappingCount']::text[];
    WHEN 'agency.document_template_draft.previewed' THEN RETURN actual_keys=ARRAY['mappingCount','missingValueCount','status','version']::text[];
    WHEN 'agency.document_template_draft.demo_pdf_generated' THEN RETURN actual_keys=ARRAY['mappingCount','missingValueCount','pageCount','syntheticOnly','version']::text[];
    WHEN 'agency.automation_rule.created' THEN RETURN actual_keys=ARRAY['actionCount','trigger']::text[];
    WHEN 'agency.automation_rule.updated','agency.automation_rule.archived' THEN RETURN actual_keys=ARRAY['changedFields']::text[];
    WHEN 'agency.automation_scheduled_action.created' THEN
      RETURN actual_keys=ARRAY['actionIndex','delayMinutes','eventType','ruleId','ruleVersion']::text[]
        AND (p_changes->>'actionIndex') ~ '^[0-4]$'
        AND (p_changes->>'delayMinutes') ~ '^(?:[1-9][0-9]{0,3}|100[0-7][0-9]|10080)$'
        AND p_changes->>'eventType' IN ('claim.created','claim.stage_changed','task.created','task.status_changed','task.assigned','task.due_date_changed')
        AND (p_changes->>'ruleId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        AND (p_changes->>'ruleVersion') ~ '^[1-9][0-9]{0,8}$';
    ELSE RETURN false;
  END CASE;
END
$$;

ALTER FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) RENAME TO ocs_audit_event_shape_is_safe_before_task_due_date;
CREATE FUNCTION public.ocs_audit_event_shape_is_safe(p_event_type text,p_changes jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT public.ocs_audit_event_shape_is_safe_before_task_due_date(p_event_type,
    CASE WHEN p_event_type='agency.automation_scheduled_action.created' AND p_changes->>'eventType'='task.due_date_changed'
      THEN jsonb_set(p_changes,'{eventType}','"task.assigned"'::jsonb) ELSE p_changes END)
$$;
REVOKE ALL ON FUNCTION public.ocs_audit_event_shape_is_safe(text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.ocs_audit_event_shape_is_safe_before_task_due_date(text,jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.app_finish_claim_automation_scheduled_action_legacy(p_agency_id uuid,p_action_id uuid,p_lease_token uuid)
RETURNS TABLE(status text,approval_id uuid,terminal_reason text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE worker record; job record; rule record; claim record; task record; member record; access_scope text; allowed boolean:=false;
  action_type text; proposal_title text; proposal_summary text; preview jsonb; created_approval_id uuid; now_at timestamptz:=clock_timestamp();
  final_status text; reason text;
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
      IF NOT FOUND OR task.version<>job.source_version OR task.status IN ('done','cancelled') THEN reason:='source_changed';
      ELSE
        SELECT source.agency_id,source.id,source.version,source.stage,source.status,source.loss_type,source.region,source.created_by,source.assignee_membership_id
          INTO claim FROM public.claims source WHERE source.agency_id=p_agency_id AND source.id=task.claim_id FOR SHARE;
        IF NOT FOUND OR claim.status<>'open' THEN reason:='source_changed'; END IF;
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
        IF reason IS NULL AND job.event_type IN ('task.assigned','task.due_date_changed') AND member.role<>'agency_admin' THEN
          IF NOT EXISTS(SELECT 1 FROM public.agency_role_capabilities c WHERE c.agency_id=p_agency_id AND c.role=member.role
            AND c.capabilities @> ARRAY['automations.manage','approvals.read','approvals.write','tasks.read','tasks.write']::text[] FOR SHARE) THEN reason:='capability_revoked';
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
      INSERT INTO public.approval_requests(id,agency_id,claim_id,action_type,title,summary,preview,status,created_by)
        VALUES(gen_random_uuid(),p_agency_id,claim.id,action_type,proposal_title,proposal_summary,preview,'draft',job.created_by)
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

CREATE OR REPLACE FUNCTION public.app_cancel_claim_automation_scheduled_action_legacy(p_agency_id uuid,p_action_id uuid,p_actor_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE job record; member record; access_policy record; access_scope text; task record; claim record; allowed boolean:=false;
BEGIN
  IF p_agency_id IS NULL OR p_action_id IS NULL OR p_actor_id IS NULL
    OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_actor_id IS DISTINCT FROM NULLIF(current_setting('ocs.actor_id',true),'')::uuid
    OR NOT public.app_auth_principal_is_active(p_actor_id) THEN
    RAISE EXCEPTION 'automation schedule cancellation is not authorized' USING ERRCODE='42501';
  END IF;
  SELECT schedule.* INTO job FROM public.agency_automation_scheduled_actions schedule
    WHERE schedule.agency_id=p_agency_id AND schedule.id=p_action_id FOR UPDATE;
  IF NOT FOUND OR job.created_by<>p_actor_id OR job.status<>'queued' OR job.expires_at<=clock_timestamp() THEN RETURN false; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.agencies agency WHERE agency.id=p_agency_id AND agency.status='active' FOR SHARE) THEN RETURN false; END IF;
  SELECT membership.agency_id,membership.id,membership.role,membership.status INTO member
    FROM public.memberships membership WHERE membership.agency_id=p_agency_id AND membership.user_id=p_actor_id AND membership.status='active' FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF member.role<>'agency_admin' AND NOT EXISTS(
    SELECT 1 FROM public.agency_role_capabilities capabilities WHERE capabilities.agency_id=p_agency_id AND capabilities.role=member.role
      AND capabilities.capabilities @> ARRAY['automations.manage']::text[] FOR SHARE
  ) THEN RETURN false; END IF;
  SELECT source.id,source.created_by,source.assignee_membership_id INTO claim FROM public.claims source
    WHERE source.agency_id=p_agency_id AND source.id=(job.event_data->>'claimId')::uuid AND source.status='open' FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT ap.claim_scope,ap.task_scope INTO access_policy FROM public.agency_access_policies ap
    WHERE ap.agency_id=p_agency_id AND ap.role=member.role FOR SHARE;
  access_scope:=CASE WHEN member.role='agency_admin' THEN 'agency_wide' ELSE COALESCE(access_policy.claim_scope,'assigned_or_created') END;
  allowed:=access_scope='agency_wide' OR claim.created_by=p_actor_id OR claim.assignee_membership_id=member.id;
  IF allowed AND job.event_type IN ('task.created','task.status_changed','task.assigned','task.due_date_changed') THEN
    SELECT source.id,source.claim_id,source.created_by,source.assignee_membership_id INTO task FROM public.tasks source WHERE source.agency_id=p_agency_id AND source.id=(job.event_data->>'taskId')::uuid
      AND source.claim_id=claim.id FOR SHARE;
    IF NOT FOUND THEN RETURN false; END IF;
    access_scope:=CASE WHEN member.role='agency_admin' THEN 'agency_wide' ELSE COALESCE(access_policy.task_scope,'assigned_or_created') END;
    allowed:=access_scope='agency_wide' OR task.created_by=p_actor_id OR task.assignee_membership_id=member.id;
  END IF;
  IF NOT allowed THEN RETURN false; END IF;
  INSERT INTO public.agency_automation_scheduled_action_events(id,agency_id,scheduled_action_id,actor_id,event_type,prior_status,next_status,attempt,terminal_reason)
    VALUES(gen_random_uuid(),p_agency_id,job.id,p_actor_id,'creator_cancelled','queued','cancelled',job.attempts,'creator_cancelled');
  UPDATE public.agency_automation_scheduled_actions SET status='cancelled',terminal_reason='creator_cancelled',updated_at=clock_timestamp()
    WHERE agency_id=p_agency_id AND id=job.id;
  RETURN true;
END $$;

COMMIT;
