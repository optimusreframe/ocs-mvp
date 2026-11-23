BEGIN;

DO $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='ocs_automation_scheduled_worker') THEN
    CREATE ROLE ocs_automation_scheduled_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='ocs_automation_scheduled_transition') THEN
    CREATE ROLE ocs_automation_scheduled_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;
ALTER ROLE ocs_automation_scheduled_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
ALTER ROLE ocs_automation_scheduled_transition NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO ocs_automation_scheduled_worker,ocs_automation_scheduled_transition;

ALTER TABLE agency_automation_scheduled_actions
  ADD COLUMN lease_actor_id uuid,
  ADD COLUMN terminal_reason text CHECK(terminal_reason IS NULL OR terminal_reason IN ('rule_changed','source_changed','actor_inactive','capability_revoked','claim_scope_changed','policy_disabled','expired','attempts_exhausted')),
  ADD CONSTRAINT automation_schedule_lease_actor_pair CHECK((lease_actor_id IS NULL)=(lease_token IS NULL));

CREATE TABLE agency_automation_scheduled_worker_identities (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE RESTRICT,
  db_role name NOT NULL,
  worker_actor_id uuid NOT NULL CHECK(worker_actor_id='00000000-0000-4000-8000-000000000022'),
  status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','revoked')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(agency_id,db_role),
  UNIQUE(agency_id,worker_actor_id)
);
ALTER TABLE agency_automation_scheduled_worker_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_automation_scheduled_worker_identities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_automation_scheduled_worker_identities
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON agency_automation_scheduled_worker_identities FROM PUBLIC,ocs_app,ocs_automation_scheduled_worker,ocs_automation_scheduled_transition;

CREATE TABLE agency_automation_scheduled_action_events (
  id uuid PRIMARY KEY,
  agency_id uuid NOT NULL,
  scheduled_action_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  event_type text NOT NULL CHECK(event_type IN ('leased','lease_reclaimed','approval_created','cancelled','expired','failed')),
  prior_status text NOT NULL CHECK(prior_status IN ('queued','leased')),
  next_status text NOT NULL CHECK(next_status IN ('queued','leased','created','cancelled','expired','failed')),
  attempt integer NOT NULL CHECK(attempt BETWEEN 0 AND 5),
  terminal_reason text CHECK(terminal_reason IS NULL OR terminal_reason IN ('rule_changed','source_changed','actor_inactive','capability_revoked','claim_scope_changed','policy_disabled','expired','attempts_exhausted')),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(agency_id,scheduled_action_id) REFERENCES agency_automation_scheduled_actions(agency_id,id) ON DELETE RESTRICT,
  CHECK(
    (event_type='leased' AND prior_status='queued' AND next_status='leased' AND attempt BETWEEN 1 AND 5 AND terminal_reason IS NULL)
    OR (event_type='lease_reclaimed' AND prior_status='leased' AND next_status='queued' AND attempt BETWEEN 1 AND 4 AND terminal_reason IS NULL)
    OR (event_type='approval_created' AND prior_status='leased' AND next_status='created' AND attempt BETWEEN 1 AND 5 AND terminal_reason IS NULL)
    OR (event_type='cancelled' AND prior_status='leased' AND next_status='cancelled' AND attempt BETWEEN 1 AND 5 AND terminal_reason IN ('rule_changed','source_changed','actor_inactive','capability_revoked','claim_scope_changed','policy_disabled'))
    OR (event_type='expired' AND prior_status IN ('queued','leased') AND next_status='expired' AND terminal_reason='expired')
    OR (event_type='failed' AND prior_status='leased' AND next_status='failed' AND terminal_reason IN ('attempts_exhausted','expired'))
  )
);
ALTER TABLE agency_automation_scheduled_action_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE agency_automation_scheduled_action_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON agency_automation_scheduled_action_events
  USING(agency_id=app_current_agency()) WITH CHECK(agency_id=app_current_agency());
REVOKE ALL ON agency_automation_scheduled_action_events FROM PUBLIC,ocs_app,ocs_automation_scheduled_worker,ocs_automation_scheduled_transition;

GRANT SELECT (agency_id,db_role,worker_actor_id,status) ON agency_automation_scheduled_worker_identities TO ocs_automation_scheduled_transition;
GRANT UPDATE (worker_actor_id) ON agency_automation_scheduled_worker_identities TO ocs_automation_scheduled_transition;
GRANT SELECT (id,status) ON agencies TO ocs_automation_scheduled_transition;
GRANT SELECT (agency_id,id,rule_id,rule_version,event_id,event_type,event_data,source_version,action_index,action,created_by,deduplication_key,delay_minutes,status,attempts,available_at,expires_at,lease_actor_id,lease_token,lease_expires_at,approval_id,terminal_reason,created_at,updated_at)
  ON agency_automation_scheduled_actions TO ocs_automation_scheduled_transition;
GRANT UPDATE (status,attempts,lease_actor_id,lease_token,lease_expires_at,approval_id,terminal_reason,updated_at)
  ON agency_automation_scheduled_actions TO ocs_automation_scheduled_transition;
GRANT SELECT (agency_id,id,version,name,trigger,conditions,actions,status,created_by) ON agency_automation_rules TO ocs_automation_scheduled_transition;
GRANT UPDATE (id) ON agency_automation_rules TO ocs_automation_scheduled_transition;
GRANT SELECT (agency_id,id,user_id,role,status) ON memberships TO ocs_automation_scheduled_transition;
GRANT UPDATE (id) ON memberships TO ocs_automation_scheduled_transition;
GRANT SELECT (agency_id,role,capabilities) ON agency_role_capabilities TO ocs_automation_scheduled_transition;
GRANT UPDATE (role) ON agency_role_capabilities TO ocs_automation_scheduled_transition;
GRANT SELECT (agency_id,role,claim_scope,task_scope) ON agency_access_policies TO ocs_automation_scheduled_transition;
GRANT UPDATE (role) ON agency_access_policies TO ocs_automation_scheduled_transition;
GRANT SELECT (agency_id,settings) ON agency_ai_policies TO ocs_automation_scheduled_transition;
GRANT UPDATE (agency_id) ON agency_ai_policies TO ocs_automation_scheduled_transition;
GRANT SELECT (agency_id,id,version,stage,status,loss_type,region,created_by,assignee_membership_id) ON claims TO ocs_automation_scheduled_transition;
GRANT UPDATE (id) ON claims TO ocs_automation_scheduled_transition;
GRANT SELECT (agency_id,id,claim_id,version,status,priority) ON tasks TO ocs_automation_scheduled_transition;
GRANT UPDATE (id) ON tasks TO ocs_automation_scheduled_transition;
GRANT INSERT (id,agency_id,claim_id,action_type,title,summary,preview,status,created_by) ON approval_requests TO ocs_automation_scheduled_transition;
GRANT SELECT (id) ON approval_requests TO ocs_automation_scheduled_transition;
GRANT INSERT (id,agency_id,actor_id,event_type,object_type,object_id,result,changes,request_id) ON audit_events TO ocs_automation_scheduled_transition;
GRANT SELECT (agency_id,id,actor_id,event_type,object_type,object_id,result,changes,request_id) ON audit_events TO ocs_automation_scheduled_transition;
GRANT INSERT (id,agency_id,scheduled_action_id,actor_id,event_type,prior_status,next_status,attempt,terminal_reason) ON agency_automation_scheduled_action_events TO ocs_automation_scheduled_transition;
GRANT SELECT (agency_id,scheduled_action_id,event_type,prior_status,next_status,attempt,actor_id) ON agency_automation_scheduled_action_events TO ocs_automation_scheduled_transition;
GRANT EXECUTE ON FUNCTION app_current_agency(),app_auth_principal_is_active(uuid) TO ocs_automation_scheduled_transition;

CREATE FUNCTION public.reject_automation_schedule_event_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN RAISE EXCEPTION 'automation schedule events are immutable' USING ERRCODE='55000'; END $$;
REVOKE ALL ON FUNCTION public.reject_automation_schedule_event_mutation() FROM PUBLIC,ocs_app,ocs_automation_scheduled_worker,ocs_automation_scheduled_transition;
CREATE TRIGGER automation_schedule_events_immutable BEFORE UPDATE OR DELETE ON agency_automation_scheduled_action_events
  FOR EACH ROW EXECUTE FUNCTION public.reject_automation_schedule_event_mutation();

CREATE FUNCTION public.require_automation_schedule_transition_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE expected_event text;
BEGIN
  IF NEW.status=OLD.status AND NEW.attempts=OLD.attempts AND NEW.approval_id IS NOT DISTINCT FROM OLD.approval_id THEN RETURN NULL; END IF;
  expected_event:=CASE NEW.status WHEN 'leased' THEN 'leased' WHEN 'created' THEN 'approval_created'
    WHEN 'cancelled' THEN 'cancelled' WHEN 'expired' THEN 'expired' WHEN 'failed' THEN 'failed' WHEN 'queued' THEN 'lease_reclaimed' END;
  IF expected_event IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.agency_automation_scheduled_action_events event
    WHERE event.agency_id=NEW.agency_id AND event.scheduled_action_id=NEW.id AND event.event_type=expected_event
      AND event.prior_status=OLD.status AND event.next_status=NEW.status AND event.attempt=NEW.attempts
      AND event.actor_id=NULLIF(current_setting('ocs.actor_id',true),'')::uuid
  ) THEN RAISE EXCEPTION 'scheduled automation update requires an immutable transition event' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $$;
ALTER FUNCTION public.require_automation_schedule_transition_event() OWNER TO ocs_automation_scheduled_transition;
REVOKE ALL ON FUNCTION public.require_automation_schedule_transition_event() FROM PUBLIC,ocs_app,ocs_automation_scheduled_worker,ocs_automation_scheduled_transition;
CREATE TRIGGER automation_schedule_transition_event_required AFTER UPDATE ON agency_automation_scheduled_actions
  FOR EACH ROW EXECUTE FUNCTION public.require_automation_schedule_transition_event();

CREATE FUNCTION public.app_verify_automation_scheduled_worker_identity(p_agency_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE worker record; configured_role name;
BEGIN
  configured_role:=COALESCE(NULLIF(current_setting('role',true),'none')::name,session_user::name);
  IF (session_user<>'ocs_automation_scheduled_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_automation_scheduled_worker')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency() THEN RETURN false; END IF;
  SELECT identity.worker_actor_id INTO worker FROM public.agency_automation_scheduled_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=configured_role AND identity.status='active' FOR SHARE;
  RETURN FOUND AND current_setting('ocs.actor_id',true) IS NOT DISTINCT FROM worker.worker_actor_id::text;
END $$;
ALTER FUNCTION public.app_verify_automation_scheduled_worker_identity(uuid) OWNER TO ocs_automation_scheduled_transition;
REVOKE ALL ON FUNCTION public.app_verify_automation_scheduled_worker_identity(uuid) FROM PUBLIC,ocs_app,ocs_automation_scheduled_worker,ocs_automation_scheduled_transition;
GRANT EXECUTE ON FUNCTION public.app_verify_automation_scheduled_worker_identity(uuid) TO ocs_automation_scheduled_worker;
GRANT EXECUTE ON FUNCTION public.app_verify_automation_scheduled_worker_identity(uuid) TO ocs_automation_scheduled_transition;

CREATE FUNCTION public.app_lease_automation_scheduled_action(p_agency_id uuid,p_lease_seconds integer)
RETURNS TABLE(id uuid,rule_id uuid,rule_version integer,event_id text,event_type text,event_data jsonb,source_version integer,action_index integer,action jsonb,created_by uuid,deduplication_key text,attempts integer,lease_actor_id uuid,lease_token uuid,lease_expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE worker record; candidate record; now_at timestamptz:=clock_timestamp(); next_status text;
BEGIN
  IF p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency() OR p_lease_seconds NOT BETWEEN 30 AND 900
    OR NOT public.app_verify_automation_scheduled_worker_identity(p_agency_id) THEN
    RAISE EXCEPTION 'automation schedule lease is not authorized' USING ERRCODE='42501';
  END IF;
  SELECT identity.worker_actor_id INTO worker FROM public.agency_automation_scheduled_worker_identities identity
  WHERE identity.agency_id=p_agency_id AND identity.db_role=COALESCE(NULLIF(current_setting('role',true),'none')::name,session_user::name) AND identity.status='active' FOR SHARE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.agencies agency WHERE agency.id=p_agency_id AND agency.status='active') THEN RETURN; END IF;

  SELECT schedule.* INTO candidate FROM public.agency_automation_scheduled_actions schedule
  WHERE schedule.agency_id=p_agency_id AND schedule.status='leased' AND schedule.lease_expires_at<=now_at
  ORDER BY schedule.lease_expires_at,schedule.id FOR UPDATE SKIP LOCKED LIMIT 1;
  IF FOUND THEN
    next_status:=CASE WHEN candidate.expires_at<=now_at THEN 'expired' WHEN candidate.attempts>=5 THEN 'failed' ELSE 'queued' END;
    INSERT INTO public.agency_automation_scheduled_action_events(id,agency_id,scheduled_action_id,actor_id,event_type,prior_status,next_status,attempt,terminal_reason)
      VALUES(gen_random_uuid(),p_agency_id,candidate.id,worker.worker_actor_id,
        CASE next_status WHEN 'queued' THEN 'lease_reclaimed' WHEN 'expired' THEN 'expired' ELSE 'failed' END,
        'leased',next_status,candidate.attempts,CASE WHEN next_status='expired' THEN 'expired' WHEN next_status='failed' THEN 'attempts_exhausted' END);
    UPDATE public.agency_automation_scheduled_actions schedule SET status=next_status,lease_actor_id=NULL,lease_token=NULL,lease_expires_at=NULL,
      terminal_reason=CASE WHEN next_status='expired' THEN 'expired' WHEN next_status='failed' THEN 'attempts_exhausted' END,updated_at=now_at
      WHERE schedule.agency_id=p_agency_id AND schedule.id=candidate.id;
  END IF;

  SELECT schedule.* INTO candidate FROM public.agency_automation_scheduled_actions schedule
  WHERE schedule.agency_id=p_agency_id AND schedule.status='queued' AND schedule.expires_at<=now_at
  ORDER BY schedule.expires_at,schedule.id FOR UPDATE SKIP LOCKED LIMIT 1;
  IF FOUND THEN
    INSERT INTO public.agency_automation_scheduled_action_events(id,agency_id,scheduled_action_id,actor_id,event_type,prior_status,next_status,attempt,terminal_reason)
      VALUES(gen_random_uuid(),p_agency_id,candidate.id,worker.worker_actor_id,'expired','queued','expired',candidate.attempts,'expired');
    UPDATE public.agency_automation_scheduled_actions schedule SET status='expired',lease_actor_id=NULL,lease_token=NULL,lease_expires_at=NULL,
      terminal_reason='expired',updated_at=now_at WHERE schedule.agency_id=p_agency_id AND schedule.id=candidate.id;
  END IF;

  SELECT schedule.* INTO candidate FROM public.agency_automation_scheduled_actions schedule
  WHERE schedule.agency_id=p_agency_id AND schedule.status='queued' AND schedule.available_at<=now_at AND schedule.expires_at>now_at
  ORDER BY schedule.available_at,schedule.created_at,schedule.id FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  IF candidate.attempts>=5 THEN
    INSERT INTO public.agency_automation_scheduled_action_events(id,agency_id,scheduled_action_id,actor_id,event_type,prior_status,next_status,attempt,terminal_reason)
      VALUES(gen_random_uuid(),p_agency_id,candidate.id,worker.worker_actor_id,'failed','queued','failed',candidate.attempts,'attempts_exhausted');
    UPDATE public.agency_automation_scheduled_actions SET status='failed',terminal_reason='attempts_exhausted',updated_at=now_at
      WHERE agency_id=p_agency_id AND id=candidate.id;
    RETURN;
  END IF;
  INSERT INTO public.agency_automation_scheduled_action_events(id,agency_id,scheduled_action_id,actor_id,event_type,prior_status,next_status,attempt)
    VALUES(gen_random_uuid(),p_agency_id,candidate.id,worker.worker_actor_id,'leased','queued','leased',candidate.attempts+1);
  RETURN QUERY UPDATE public.agency_automation_scheduled_actions schedule SET status='leased',attempts=schedule.attempts+1,
    lease_actor_id=worker.worker_actor_id,lease_token=gen_random_uuid(),lease_expires_at=now_at+(p_lease_seconds*interval '1 second'),terminal_reason=NULL,updated_at=now_at
    WHERE schedule.agency_id=p_agency_id AND schedule.id=candidate.id
    RETURNING schedule.id,schedule.rule_id,schedule.rule_version,schedule.event_id,schedule.event_type,schedule.event_data,
      schedule.source_version,schedule.action_index,schedule.action,schedule.created_by,schedule.deduplication_key,schedule.attempts,
      schedule.lease_actor_id,schedule.lease_token,schedule.lease_expires_at;
END $$;
ALTER FUNCTION public.app_lease_automation_scheduled_action(uuid,integer) OWNER TO ocs_automation_scheduled_transition;
REVOKE ALL ON FUNCTION public.app_lease_automation_scheduled_action(uuid,integer) FROM PUBLIC,ocs_app,ocs_automation_scheduled_worker,ocs_automation_scheduled_transition;
GRANT EXECUTE ON FUNCTION public.app_lease_automation_scheduled_action(uuid,integer) TO ocs_automation_scheduled_worker;

CREATE FUNCTION public.app_finish_automation_scheduled_action(p_agency_id uuid,p_action_id uuid,p_lease_token uuid)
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
      SELECT source.agency_id,source.id,source.claim_id,source.version,source.status,source.priority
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
ALTER FUNCTION public.app_finish_automation_scheduled_action(uuid,uuid,uuid) OWNER TO ocs_automation_scheduled_transition;
REVOKE ALL ON FUNCTION public.app_finish_automation_scheduled_action(uuid,uuid,uuid) FROM PUBLIC,ocs_app,ocs_automation_scheduled_worker,ocs_automation_scheduled_transition;
GRANT EXECUTE ON FUNCTION public.app_finish_automation_scheduled_action(uuid,uuid,uuid) TO ocs_automation_scheduled_worker;

COMMENT ON ROLE ocs_automation_scheduled_worker IS 'Tenant-bound local worker capability; it can only lease and finish delayed proposal intents through reviewed functions.';
COMMENT ON ROLE ocs_automation_scheduled_transition IS 'NOLOGIN database transition owner for lease-fenced scheduled automation proposal creation.';

COMMIT;
