BEGIN;

GRANT SELECT(agency_id,event_id,key_id,actor_id,prior_status,next_status,occurred_at)
  ON portal_delivery_encryption_key_events TO ocs_portal_delivery_transition;

CREATE FUNCTION public.app_list_portal_delivery_key_history(
  p_agency_id uuid,p_limit integer,p_before timestamptz DEFAULT NULL,p_before_id uuid DEFAULT NULL
)
RETURNS TABLE(event_id uuid,key_id text,actor_id uuid,prior_status text,next_status text,occurred_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor uuid;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 101
    OR ((p_before IS NULL) IS DISTINCT FROM (p_before_id IS NULL)) THEN
    RAISE EXCEPTION 'portal delivery key history request is not authorized' USING ERRCODE='42501';
  END IF;
  actor:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF actor IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.memberships membership
    JOIN public.agencies agency ON agency.id=membership.agency_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor
      AND membership.role='agency_admin' AND membership.status='active' AND agency.status='active'
  ) THEN
    RAISE EXCEPTION 'active tenant administrator is required' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
  SELECT event.event_id,event.key_id,event.actor_id,event.prior_status,event.next_status,event.occurred_at
  FROM public.portal_delivery_encryption_key_events event
  WHERE event.agency_id=p_agency_id
    AND (p_before IS NULL OR (event.occurred_at,event.event_id)<(p_before,p_before_id))
  ORDER BY event.occurred_at DESC,event.event_id DESC
  LIMIT p_limit;
END $$;
ALTER FUNCTION public.app_list_portal_delivery_key_history(uuid,integer,timestamptz,uuid) OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_list_portal_delivery_key_history(uuid,integer,timestamptz,uuid) FROM PUBLIC,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_list_portal_delivery_key_history(uuid,integer,timestamptz,uuid) TO ocs_app;
COMMENT ON FUNCTION public.app_list_portal_delivery_key_history(uuid,integer,timestamptz,uuid) IS
  'Admin-only, tenant-bound read of the append-only portal key lifecycle ledger. Returns lifecycle metadata and actor identity only for same-actor projection; never returns key bytes, ciphertext, delivery IDs, or raw actor identifiers.';

COMMIT;
