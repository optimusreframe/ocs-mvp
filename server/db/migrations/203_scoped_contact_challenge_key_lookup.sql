BEGIN;

CREATE FUNCTION app_read_contact_challenge_key_id(
  p_agency_id uuid,p_actor_id uuid,p_client_id uuid,p_challenge_id uuid
)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  client_row record;
  key_id text;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id<>app_current_agency()
    OR p_actor_id IS NULL OR current_setting('ocs.actor_id',true) IS DISTINCT FROM p_actor_id::text
    OR p_client_id IS NULL OR p_challenge_id IS NULL THEN
    RAISE EXCEPTION 'contact challenge key lookup is not authorized' USING ERRCODE='42501';
  END IF;

  SELECT cl.id,cl.status,cl.created_by,m.id AS membership_id,m.role,ap.client_scope
  INTO client_row
  FROM public.clients cl
  JOIN public.memberships m ON m.agency_id=cl.agency_id AND m.user_id=p_actor_id AND m.status='active'
  LEFT JOIN public.agency_role_capabilities rc ON rc.agency_id=m.agency_id AND rc.role=m.role
  LEFT JOIN public.agency_access_policies ap ON ap.agency_id=m.agency_id AND ap.role=m.role
  WHERE cl.agency_id=p_agency_id AND cl.id=p_client_id AND cl.status='active'
    AND (m.role='agency_admin' OR ('clients.write'=ANY(rc.capabilities) AND (
      ap.client_scope='agency_wide' OR cl.created_by=p_actor_id OR EXISTS (
        SELECT 1 FROM public.claims c WHERE c.agency_id=cl.agency_id AND c.client_id=cl.id
          AND (c.created_by=p_actor_id OR c.assignee_membership_id=m.id)
      )
    )))
  FOR UPDATE OF cl;
  IF NOT FOUND THEN RAISE EXCEPTION 'contact challenge key lookup is not authorized' USING ERRCODE='42501'; END IF;

  SELECT c.fingerprint_key_id INTO key_id
  FROM public.client_contact_verification_challenges c
  WHERE c.agency_id=p_agency_id AND c.client_id=p_client_id AND c.id=p_challenge_id AND c.status='pending';
  RETURN key_id;
END $$;

ALTER FUNCTION app_read_contact_challenge_key_id(uuid,uuid,uuid,uuid) OWNER TO ocs_client_contact_transition;
REVOKE ALL ON FUNCTION app_read_contact_challenge_key_id(uuid,uuid,uuid,uuid) FROM PUBLIC,ocs_client_contact_transition;
GRANT EXECUTE ON FUNCTION app_read_contact_challenge_key_id(uuid,uuid,uuid,uuid) TO ocs_app;

COMMENT ON FUNCTION app_read_contact_challenge_key_id(uuid,uuid,uuid,uuid) IS
  'Returns only the key identifier for one tenant-scoped pending challenge after rechecking actor membership, clients.write capability, and client scope; digest and contact fingerprint remain unavailable to ocs_app.';

COMMIT;
