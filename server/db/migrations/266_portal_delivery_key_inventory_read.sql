BEGIN;

GRANT SELECT(agency_id,key_id,status,created_at,updated_at)
  ON portal_delivery_encryption_key_versions TO ocs_portal_delivery_transition;

CREATE FUNCTION public.app_list_portal_delivery_key_inventory(
  p_agency_id uuid,p_limit integer,p_after_key_id text DEFAULT NULL
)
RETURNS TABLE(key_id text,status text,retained_ciphertexts bigint,created_at timestamptz,updated_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid;
BEGIN
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 101
    OR (p_after_key_id IS NOT NULL AND p_after_key_id !~ '^[A-Za-z0-9._-]{1,32}$') THEN
    RAISE EXCEPTION 'portal delivery key inventory request is not authorized' USING ERRCODE='42501';
  END IF;
  actor_id:=nullif(current_setting('ocs.actor_id',true),'')::uuid;
  IF actor_id IS NULL OR NOT EXISTS(
    SELECT 1 FROM public.memberships membership
    JOIN public.agencies agency ON agency.id=membership.agency_id
    WHERE membership.agency_id=p_agency_id AND membership.user_id=actor_id
      AND membership.role='agency_admin' AND membership.status='active' AND agency.status='active'
  ) THEN
    RAISE EXCEPTION 'active tenant administrator is required' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
  SELECT key.key_id,key.status,count(outbox.id)::bigint,key.created_at,key.updated_at
  FROM public.portal_delivery_encryption_key_versions key
  LEFT JOIN public.portal_delivery_outbox outbox
    ON outbox.agency_id=key.agency_id AND outbox.encryption_key_id=key.key_id AND outbox.encrypted_payload IS NOT NULL
  WHERE key.agency_id=p_agency_id AND (p_after_key_id IS NULL OR key.key_id>p_after_key_id)
  GROUP BY key.key_id,key.status,key.created_at,key.updated_at
  ORDER BY key.key_id
  LIMIT p_limit;
END $$;
ALTER FUNCTION public.app_list_portal_delivery_key_inventory(uuid,integer,text) OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_list_portal_delivery_key_inventory(uuid,integer,text) FROM PUBLIC,ocs_portal_delivery_worker,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_list_portal_delivery_key_inventory(uuid,integer,text) TO ocs_app;
COMMENT ON FUNCTION public.app_list_portal_delivery_key_inventory(uuid,integer,text) IS
  'Admin-only, tenant-bound key lifecycle inventory. Returns key IDs, status, timestamps, and aggregate retained-ciphertext counts only; ciphertext bytes and intent identifiers never leave the function.';

COMMIT;
