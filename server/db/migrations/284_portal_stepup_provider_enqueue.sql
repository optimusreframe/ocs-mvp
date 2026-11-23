BEGIN;

-- The provider producer may persist only a destination fingerprint and an
-- authenticated envelope. Contact proof, active tenant key, outbox intent, and
-- challenge are checked/created in one transaction by a NOLOGIN transition role.
GRANT SELECT(id,status) ON public.agencies TO ocs_portal_delivery_transition;
GRANT SELECT(agency_id,id,status,email,phone,email_verification_status,email_verified_fingerprint,
  email_verification_key_id,phone_verification_status,phone_verified_fingerprint,phone_verification_key_id)
  ON public.clients TO ocs_portal_delivery_transition;
GRANT SELECT(agency_id,id,client_id,status) ON public.policyholders TO ocs_portal_delivery_transition;
GRANT SELECT(agency_id,key_id,status) ON public.portal_delivery_encryption_key_versions TO ocs_portal_delivery_transition;
GRANT INSERT(id,agency_id,policyholder_id,kind,channel,delivery_mode,status,destination_fingerprint,
  fingerprint_key_id,encryption_key_id,encryption_nonce,encryption_tag,encrypted_payload,idempotency_digest,created_by)
  ON public.portal_delivery_outbox TO ocs_portal_delivery_transition;
GRANT INSERT(challenge_hash,agency_id,policyholder_id,verification_hash,expires_at,delivery_intent_id)
  ON public.policyholder_portal_stepup_challenges TO ocs_portal_delivery_transition;
GRANT EXECUTE ON FUNCTION public.app_current_agency() TO ocs_portal_delivery_transition;

CREATE FUNCTION public.app_enqueue_policyholder_portal_stepup_provider(
  p_challenge_hash bytea,p_verification_hash bytea,p_agency_id uuid,p_policyholder_id uuid,p_client_id uuid,
  p_expires_at timestamptz,p_intent_id uuid,p_idempotency_digest bytea,p_actor_id uuid,p_channel text,
  p_destination_fingerprint bytea,p_fingerprint_key_id text,p_encryption_key_id text,
  p_encryption_nonce bytea,p_encryption_tag bytea,p_encrypted_payload bytea
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_text text; client_row record; holder_client_id uuid; active_key_status text;
BEGIN
  actor_text:=current_setting('ocs.actor_id',true);
  IF (session_user<>'ocs_app' AND current_setting('role',true) IS DISTINCT FROM 'ocs_app')
    OR p_agency_id IS NULL OR p_agency_id IS DISTINCT FROM app_current_agency()
    OR p_actor_id IS NULL OR actor_text IS DISTINCT FROM p_actor_id::text
    OR p_policyholder_id IS NULL OR p_client_id IS NULL OR p_intent_id IS NULL
    OR p_channel IS NULL OR p_channel NOT IN ('email','sms')
    OR p_challenge_hash IS NULL OR octet_length(p_challenge_hash)<>32
    OR p_verification_hash IS NULL OR octet_length(p_verification_hash)<>32
    OR p_idempotency_digest IS NULL OR octet_length(p_idempotency_digest)<>32
    OR p_destination_fingerprint IS NULL OR octet_length(p_destination_fingerprint)<>32
    OR p_fingerprint_key_id IS NULL OR p_fingerprint_key_id !~ '^[A-Za-z0-9._-]{1,32}$'
    OR p_encryption_key_id IS NULL OR p_encryption_key_id !~ '^[A-Za-z0-9._-]{1,32}$'
    OR p_encryption_nonce IS NULL OR octet_length(p_encryption_nonce)<>12
    OR p_encryption_tag IS NULL OR octet_length(p_encryption_tag)<>16
    OR p_encrypted_payload IS NULL OR octet_length(p_encrypted_payload) NOT BETWEEN 1 AND 8192
    OR p_expires_at IS NULL OR p_expires_at<=clock_timestamp()+interval '30 seconds'
    OR p_expires_at>clock_timestamp()+interval '5 minutes' THEN
    RAISE EXCEPTION 'portal step-up provider enqueue is not authorized or invalid' USING ERRCODE='42501';
  END IF;

  PERFORM 1 FROM public.agencies agency
    WHERE agency.id=p_agency_id AND agency.status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'portal step-up tenant is unavailable' USING ERRCODE='42501'; END IF;

  IF p_channel='email' THEN
    SELECT cl.id,cl.email_verification_status AS contact_status,cl.email_verified_fingerprint AS contact_fingerprint,
      cl.email_verification_key_id AS contact_key_id,cl.status AS client_status
      INTO client_row FROM public.clients cl
      WHERE cl.agency_id=p_agency_id AND cl.id=p_client_id FOR SHARE;
  ELSE
    SELECT cl.id,cl.phone_verification_status AS contact_status,cl.phone_verified_fingerprint AS contact_fingerprint,
      cl.phone_verification_key_id AS contact_key_id,cl.status AS client_status
      INTO client_row FROM public.clients cl
      WHERE cl.agency_id=p_agency_id AND cl.id=p_client_id FOR SHARE;
  END IF;
  IF NOT FOUND OR client_row.client_status<>'active' OR client_row.contact_status<>'verified'
    OR client_row.contact_key_id IS DISTINCT FROM p_fingerprint_key_id
    OR client_row.contact_fingerprint IS DISTINCT FROM p_destination_fingerprint THEN
    RAISE EXCEPTION 'portal step-up contact is not currently verified' USING ERRCODE='42501';
  END IF;

  SELECT ph.client_id INTO holder_client_id FROM public.policyholders ph
    WHERE ph.agency_id=p_agency_id AND ph.id=p_policyholder_id AND ph.client_id=p_client_id AND ph.status='active'
    FOR SHARE;
  IF NOT FOUND OR holder_client_id IS DISTINCT FROM p_client_id THEN
    RAISE EXCEPTION 'portal step-up identity is unavailable' USING ERRCODE='42501';
  END IF;

  SELECT key.status INTO active_key_status FROM public.portal_delivery_encryption_key_versions key
    WHERE key.agency_id=p_agency_id AND key.key_id=p_encryption_key_id FOR SHARE;
  IF active_key_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'portal delivery key is not active for this tenant' USING ERRCODE='23514';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_agency_id::text||':'||p_policyholder_id::text,0));
  INSERT INTO public.portal_delivery_outbox
    (id,agency_id,policyholder_id,kind,channel,delivery_mode,status,destination_fingerprint,fingerprint_key_id,
      encryption_key_id,encryption_nonce,encryption_tag,encrypted_payload,idempotency_digest,created_by)
  VALUES(p_intent_id,p_agency_id,p_policyholder_id,'portal_step_up',p_channel,'provider','queued',
    p_destination_fingerprint,p_fingerprint_key_id,p_encryption_key_id,p_encryption_nonce,p_encryption_tag,
    p_encrypted_payload,p_idempotency_digest,p_actor_id);
  INSERT INTO public.policyholder_portal_stepup_challenges
    (challenge_hash,agency_id,policyholder_id,verification_hash,expires_at,delivery_intent_id)
  VALUES(p_challenge_hash,p_agency_id,p_policyholder_id,p_verification_hash,p_expires_at,p_intent_id);
  RETURN true;
END $$;

ALTER FUNCTION public.app_enqueue_policyholder_portal_stepup_provider(bytea,bytea,uuid,uuid,uuid,timestamptz,uuid,bytea,uuid,text,bytea,text,text,bytea,bytea,bytea)
  OWNER TO ocs_portal_delivery_transition;
REVOKE ALL ON FUNCTION public.app_enqueue_policyholder_portal_stepup_provider(bytea,bytea,uuid,uuid,uuid,timestamptz,uuid,bytea,uuid,text,bytea,text,text,bytea,bytea,bytea)
  FROM PUBLIC,ocs_portal_delivery_transition,ocs_portal_delivery_worker;
GRANT EXECUTE ON FUNCTION public.app_enqueue_policyholder_portal_stepup_provider(bytea,bytea,uuid,uuid,uuid,timestamptz,uuid,bytea,uuid,text,bytea,text,text,bytea,bytea,bytea)
  TO ocs_app;

COMMENT ON FUNCTION public.app_enqueue_policyholder_portal_stepup_provider(bytea,bytea,uuid,uuid,uuid,timestamptz,uuid,bytea,uuid,text,bytea,text,text,bytea,bytea,bytea) IS
  'Atomically enqueues a provider-mode step-up and challenge only for the same tenant, active policyholder/client, currently verified channel fingerprint, and active tenant encryption key. It never contacts a provider.';

COMMIT;
