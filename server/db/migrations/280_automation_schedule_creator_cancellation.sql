BEGIN;

ALTER TABLE agency_automation_scheduled_actions
  DROP CONSTRAINT agency_automation_scheduled_actions_terminal_reason_check,
  ADD CONSTRAINT agency_automation_scheduled_actions_terminal_reason_check
    CHECK(terminal_reason IS NULL OR terminal_reason IN ('rule_changed','source_changed','actor_inactive','capability_revoked','claim_scope_changed','policy_disabled','expired','attempts_exhausted','creator_cancelled'));

ALTER TABLE agency_automation_scheduled_action_events
  DROP CONSTRAINT agency_automation_scheduled_action_events_event_type_check,
  ADD CONSTRAINT agency_automation_scheduled_action_events_event_type_check
    CHECK(event_type IN ('leased','lease_reclaimed','approval_created','cancelled','creator_cancelled','expired','failed')),
  DROP CONSTRAINT agency_automation_scheduled_action_events_terminal_reason_check,
  ADD CONSTRAINT agency_automation_scheduled_action_events_terminal_reason_check
    CHECK(terminal_reason IS NULL OR terminal_reason IN ('rule_changed','source_changed','actor_inactive','capability_revoked','claim_scope_changed','policy_disabled','expired','attempts_exhausted','creator_cancelled')),
  DROP CONSTRAINT agency_automation_scheduled_action_events_check,
  ADD CONSTRAINT agency_automation_scheduled_action_events_transition_check CHECK(
    (event_type='leased' AND prior_status='queued' AND next_status='leased' AND attempt BETWEEN 1 AND 5 AND terminal_reason IS NULL)
    OR (event_type='lease_reclaimed' AND prior_status='leased' AND next_status='queued' AND attempt BETWEEN 1 AND 4 AND terminal_reason IS NULL)
    OR (event_type='approval_created' AND prior_status='leased' AND next_status='created' AND attempt BETWEEN 1 AND 5 AND terminal_reason IS NULL)
    OR (event_type='cancelled' AND prior_status='leased' AND next_status='cancelled' AND attempt BETWEEN 1 AND 5 AND terminal_reason IN ('rule_changed','source_changed','actor_inactive','capability_revoked','claim_scope_changed','policy_disabled'))
    OR (event_type='creator_cancelled' AND prior_status='queued' AND next_status='cancelled' AND attempt BETWEEN 0 AND 5 AND terminal_reason='creator_cancelled')
    OR (event_type='expired' AND prior_status IN ('queued','leased') AND next_status='expired' AND terminal_reason='expired')
    OR (event_type='failed' AND prior_status='leased' AND next_status='failed' AND terminal_reason IN ('attempts_exhausted','expired'))
  );

CREATE OR REPLACE FUNCTION public.require_automation_schedule_transition_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE expected_event text;
BEGIN
  IF NEW.status=OLD.status AND NEW.attempts=OLD.attempts AND NEW.approval_id IS NOT DISTINCT FROM OLD.approval_id THEN RETURN NULL; END IF;
  expected_event:=CASE NEW.status WHEN 'leased' THEN 'leased' WHEN 'created' THEN 'approval_created'
    WHEN 'cancelled' THEN CASE WHEN NEW.terminal_reason='creator_cancelled' THEN 'creator_cancelled' ELSE 'cancelled' END
    WHEN 'expired' THEN 'expired' WHEN 'failed' THEN 'failed' WHEN 'queued' THEN 'lease_reclaimed' END;
  IF expected_event IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.agency_automation_scheduled_action_events event
    WHERE event.agency_id=NEW.agency_id AND event.scheduled_action_id=NEW.id AND event.event_type=expected_event
      AND event.prior_status=OLD.status AND event.next_status=NEW.status AND event.attempt=NEW.attempts
      AND event.actor_id=NULLIF(current_setting('ocs.actor_id',true),'')::uuid
  ) THEN RAISE EXCEPTION 'scheduled automation update requires an immutable transition event' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $$;

GRANT SELECT (agency_id,id,claim_id,created_by,assignee_membership_id,version,status) ON tasks TO ocs_automation_scheduled_transition;
GRANT UPDATE (id) ON agencies TO ocs_automation_scheduled_transition;

CREATE FUNCTION public.app_cancel_automation_scheduled_action(p_agency_id uuid,p_action_id uuid,p_actor_id uuid)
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
  IF allowed AND job.event_type IN ('task.created','task.status_changed') THEN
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
ALTER FUNCTION public.app_cancel_automation_scheduled_action(uuid,uuid,uuid) OWNER TO ocs_automation_scheduled_transition;
REVOKE ALL ON FUNCTION public.app_cancel_automation_scheduled_action(uuid,uuid,uuid) FROM PUBLIC,ocs_app,ocs_automation_scheduled_worker,ocs_automation_scheduled_transition;
GRANT EXECUTE ON FUNCTION public.app_cancel_automation_scheduled_action(uuid,uuid,uuid) TO ocs_app;

COMMIT;
