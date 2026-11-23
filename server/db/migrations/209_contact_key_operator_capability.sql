BEGIN;

ALTER TABLE public.platform_operators
  DROP CONSTRAINT platform_operators_capabilities_check,
  DROP CONSTRAINT platform_operators_capabilities_check1;
ALTER TABLE public.platform_operators
  ADD CONSTRAINT platform_operator_capability_count_check CHECK (cardinality(capabilities)<=5),
  ADD CONSTRAINT platform_operator_capability_allowlist_check CHECK (
    capabilities <@ ARRAY[
      'platform.support_access.request','platform.agencies.manage','platform.billing.manage',
      'platform.operators.manage','platform.contact_keys.manage'
    ]::text[] AND public.app_text_array_is_unique(capabilities)
  );


CREATE OR REPLACE FUNCTION app_lock_platform_operator(p_session_hash bytea,p_capability text)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog,public
AS $$
DECLARE actor_id uuid;
BEGIN
  IF p_session_hash IS NULL OR octet_length(p_session_hash)<>32
    OR p_capability IS NULL OR p_capability NOT IN (
      'platform.support_access.request','platform.agencies.manage',
      'platform.billing.manage','platform.operators.manage','platform.contact_keys.manage'
    ) THEN
    RETURN NULL;
  END IF;
  SELECT operator.principal_id INTO actor_id
  FROM public.auth_sessions AS session
  JOIN public.auth_identity_bindings AS binding
    ON binding.issuer=session.issuer AND binding.subject=session.subject
      AND binding.principal_id=session.principal_id AND binding.status='active'
  JOIN public.auth_principals AS principal
    ON principal.id=session.principal_id AND principal.status='active'
  JOIN public.platform_operators AS operator
    ON operator.principal_id=session.principal_id AND operator.status='active'
  WHERE session.session_hash=p_session_hash AND session.purpose='staff'
    AND session.revoked_at IS NULL AND session.expires_at>clock_timestamp()
    AND p_capability=ANY(operator.capabilities)
  FOR SHARE OF session,binding,principal,operator;
  RETURN actor_id;
END
$$;

CREATE OR REPLACE FUNCTION app_create_platform_operator(
  p_session_hash bytea,p_subject_principal_id uuid,p_capabilities text[],p_event_id uuid
)
RETURNS TABLE(outcome text,principal_id uuid,status text,capabilities text[],version integer,updated_at timestamptz)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog,public
AS $$
DECLARE actor_id uuid; target_id uuid; inserted_id uuid; inserted_status text; inserted_caps text[]; inserted_version integer; inserted_at timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(9173162,1);
  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.operators.manage');
  IF actor_id IS NULL THEN
    RETURN QUERY SELECT 'forbidden'::text,NULL::uuid,NULL::text,NULL::text[],NULL::integer,NULL::timestamptz; RETURN;
  END IF;
  IF p_subject_principal_id IS NULL OR p_event_id IS NULL OR p_capabilities IS NULL
    OR cardinality(p_capabilities)>5 OR NOT public.app_text_array_is_unique(p_capabilities)
    OR NOT (p_capabilities <@ ARRAY[
      'platform.support_access.request','platform.agencies.manage',
      'platform.billing.manage','platform.operators.manage','platform.contact_keys.manage'
    ]::text[]) THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::uuid,NULL::text,NULL::text[],NULL::integer,NULL::timestamptz; RETURN;
  END IF;
  SELECT principal.id INTO target_id
  FROM public.auth_principals AS principal
  JOIN public.auth_identity_bindings AS binding ON binding.principal_id=principal.id AND binding.status='active'
  WHERE principal.id=p_subject_principal_id AND principal.status='active'
  ORDER BY binding.issuer,binding.subject LIMIT 1
  FOR SHARE OF principal,binding;
  IF target_id IS NULL THEN
    RETURN QUERY SELECT 'identity_unavailable'::text,NULL::uuid,NULL::text,NULL::text[],NULL::integer,NULL::timestamptz; RETURN;
  END IF;
  INSERT INTO public.platform_operators(principal_id,status,capabilities,version,updated_at)
    VALUES(target_id,'active',p_capabilities,1,clock_timestamp())
    ON CONFLICT ON CONSTRAINT platform_operators_pkey DO NOTHING
    RETURNING platform_operators.principal_id,platform_operators.status,platform_operators.capabilities,platform_operators.version,platform_operators.updated_at
    INTO inserted_id,inserted_status,inserted_caps,inserted_version,inserted_at;
  IF inserted_id IS NULL THEN
    RETURN QUERY SELECT 'exists'::text,NULL::uuid,NULL::text,NULL::text[],NULL::integer,NULL::timestamptz; RETURN;
  END IF;
  INSERT INTO public.platform_operator_events(event_id,actor_principal_id,subject_principal_id,event_type,prior_status,next_status,prior_capabilities,next_capabilities,prior_version,next_version)
    VALUES(p_event_id,actor_id,target_id,'operator.created',NULL,inserted_status,ARRAY[]::text[],inserted_caps,NULL,inserted_version);
  RETURN QUERY SELECT 'created'::text,inserted_id,inserted_status,inserted_caps,inserted_version,inserted_at;
END
$$;

CREATE OR REPLACE FUNCTION app_update_platform_operator(
  p_session_hash bytea,p_subject_principal_id uuid,p_expected_version integer,
  p_status text,p_capabilities text[],p_event_id uuid
)
RETURNS TABLE(outcome text,principal_id uuid,status text,capabilities text[],version integer,updated_at timestamptz)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog,public
AS $$
DECLARE actor_id uuid; current_row public.platform_operators%ROWTYPE; updated_row public.platform_operators%ROWTYPE; other_manager boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(9173162,1);
  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.operators.manage');
  IF actor_id IS NULL THEN
    RETURN QUERY SELECT 'forbidden'::text,NULL::uuid,NULL::text,NULL::text[],NULL::integer,NULL::timestamptz; RETURN;
  END IF;
  IF p_subject_principal_id IS NULL OR p_expected_version IS NULL OR p_expected_version<1 OR p_event_id IS NULL
    OR p_status IS NULL OR p_status NOT IN ('active','suspended','revoked')
    OR p_capabilities IS NULL OR cardinality(p_capabilities)>5 OR NOT public.app_text_array_is_unique(p_capabilities)
    OR NOT (p_capabilities <@ ARRAY[
      'platform.support_access.request','platform.agencies.manage',
      'platform.billing.manage','platform.operators.manage','platform.contact_keys.manage'
    ]::text[]) THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::uuid,NULL::text,NULL::text[],NULL::integer,NULL::timestamptz; RETURN;
  END IF;
  SELECT operator.* INTO current_row FROM public.platform_operators AS operator
    WHERE operator.principal_id=p_subject_principal_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text,NULL::uuid,NULL::text,NULL::text[],NULL::integer,NULL::timestamptz; RETURN;
  END IF;
  IF current_row.version<>p_expected_version THEN
    RETURN QUERY SELECT 'stale'::text,current_row.principal_id,current_row.status,current_row.capabilities,current_row.version,current_row.updated_at; RETURN;
  END IF;
  IF p_status='active' AND NOT EXISTS(
    SELECT 1 FROM public.auth_principals AS principal
    JOIN public.auth_identity_bindings AS binding ON binding.principal_id=principal.id AND binding.status='active'
    WHERE principal.id=p_subject_principal_id AND principal.status='active'
  ) THEN
    RETURN QUERY SELECT 'identity_unavailable'::text,NULL::uuid,NULL::text,NULL::text[],NULL::integer,NULL::timestamptz; RETURN;
  END IF;
  IF current_row.status='active' AND 'platform.operators.manage'=ANY(current_row.capabilities)
    AND (p_status<>'active' OR NOT ('platform.operators.manage'=ANY(p_capabilities))) THEN
    SELECT EXISTS(SELECT 1 FROM public.platform_operators AS other
      JOIN public.auth_principals AS principal ON principal.id=other.principal_id AND principal.status='active'
      WHERE other.principal_id<>p_subject_principal_id AND other.status='active'
        AND 'platform.operators.manage'=ANY(other.capabilities)
        AND EXISTS(SELECT 1 FROM public.auth_identity_bindings AS binding
          WHERE binding.principal_id=other.principal_id AND binding.status='active')) INTO other_manager;
    IF NOT other_manager THEN
      RETURN QUERY SELECT 'last_manager'::text,current_row.principal_id,current_row.status,current_row.capabilities,current_row.version,current_row.updated_at; RETURN;
    END IF;
  END IF;
  UPDATE public.platform_operators AS operator
    SET status=p_status,capabilities=p_capabilities,version=operator.version+1,updated_at=clock_timestamp()
    WHERE operator.principal_id=p_subject_principal_id
    RETURNING operator.* INTO updated_row;
  INSERT INTO public.platform_operator_events(event_id,actor_principal_id,subject_principal_id,event_type,prior_status,next_status,prior_capabilities,next_capabilities,prior_version,next_version)
    VALUES(p_event_id,actor_id,p_subject_principal_id,'operator.updated',current_row.status,updated_row.status,current_row.capabilities,updated_row.capabilities,current_row.version,updated_row.version);
  RETURN QUERY SELECT 'updated'::text,updated_row.principal_id,updated_row.status,updated_row.capabilities,updated_row.version,updated_row.updated_at;
END
$$;

CREATE OR REPLACE FUNCTION app_request_contact_key_registration(p_session_hash bytea,p_request_id uuid,p_key_ids text[],p_commitments bytea[],
  p_reason_code text,p_key_hash bytea,p_request_hash bytea,p_event_id uuid)
RETURNS TABLE(outcome text,request_data jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; inserted public.contact_challenge_key_registration_requests%ROWTYPE; prior_hash bytea; entry_index integer;
BEGIN
  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.contact_keys.manage');
  IF actor_id IS NULL THEN RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN; END IF;
  IF p_request_id IS NULL OR p_event_id IS NULL OR p_key_hash IS NULL OR octet_length(p_key_hash)<>32
    OR p_request_hash IS NULL OR octet_length(p_request_hash)<>32 THEN RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(actor_id::text||':'||encode(p_key_hash,'hex'),0));
  SELECT idem.request_hash INTO prior_hash FROM public.contact_challenge_key_registration_idempotency AS idem
    WHERE idem.requester_id=actor_id AND idem.key_hash=p_key_hash FOR UPDATE;
  IF FOUND THEN
    IF prior_hash IS DISTINCT FROM p_request_hash THEN RETURN QUERY SELECT 'idempotency_conflict'::text,NULL::jsonb; RETURN; END IF;
    SELECT request_row.* INTO inserted FROM public.contact_challenge_key_registration_idempotency AS idem
      JOIN public.contact_challenge_key_registration_requests AS request_row ON request_row.id=idem.request_id
      WHERE idem.requester_id=actor_id AND idem.key_hash=p_key_hash FOR UPDATE OF request_row;
    RETURN QUERY SELECT 'replayed'::text,public.app_contact_key_registration_projection(inserted); RETURN;
  END IF;
  IF p_key_ids IS NULL OR cardinality(p_key_ids) NOT BETWEEN 1 AND 8 OR NOT public.app_text_array_is_unique(p_key_ids)
    OR p_commitments IS NULL OR cardinality(p_commitments)<>cardinality(p_key_ids)
    OR p_reason_code IS NULL OR p_reason_code NOT IN ('initial_setup','planned_rotation','recovery_restore') THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN;
  END IF;
  FOR entry_index IN 1..cardinality(p_key_ids) LOOP
    IF p_key_ids[entry_index] IS NULL OR p_key_ids[entry_index] !~ '^[A-Za-z0-9._-]{1,32}$' OR p_commitments[entry_index] IS NULL OR octet_length(p_commitments[entry_index])<>32 THEN
      RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN;
    END IF;
  END LOOP;
  INSERT INTO public.contact_challenge_key_registration_requests(id,requester_id,key_ids,key_commitments,reason_code)
    VALUES(p_request_id,actor_id,p_key_ids,p_commitments,p_reason_code) RETURNING * INTO inserted;
  INSERT INTO public.contact_challenge_key_registration_idempotency(requester_id,key_hash,request_hash,request_id)
    VALUES(actor_id,p_key_hash,p_request_hash,inserted.id);
  INSERT INTO public.contact_challenge_key_registration_events(event_id,request_id,actor_principal_id,event_type,prior_status,next_status,next_version)
    VALUES(p_event_id,inserted.id,actor_id,'requested',NULL,inserted.status,inserted.version);
  RETURN QUERY SELECT 'created'::text,public.app_contact_key_registration_projection(inserted);
END $$;

CREATE OR REPLACE FUNCTION app_list_contact_key_registration_requests(p_session_hash bytea)
RETURNS SETOF jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid;
BEGIN
  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.contact_keys.manage');
  IF actor_id IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT public.app_contact_key_registration_projection(request_row)
    FROM public.contact_challenge_key_registration_requests AS request_row ORDER BY request_row.created_at DESC,request_row.id DESC LIMIT 100;
END $$;

CREATE OR REPLACE FUNCTION app_cancel_contact_key_registration(p_session_hash bytea,p_request_id uuid,p_expected_version integer,p_event_id uuid)
RETURNS TABLE(outcome text,request_data jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; current_row public.contact_challenge_key_registration_requests%ROWTYPE; updated_row public.contact_challenge_key_registration_requests%ROWTYPE;
BEGIN
  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.contact_keys.manage');
  IF actor_id IS NULL THEN RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN; END IF;
  IF p_request_id IS NULL OR p_expected_version IS NULL OR p_expected_version<1 OR p_event_id IS NULL THEN
    RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN;
  END IF;
  SELECT request_row.* INTO current_row FROM public.contact_challenge_key_registration_requests AS request_row WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND OR current_row.requester_id<>actor_id THEN RETURN QUERY SELECT 'not_found'::text,NULL::jsonb; RETURN; END IF;
  IF current_row.version<>p_expected_version THEN RETURN QUERY SELECT 'stale'::text,public.app_contact_key_registration_projection(current_row); RETURN; END IF;
  IF current_row.status<>'requested' THEN RETURN QUERY SELECT 'not_pending'::text,public.app_contact_key_registration_projection(current_row); RETURN; END IF;
  IF current_row.expires_at<=clock_timestamp() THEN
    UPDATE public.contact_challenge_key_registration_requests SET status='expired',reviewed_by=actor_id,decision_reason='Request expired before cancellation.',reviewed_at=clock_timestamp(),version=version+1 WHERE id=p_request_id RETURNING * INTO updated_row;
    INSERT INTO public.contact_challenge_key_registration_events(event_id,request_id,actor_principal_id,event_type,prior_status,next_status,next_version)
      VALUES(p_event_id,p_request_id,actor_id,'expired',current_row.status,updated_row.status,updated_row.version);
    RETURN QUERY SELECT 'expired'::text,public.app_contact_key_registration_projection(updated_row); RETURN;
  END IF;
  UPDATE public.contact_challenge_key_registration_requests SET status='cancelled',reviewed_by=NULL,decision_reason='Cancelled by requester.',reviewed_at=clock_timestamp(),version=version+1
    WHERE id=p_request_id RETURNING * INTO updated_row;
  INSERT INTO public.contact_challenge_key_registration_events(event_id,request_id,actor_principal_id,event_type,prior_status,next_status,next_version)
    VALUES(p_event_id,p_request_id,actor_id,'cancelled',current_row.status,updated_row.status,updated_row.version);
  RETURN QUERY SELECT 'cancelled'::text,public.app_contact_key_registration_projection(updated_row);
END $$;

CREATE OR REPLACE FUNCTION app_review_contact_key_registration(p_session_hash bytea,p_request_id uuid,p_expected_version integer,
  p_decision text,p_reason text,p_key_ids text[],p_commitments bytea[],p_event_id uuid)
RETURNS TABLE(outcome text,request_data jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE actor_id uuid; current_row public.contact_challenge_key_registration_requests%ROWTYPE; updated_row public.contact_challenge_key_registration_requests%ROWTYPE; registration_outcome text;
BEGIN
  actor_id:=public.app_lock_platform_operator(p_session_hash,'platform.contact_keys.manage');
  IF actor_id IS NULL THEN RETURN QUERY SELECT 'forbidden'::text,NULL::jsonb; RETURN; END IF;
  IF p_request_id IS NULL OR p_expected_version IS NULL OR p_expected_version<1 OR p_event_id IS NULL OR p_decision IS NULL OR p_decision NOT IN ('approved','rejected')
    OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 10 AND 500 THEN RETURN QUERY SELECT 'invalid'::text,NULL::jsonb; RETURN; END IF;
  SELECT request_row.* INTO current_row FROM public.contact_challenge_key_registration_requests AS request_row WHERE id=p_request_id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'not_found'::text,NULL::jsonb; RETURN; END IF;
  IF current_row.version<>p_expected_version THEN RETURN QUERY SELECT 'stale'::text,public.app_contact_key_registration_projection(current_row); RETURN; END IF;
  IF current_row.status<>'requested' THEN RETURN QUERY SELECT 'not_pending'::text,public.app_contact_key_registration_projection(current_row); RETURN; END IF;
  IF current_row.requester_id=actor_id THEN RETURN QUERY SELECT 'self_review'::text,NULL::jsonb; RETURN; END IF;
  IF current_row.expires_at<=clock_timestamp() THEN
    UPDATE public.contact_challenge_key_registration_requests SET status='expired',reviewed_by=actor_id,decision_reason='Request expired before review.',reviewed_at=clock_timestamp(),version=version+1 WHERE id=p_request_id RETURNING * INTO updated_row;
    INSERT INTO public.contact_challenge_key_registration_events(event_id,request_id,actor_principal_id,event_type,prior_status,next_status,next_version)
      VALUES(p_event_id,p_request_id,actor_id,'expired',current_row.status,updated_row.status,updated_row.version);
    RETURN QUERY SELECT 'expired'::text,public.app_contact_key_registration_projection(updated_row); RETURN;
  END IF;
  IF p_decision='approved' THEN
    IF p_key_ids IS DISTINCT FROM current_row.key_ids OR p_commitments IS DISTINCT FROM current_row.key_commitments THEN
      RETURN QUERY SELECT 'keyring_changed'::text,NULL::jsonb; RETURN;
    END IF;
    SELECT registered.outcome INTO registration_outcome FROM public.app_register_contact_challenge_keyring(
      p_session_hash,current_row.key_ids,current_row.key_commitments,current_row.reason_code) AS registered;
    IF registration_outcome='key_id_reused' THEN RETURN QUERY SELECT 'key_id_reused'::text,NULL::jsonb; RETURN; END IF;
    IF registration_outcome<>'registered' THEN RETURN QUERY SELECT registration_outcome::text,NULL::jsonb; RETURN; END IF;
  END IF;
  UPDATE public.contact_challenge_key_registration_requests SET status=p_decision,reviewed_by=actor_id,decision_reason=btrim(p_reason),reviewed_at=clock_timestamp(),version=version+1
    WHERE id=p_request_id RETURNING * INTO updated_row;
  INSERT INTO public.contact_challenge_key_registration_events(event_id,request_id,actor_principal_id,event_type,prior_status,next_status,next_version)
    VALUES(p_event_id,p_request_id,actor_id,p_decision,current_row.status,updated_row.status,updated_row.version);
  RETURN QUERY SELECT 'reviewed'::text,public.app_contact_key_registration_projection(updated_row);
END $$;

COMMIT;
