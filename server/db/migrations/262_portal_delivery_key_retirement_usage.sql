BEGIN;

CREATE FUNCTION public.app_portal_delivery_key_usage(p_agency_id uuid)
RETURNS TABLE(encryption_key_id text,retained_ciphertexts bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF (session_user<>'ocs_portal_delivery_worker' AND current_setting('role',true) IS DISTINCT FROM 'ocs_portal_delivery_worker')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR current_setting('ocs.actor_id',true) IS DISTINCT FROM '00000000-0000-4000-8000-000000000021'
    OR NOT pg_has_role(session_user,'ocs_portal_delivery_worker','MEMBER')
    OR NOT EXISTS (
      SELECT 1 FROM public.portal_delivery_worker_identities identity
      JOIN public.agencies agency ON agency.id=identity.agency_id
      WHERE identity.agency_id=p_agency_id AND identity.db_role=session_user
        AND identity.worker_actor_id='00000000-0000-4000-8000-000000000021'
        AND identity.status='active' AND agency.status='active'
    ) THEN
    RAISE EXCEPTION 'portal delivery key usage check is not authorized' USING ERRCODE='42501';
  END IF;

  RETURN QUERY
  SELECT outbox.encryption_key_id,count(*)::bigint
  FROM public.portal_delivery_outbox outbox
  WHERE outbox.agency_id=p_agency_id AND outbox.delivery_mode='provider'
    AND outbox.encryption_key_id IS NOT NULL AND outbox.encrypted_payload IS NOT NULL
  GROUP BY outbox.encryption_key_id
  ORDER BY outbox.encryption_key_id;
END $$;

ALTER FUNCTION public.app_portal_delivery_key_usage(uuid) OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_portal_delivery_key_usage(uuid) FROM PUBLIC,ocs_app,ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_portal_delivery_key_usage(uuid) TO ocs_portal_delivery_worker;
COMMENT ON FUNCTION public.app_portal_delivery_key_usage(uuid) IS
  'Metadata-only tenant-scoped count of retained encrypted delivery payloads by key ID; use to block retirement while ciphertext remains. Does not return payloads or intent IDs.';

COMMIT;
