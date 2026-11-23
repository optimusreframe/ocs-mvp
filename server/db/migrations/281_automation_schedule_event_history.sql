BEGIN;

GRANT SELECT (id,agency_id,scheduled_action_id,event_type,prior_status,next_status,attempt,terminal_reason,occurred_at)
  ON agency_automation_scheduled_action_events TO ocs_automation_scheduled_transition;

CREATE FUNCTION public.app_list_automation_scheduled_action_events(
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
