BEGIN;

ALTER TABLE agency_automation_scheduled_actions
  ADD COLUMN source_task_id uuid,
  ADD COLUMN client_id uuid,
  ADD CONSTRAINT automation_schedule_task_fk FOREIGN KEY(agency_id,source_task_id) REFERENCES tasks(agency_id,id),
  ADD CONSTRAINT automation_schedule_client_fk FOREIGN KEY(agency_id,client_id) REFERENCES clients(agency_id,id),
  ADD CONSTRAINT automation_schedule_task_shape CHECK (
    (source_task_id IS NULL AND client_id IS NULL) OR
    (source_task_id IS NOT NULL AND source_version IS NOT NULL
      AND event_type IN ('task.created','task.status_changed') AND action->>'type' IS NOT DISTINCT FROM 'create_task_draft'
      AND event_data->>'taskId' IS NOT DISTINCT FROM source_task_id::text AND NOT event_data ? 'claimId'
      AND event_data->>'parentType' IS NOT DISTINCT FROM CASE WHEN client_id IS NULL THEN 'agency' ELSE 'client' END
      AND ((client_id IS NULL AND NOT event_data ? 'clientId') OR (client_id IS NOT NULL AND event_data->>'clientId' IS NOT DISTINCT FROM client_id::text)))
  );
CREATE INDEX automation_schedule_task_source_idx ON agency_automation_scheduled_actions(agency_id,source_task_id) WHERE source_task_id IS NOT NULL;

CREATE FUNCTION public.app_guard_automation_schedule_task_source() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE source_row record;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF (OLD.source_task_id IS NOT NULL OR NEW.source_task_id IS NOT NULL) AND
      (OLD.source_task_id,OLD.client_id,OLD.source_version,OLD.event_id,OLD.event_type,OLD.event_data,OLD.rule_id,OLD.rule_version,OLD.action_index,OLD.action,OLD.created_by,OLD.deduplication_key,OLD.delay_minutes)
      IS DISTINCT FROM
      (NEW.source_task_id,NEW.client_id,NEW.source_version,NEW.event_id,NEW.event_type,NEW.event_data,NEW.rule_id,NEW.rule_version,NEW.action_index,NEW.action,NEW.created_by,NEW.deduplication_key,NEW.delay_minutes) THEN
      RAISE EXCEPTION 'Scheduled Task provenance is immutable' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.source_task_id IS NOT NULL THEN
    SELECT claim_id,client_id,version,status,priority INTO source_row FROM public.tasks
      WHERE agency_id=NEW.agency_id AND id=NEW.source_task_id FOR SHARE;
    IF NOT FOUND OR source_row.claim_id IS NOT NULL OR source_row.client_id IS DISTINCT FROM NEW.client_id
      OR source_row.version IS DISTINCT FROM NEW.source_version OR NEW.event_data->>'priority' IS DISTINCT FROM source_row.priority
      OR (CASE WHEN NEW.event_type='task.created' THEN NEW.event_data->>'status' ELSE NEW.event_data->>'toStatus' END) IS DISTINCT FROM source_row.status THEN
      RAISE EXCEPTION 'Scheduled Task source does not match its event' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.app_guard_automation_schedule_task_source() FROM PUBLIC;
CREATE TRIGGER automation_schedule_task_source_guard BEFORE INSERT OR UPDATE ON agency_automation_scheduled_actions
FOR EACH ROW EXECUTE FUNCTION public.app_guard_automation_schedule_task_source();

-- Extend only the NOLOGIN transition role; the worker still has no table access.
GRANT SELECT(source_task_id,client_id) ON agency_automation_scheduled_actions TO ocs_automation_scheduled_transition;
GRANT SELECT(client_id,created_by,assignee_membership_id) ON tasks TO ocs_automation_scheduled_transition;
GRANT SELECT(agency_id,id,status,created_by) ON clients TO ocs_automation_scheduled_transition;
GRANT UPDATE(id) ON clients TO ocs_automation_scheduled_transition;
GRANT SELECT(client_id) ON claims TO ocs_automation_scheduled_transition;
GRANT SELECT(client_scope) ON agency_access_policies TO ocs_automation_scheduled_transition;
GRANT INSERT(source_task_id,source_task_version,client_id) ON approval_requests TO ocs_automation_scheduled_transition;

-- NULL version checks current access only (history/cancellation); completion also
-- fences the original source version and keeps existing terminal Task semantics.
CREATE FUNCTION public.app_task_schedule_source_reason(p_agency uuid,p_task uuid,p_client uuid,p_version integer,p_actor uuid,p_complete boolean)
RETURNS text LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE member record; source record; client_row record; policy record; caps text[]; need text[];
BEGIN
  IF p_agency IS DISTINCT FROM app_current_agency() OR NOT EXISTS(SELECT 1 FROM public.agencies WHERE id=p_agency AND status='active' FOR SHARE)
    OR NOT public.app_auth_principal_is_active(p_actor) THEN RETURN 'actor_inactive'; END IF;
  SELECT id,role INTO member FROM public.memberships WHERE agency_id=p_agency AND user_id=p_actor AND status='active' FOR SHARE;
  IF NOT FOUND THEN RETURN 'actor_inactive'; END IF;
  need:=ARRAY['automations.manage','tasks.read','tasks.write'];
  IF p_complete THEN need:=need||ARRAY['approvals.read','approvals.write']; END IF;
  IF p_client IS NOT NULL THEN need:=need||ARRAY['clients.read']; END IF;
  IF member.role<>'agency_admin' THEN
    SELECT capabilities INTO caps FROM public.agency_role_capabilities WHERE agency_id=p_agency AND role=member.role FOR SHARE;
    IF caps IS NULL OR NOT caps @> need THEN RETURN 'capability_revoked'; END IF;
  END IF;
  SELECT claim_scope,task_scope,client_scope INTO policy FROM public.agency_access_policies WHERE agency_id=p_agency AND role=member.role FOR SHARE;
  IF p_client IS NOT NULL THEN
    SELECT id,created_by,status INTO client_row FROM public.clients WHERE agency_id=p_agency AND id=p_client FOR SHARE;
    IF NOT FOUND OR client_row.status='deleted' THEN RETURN 'source_changed'; END IF;
    IF member.role<>'agency_admin' AND client_row.created_by<>p_actor AND COALESCE(policy.client_scope,'assigned_or_created')<>'agency_wide' AND NOT EXISTS(
      SELECT 1 FROM public.claims WHERE agency_id=p_agency AND client_id=p_client
        AND (created_by=p_actor OR assignee_membership_id=member.id OR policy.claim_scope='agency_wide') FOR SHARE
    ) THEN RETURN 'source_changed'; END IF;
  END IF;
  SELECT claim_id,client_id,version,status,created_by,assignee_membership_id INTO source FROM public.tasks WHERE agency_id=p_agency AND id=p_task FOR SHARE;
  IF NOT FOUND OR source.claim_id IS NOT NULL OR source.client_id IS DISTINCT FROM p_client
    OR (p_version IS NOT NULL AND (source.version<>p_version OR source.status IN ('done','cancelled'))) THEN RETURN 'source_changed'; END IF;
  IF member.role<>'agency_admin' AND source.created_by<>p_actor AND source.assignee_membership_id<>member.id
    AND COALESCE(policy.task_scope,'assigned_or_created')<>'agency_wide' THEN RETURN 'source_changed'; END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.app_task_schedule_source_reason(uuid,uuid,uuid,integer,uuid,boolean) FROM PUBLIC,ocs_app,ocs_automation_scheduled_worker;
GRANT EXECUTE ON FUNCTION public.app_task_schedule_source_reason(uuid,uuid,uuid,integer,uuid,boolean) TO ocs_automation_scheduled_transition;

CREATE FUNCTION public.app_can_read_task_automation_schedule(p_agency uuid,p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE job record; actor uuid:=NULLIF(current_setting('ocs.actor_id',true),'')::uuid;
BEGIN
  IF p_agency IS DISTINCT FROM app_current_agency() OR actor IS NULL THEN RETURN false; END IF;
  SELECT source_task_id,client_id,created_by INTO job FROM public.agency_automation_scheduled_actions WHERE agency_id=p_agency AND id=p_id;
  IF NOT FOUND THEN RETURN false; END IF;
  IF job.source_task_id IS NULL THEN RETURN true; END IF;
  IF job.created_by<>actor AND NOT EXISTS(SELECT 1 FROM public.memberships WHERE agency_id=p_agency AND user_id=actor AND status='active' AND role='agency_admin' FOR SHARE) THEN RETURN false; END IF;
  RETURN public.app_task_schedule_source_reason(p_agency,job.source_task_id,job.client_id,NULL,actor,false) IS NULL;
END $$;
ALTER FUNCTION public.app_can_read_task_automation_schedule(uuid,uuid) OWNER TO ocs_automation_scheduled_transition;
REVOKE ALL ON FUNCTION public.app_can_read_task_automation_schedule(uuid,uuid) FROM PUBLIC,ocs_automation_scheduled_worker;
GRANT EXECUTE ON FUNCTION public.app_can_read_task_automation_schedule(uuid,uuid) TO ocs_app;

ALTER FUNCTION public.app_finish_automation_scheduled_action(uuid,uuid,uuid) RENAME TO app_finish_claim_automation_scheduled_action_legacy;
REVOKE ALL ON FUNCTION public.app_finish_claim_automation_scheduled_action_legacy(uuid,uuid,uuid) FROM PUBLIC,ocs_app,ocs_automation_scheduled_worker;
GRANT EXECUTE ON FUNCTION public.app_finish_claim_automation_scheduled_action_legacy(uuid,uuid,uuid) TO ocs_automation_scheduled_transition;

CREATE FUNCTION public.app_finish_automation_scheduled_action(p_agency_id uuid,p_action_id uuid,p_lease_token uuid)
RETURNS TABLE(status text,approval_id uuid,terminal_reason text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE job record; worker record; rule record; reason text; final_status text:='cancelled'; aid uuid; preview_data jsonb; now_at timestamptz:=clock_timestamp();
BEGIN
  IF p_agency_id IS DISTINCT FROM app_current_agency() OR p_agency_id IS NULL OR p_action_id IS NULL OR p_lease_token IS NULL
    OR NOT public.app_verify_automation_scheduled_worker_identity(p_agency_id) THEN
    RAISE EXCEPTION 'automation schedule completion is not authorized' USING ERRCODE='42501'; END IF;
  SELECT source_task_id INTO job FROM public.agency_automation_scheduled_actions WHERE agency_id=p_agency_id AND id=p_action_id;
  IF job.source_task_id IS NULL THEN RETURN QUERY SELECT * FROM public.app_finish_claim_automation_scheduled_action_legacy(p_agency_id,p_action_id,p_lease_token);RETURN; END IF;
  SELECT identity.worker_actor_id INTO worker FROM public.agency_automation_scheduled_worker_identities identity WHERE identity.agency_id=p_agency_id
    AND identity.db_role=COALESCE(NULLIF(current_setting('role',true),'none')::name,session_user::name) AND identity.status='active' FOR SHARE;
  SELECT s.* INTO job FROM public.agency_automation_scheduled_actions s WHERE s.agency_id=p_agency_id AND s.id=p_action_id FOR UPDATE;
  IF NOT FOUND OR job.status<>'leased' OR job.lease_actor_id<>worker.worker_actor_id OR job.lease_token<>p_lease_token OR job.lease_expires_at<=now_at THEN RETURN; END IF;
  IF job.expires_at<=now_at THEN final_status:='expired';reason:='expired';
  ELSE
    SELECT r.id,r.version,r.name,r.status,r.actions,r.trigger INTO rule FROM public.agency_automation_rules r WHERE r.agency_id=p_agency_id AND r.id=job.rule_id FOR SHARE;
    IF NOT FOUND OR rule.status<>'active' OR rule.version<>job.rule_version OR rule.actions->job.action_index IS DISTINCT FROM job.action OR rule.trigger<>job.event_type THEN reason:='rule_changed';
    ELSE reason:=public.app_task_schedule_source_reason(p_agency_id,job.source_task_id,job.client_id,job.source_version,job.created_by,true); END IF;
    IF reason IS NULL AND COALESCE((SELECT (settings#>>'{capabilities,internalTask}')::boolean FROM public.agency_ai_policies WHERE agency_id=p_agency_id FOR SHARE),true) IS NOT TRUE THEN reason:='policy_disabled'; END IF;
    IF reason IS NULL THEN
      preview_data:=jsonb_build_object('actionScope','internalTask','taskPriority',job.action->>'priority','automationRuleId',rule.id,'automationRuleVersion',rule.version,'automationEventType',job.event_type,'automationDeduplicationKey',job.deduplication_key)
        ||CASE WHEN job.action ? 'dueInDays' THEN jsonb_build_object('taskDueInDays',(job.action->>'dueInDays')::integer) ELSE '{}'::jsonb END;
      INSERT INTO public.approval_requests(id,agency_id,action_type,title,summary,preview,status,created_by,source_task_id,source_task_version,client_id)
        VALUES(gen_random_uuid(),p_agency_id,'ai_proposal',job.action->>'title',format('Internal task proposal from automation "%s". Human review and explicit application are required; no task is created automatically.',rule.name),preview_data,'draft',job.created_by,job.source_task_id,job.source_version,job.client_id) RETURNING id INTO aid;
      INSERT INTO public.audit_events(id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id)
        VALUES(gen_random_uuid(),p_agency_id,worker.worker_actor_id,'automation.approval_draft.created','approval_request',aid,'success',jsonb_build_object('actionType','ai_proposal','eventType',job.event_type,'ruleId',rule.id,'ruleVersion',rule.version),'automation-scheduler:'||job.id::text);
      final_status:='created';
    END IF;
  END IF;
  INSERT INTO public.agency_automation_scheduled_action_events(id,agency_id,scheduled_action_id,actor_id,event_type,prior_status,next_status,attempt,terminal_reason)
    VALUES(gen_random_uuid(),p_agency_id,job.id,worker.worker_actor_id,CASE final_status WHEN 'created' THEN 'approval_created' WHEN 'expired' THEN 'expired' ELSE 'cancelled' END,'leased',final_status,job.attempts,reason);
  UPDATE public.agency_automation_scheduled_actions s SET status=final_status,approval_id=aid,lease_actor_id=NULL,lease_token=NULL,lease_expires_at=NULL,terminal_reason=reason,updated_at=now_at WHERE s.agency_id=p_agency_id AND s.id=job.id;
  RETURN QUERY SELECT final_status,aid,reason;
END $$;
ALTER FUNCTION public.app_finish_automation_scheduled_action(uuid,uuid,uuid) OWNER TO ocs_automation_scheduled_transition;
REVOKE ALL ON FUNCTION public.app_finish_automation_scheduled_action(uuid,uuid,uuid) FROM PUBLIC,ocs_app;
GRANT EXECUTE ON FUNCTION public.app_finish_automation_scheduled_action(uuid,uuid,uuid) TO ocs_automation_scheduled_worker;

ALTER FUNCTION public.app_cancel_automation_scheduled_action(uuid,uuid,uuid) RENAME TO app_cancel_claim_automation_scheduled_action_legacy;
REVOKE ALL ON FUNCTION public.app_cancel_claim_automation_scheduled_action_legacy(uuid,uuid,uuid) FROM PUBLIC,ocs_app,ocs_automation_scheduled_worker;
GRANT EXECUTE ON FUNCTION public.app_cancel_claim_automation_scheduled_action_legacy(uuid,uuid,uuid) TO ocs_automation_scheduled_transition;
CREATE FUNCTION public.app_cancel_automation_scheduled_action(p_agency_id uuid,p_action_id uuid,p_actor_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE job record;
BEGIN
  IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency() OR p_actor_id IS NULL OR p_actor_id IS DISTINCT FROM NULLIF(current_setting('ocs.actor_id',true),'')::uuid THEN
    RAISE EXCEPTION 'automation schedule cancellation is not authorized' USING ERRCODE='42501'; END IF;
  SELECT source_task_id INTO job FROM public.agency_automation_scheduled_actions WHERE agency_id=p_agency_id AND id=p_action_id;
  IF job.source_task_id IS NULL THEN RETURN public.app_cancel_claim_automation_scheduled_action_legacy(p_agency_id,p_action_id,p_actor_id); END IF;
  SELECT s.* INTO job FROM public.agency_automation_scheduled_actions s WHERE s.agency_id=p_agency_id AND s.id=p_action_id FOR UPDATE;
  IF NOT FOUND OR job.created_by<>p_actor_id OR job.status<>'queued' OR job.expires_at<=clock_timestamp() THEN RETURN false; END IF;
  IF public.app_task_schedule_source_reason(p_agency_id,job.source_task_id,job.client_id,NULL,p_actor_id,false) IS NOT NULL THEN RETURN false; END IF;
  INSERT INTO public.agency_automation_scheduled_action_events(id,agency_id,scheduled_action_id,actor_id,event_type,prior_status,next_status,attempt,terminal_reason)
    VALUES(gen_random_uuid(),p_agency_id,job.id,p_actor_id,'creator_cancelled','queued','cancelled',job.attempts,'creator_cancelled');
  UPDATE public.agency_automation_scheduled_actions SET status='cancelled',terminal_reason='creator_cancelled',updated_at=clock_timestamp() WHERE agency_id=p_agency_id AND id=job.id;
  RETURN true;
END $$;
ALTER FUNCTION public.app_cancel_automation_scheduled_action(uuid,uuid,uuid) OWNER TO ocs_automation_scheduled_transition;
REVOKE ALL ON FUNCTION public.app_cancel_automation_scheduled_action(uuid,uuid,uuid) FROM PUBLIC,ocs_automation_scheduled_worker;
GRANT EXECUTE ON FUNCTION public.app_cancel_automation_scheduled_action(uuid,uuid,uuid) TO ocs_app;

CREATE OR REPLACE FUNCTION public.app_list_automation_scheduled_action_events(
  p_agency_id uuid,
  p_action_id uuid,
  p_actor_id uuid,
  p_before timestamptz,
  p_before_id uuid,
  p_limit integer
)
RETURNS TABLE(
  id uuid,
  event_type text,
  prior_status text,
  next_status text,
  attempt integer,
  terminal_reason text,
  occurred_at timestamptz
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE member record; schedule record; can_manage boolean:=false;
BEGIN
  IF p_agency_id IS NULL OR p_action_id IS NULL OR p_actor_id IS NULL
    OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_actor_id IS DISTINCT FROM NULLIF(current_setting('ocs.actor_id',true),'')::uuid
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 101
    OR (p_before IS NULL)<>(p_before_id IS NULL)
    OR NOT public.app_auth_principal_is_active(p_actor_id) THEN
    RAISE EXCEPTION 'automation schedule history access is not authorized' USING ERRCODE='42501';
  END IF;

  IF NOT EXISTS(SELECT 1 FROM public.agencies agency WHERE agency.id=p_agency_id AND agency.status='active') THEN
    RAISE EXCEPTION 'automation schedule history access is not authorized' USING ERRCODE='42501';
  END IF;
  SELECT membership.agency_id,membership.id,membership.role,membership.status INTO member
    FROM public.memberships membership
    WHERE membership.agency_id=p_agency_id AND membership.user_id=p_actor_id AND membership.status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'automation schedule history access is not authorized' USING ERRCODE='42501'; END IF;
  IF member.role='agency_admin' THEN can_manage:=true;
  ELSE
    SELECT capabilities.capabilities @> ARRAY['automations.manage']::text[] INTO can_manage
      FROM public.agency_role_capabilities capabilities
      WHERE capabilities.agency_id=p_agency_id AND capabilities.role=member.role FOR SHARE;
  END IF;
  IF can_manage IS NOT TRUE THEN RAISE EXCEPTION 'automation schedule history access is not authorized' USING ERRCODE='42501'; END IF;

  SELECT scheduled.agency_id,scheduled.id,scheduled.created_by INTO schedule
    FROM public.agency_automation_scheduled_actions scheduled
    WHERE scheduled.agency_id=p_agency_id AND scheduled.id=p_action_id;
  IF NOT FOUND OR (member.role<>'agency_admin' AND schedule.created_by<>p_actor_id) THEN RETURN; END IF;

  IF NOT public.app_can_read_task_automation_schedule(p_agency_id,p_action_id) THEN RETURN; END IF;
  RETURN QUERY
    SELECT event.id,event.event_type,event.prior_status,event.next_status,event.attempt,event.terminal_reason,event.occurred_at
    FROM public.agency_automation_scheduled_action_events event
    WHERE event.agency_id=p_agency_id AND event.scheduled_action_id=p_action_id
      AND (p_before IS NULL OR (event.occurred_at,event.id)<(p_before,p_before_id))
    ORDER BY event.occurred_at DESC,event.id DESC LIMIT p_limit;
END $$;

ALTER FUNCTION public.app_list_automation_scheduled_action_events(uuid,uuid,uuid,timestamptz,uuid,integer)
  OWNER TO ocs_automation_scheduled_transition;
REVOKE ALL ON FUNCTION public.app_list_automation_scheduled_action_events(uuid,uuid,uuid,timestamptz,uuid,integer)
  FROM PUBLIC,ocs_automation_scheduled_transition,ocs_automation_scheduled_worker;
GRANT EXECUTE ON FUNCTION public.app_list_automation_scheduled_action_events(uuid,uuid,uuid,timestamptz,uuid,integer)
  TO ocs_app;

COMMIT;
