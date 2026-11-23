BEGIN;

CREATE INDEX client_contact_challenges_expiry_idx
  ON client_contact_verification_challenges(agency_id,expires_at,id)
  WHERE status='pending';

GRANT SELECT (id) ON agencies TO ocs_client_contact_transition;

CREATE FUNCTION app_expire_local_contact_challenges(p_agency_id uuid,p_batch_size integer DEFAULT 100)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  previous_agency text;
  expired_count integer;
BEGIN
  IF (session_user<>'ocs_admin' AND current_setting('role',true) IS DISTINCT FROM 'ocs_admin')
    OR p_agency_id IS NULL OR p_batch_size IS NULL OR p_batch_size<1 OR p_batch_size>250 THEN
    RAISE EXCEPTION 'local contact challenge expiry is not authorized or invalid' USING ERRCODE='42501';
  END IF;

  previous_agency:=current_setting('ocs.agency_id',true);
  PERFORM set_config('ocs.agency_id',p_agency_id::text,true);
  IF NOT EXISTS (SELECT 1 FROM public.agencies a WHERE a.id=p_agency_id) THEN
    RAISE EXCEPTION 'agency unavailable' USING ERRCODE='42501';
  END IF;

  WITH candidates AS (
    SELECT c.agency_id,c.id
    FROM public.client_contact_verification_challenges c
    WHERE c.agency_id=p_agency_id AND c.status='pending' AND c.expires_at<=clock_timestamp()
    ORDER BY c.expires_at,c.id
    LIMIT p_batch_size
    FOR UPDATE SKIP LOCKED
  ), expired AS (
    UPDATE public.client_contact_verification_challenges c
      SET status='expired'
    FROM candidates candidate
    WHERE c.agency_id=candidate.agency_id AND c.id=candidate.id AND c.status='pending'
    RETURNING c.id
  ) SELECT count(*)::integer INTO expired_count FROM expired;

  PERFORM set_config('ocs.agency_id',coalesce(previous_agency,''),true);
  RETURN expired_count;
END $$;

ALTER FUNCTION app_expire_local_contact_challenges(uuid,integer) OWNER TO ocs_client_contact_transition;
REVOKE ALL ON FUNCTION app_expire_local_contact_challenges(uuid,integer) FROM PUBLIC,ocs_app,ocs_client_contact_transition;
GRANT EXECUTE ON FUNCTION app_expire_local_contact_challenges(uuid,integer) TO ocs_admin;

COMMENT ON FUNCTION app_expire_local_contact_challenges(uuid,integer) IS
  'Local-only bounded expiry transition; requires the project admin role, scopes RLS to one supplied agency, scrubs terminal challenge secrets via trigger, and never deletes history.';

COMMIT;
